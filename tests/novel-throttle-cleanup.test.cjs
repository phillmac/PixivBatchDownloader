const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')
const { diagnosticsLoader } = require('./helpers/diagnostics-harness.cjs')

/** 在真实生成器和队列边界注入真实限流异常，只替换图片与 EPUB I/O。 */
function harness() {
  const h = {
    failure: '',
    listeners: new Map(),
    timers: [],
    events: [],
    states: { stopCrawl: false },
  }
  const noop = () => {},
    identity = (x) => x
  const fire = (name) => {
    h.events.push(name)
    for (const fn of h.listeners.get(name) || []) fn()
  }
  h.fire = fire
  const context = vm.createContext({
    Blob,
    console,
    window: {
      addEventListener(name, fn) {
        const listeners = h.listeners.get(name) || []
        listeners.push(fn)
        h.listeners.set(name, listeners)
      },
      setTimeout(fn) {
        h.timers.push(fn)
      },
    },
    jEpub: class {
      init() {}
      uuid() {}
      date() {}
      cover() {}
      add() {}
      async generate() {
        return new Blob(['epub'])
      }
    },
  })
  h.asset = async (kind) => {
    if (h.failure === kind) throw new h.Throttled(60000)
    return { content: 'body', size: 0 }
  }
  h.merge = async () => {
    if (h.failure) throw new h.Throttled(60000)
    return 1
  }
  h.settings = { downloadNovelCoverImage: true, saveNovelMeta: false }
  h.dependencies = {
    'webextension-polyfill': {},
    '../EVT': { EVT: { list: new Proxy({}, { get: (_, k) => k }), fire } },
    '../store/States': { states: h.states },
    '../setting/Settings': { settings: h.settings },
    '../Language': { lang: { transl: identity } },
    '../Log': { log: { log: noop, warning: noop } },
    '../Toast': { toast: { error: noop, warning: noop } },
    '../Tools': {
      Tools: {
        createWorkLink: identity,
        replaceEPUBText: identity,
        replaceEPUBTitle: identity,
        replaceEPUBTextWithP: identity,
      },
    },
    '../utils/Utils': {
      Utils: {
        sleep: async () => {
          throw new Error('unexpected busy wait')
        },
        replaceUnsafeStr: identity,
      },
    },
    '../utils/DateFormat': { DateFormat: { format: identity } },
    '../Config': { Config: {} },
    './DownloadInterval': { downloadInterval: { wait: async () => {} } },
    './DownloadNovelCover': {
      downloadNovelCover: {
        download: () => h.asset('cover'),
        getCover: async () => null,
      },
    },
    './DownloadNovelEmbeddedImage': {
      downloadNovelEmbeddedImage: {
        TXT: () => h.asset('embedded'),
        EPUB: () => h.asset('embedded'),
      },
    },
    './ReplaceNovelWords': {
      replaceNovelWords: { replace: async (_, content) => content },
    },
    './MergeNovel': {
      MergeNovel: class {
        merge(...args) {
          return h.merge(...args)
        }
      },
    },
  }
  h.load = diagnosticsLoader(context, h.dependencies)
  h.Throttled = h.load('download/GlobalDownloadLease.ts').DownloadThrottledError
  h.generation = h.load('crawl/CrawlGeneration.ts')
  return h
}

for (const format of ['TXT', 'EPUB']) {
  for (const asset of ['cover', 'embedded']) {
    test(`${format} releases its busy slot after ${asset} throttles and can be resumed`, async () => {
      const h = harness()
      const maker = h.load(
        'download/MakeSingleNovelFile.ts'
      ).makeSingleNovelFile
      const data = {
        id: 'fixture',
        title: 'fixture',
        coverUrl: 'unused',
        content: 'body',
        userName: '',
        description: '',
        tags: [],
        createDate: '2026-12-31',
      }
      h.failure = asset
      await assert.rejects(maker[`make${format}`](data, 'fixture'), h.Throttled)
      assert.equal(maker.busy, false)
      h.failure = ''
      const output = await maker[`make${format}`](data, 'fixture')
      assert.ok(output instanceof Blob)
      assert.equal(maker.busy, false)
    })
  }
}

test('automatic merge stops the crawl without completing the failed series or stranding duplicate waiters', async () => {
  const h = harness()
  const auto = h.load('download/AutoMergeNovel.ts').autoMergeNovel
  auto.showTip = () => {}
  const generation = h.generation.beginCrawl()
  h.fire('crawlStart')
  h.failure = 'cover'
  let calls = 0
  h.merge = async () => {
    calls++
    throw new h.Throttled(60000)
  }
  assert.equal(await auto.merge('series', '', false, generation), false)
  assert.equal(h.states.stopCrawl, true)
  assert.equal(auto.workingId, '')
  assert.equal(auto.completedQueue.length, 0)
  assert.equal(auto.successfulSeries.size, 0)
  assert.equal(auto.pendingQueue.includes('series'), true)
  assert.equal(await auto.merge('series', '', false, generation), false)
  assert.equal(await auto.merge('other', '', false, generation), false)
  assert.equal(calls, 1)
  assert.equal(h.events.filter((name) => name === 'stopCrawl').length, 1)
  // 原生停止完成后，显式开始新的抓取；不自动等待冷却或重试。
  for (const timer of h.timers) timer()
  const next = h.generation.beginCrawl()
  h.states.stopCrawl = false
  h.fire('crawlStart')
  h.merge = async () => {
    calls++
    return 1
  }
  assert.equal(await auto.merge('series', '', false, next), true)
  assert.equal(calls, 2)
})

test('a stale throttled merge cannot stop a replacement crawl', async () => {
  const h = harness()
  const auto = h.load('download/AutoMergeNovel.ts').autoMergeNovel
  auto.showTip = () => {}
  let reject
  h.merge = () =>
    new Promise((_, no) => {
      reject = no
    })
  const old = h.generation.beginCrawl()
  h.fire('crawlStart')
  const pending = auto.merge('series', '', false, old)
  await Promise.resolve()
  const next = h.generation.beginCrawl()
  h.fire('crawlStart')
  reject(new h.Throttled(60000))
  assert.equal(await pending, false)
  assert.equal(h.states.stopCrawl, false)
  assert.equal(h.events.includes('stopCrawl'), false)
  h.merge = async () => 1
  assert.equal(await auto.merge('series', '', false, next), true)
})
