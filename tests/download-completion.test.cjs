const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')
const { diagnosticsLoader } = require('./helpers/diagnostics-harness.cjs')

/** 延迟真实辅助生产者的消息提交，不接触网络、浏览器或生产文件。 */
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** 排空有界 Promise 链。 */
async function flush() {
  for (let n = 0; n < 40; n++) await Promise.resolve()
}

/** 加载实际元数据、简介和 SendDownload，保留所有异步调用链。 */
function harness() {
  const h = {
    sent: [],
    events: new Map(),
    config: {},
    settings: {
      saveMetaType0: true,
      saveMetaFormatTXT: true,
      saveMetaFormatJSON: true,
      saveWorkDescription: true,
      saveEachDescription: true,
      saveDescriptionType0: true,
      zeroPadding: true,
    },
  }
  const noop = () => {}
  const browser = {
    runtime: {
      sendMessage(message) {
        const gate = deferred()
        h.sent.push({ message, ...gate })
        return gate.promise
      },
    },
  }
  const utils = {
    htmlToText: (text) => text,
    json2Blob: (value) => new Blob([JSON.stringify(value)]),
    blobToDataURL: async () =>
      h.dataURLGate ? h.dataURLGate.promise : 'data:fixture',
  }
  const deps = {
    'webextension-polyfill': browser,
    '../EVT': { EVT: { list: new Proxy({}, { get: (_, key) => key }) } },
    '../store/Store': { store: { result: [], resultMeta: [] } },
    '../FileName': {
      fileName: { createFileName: (data) => 'synthetic/' + data.id + '.jpg' },
    },
    '../setting/Settings': { settings: h.settings },
    '../Config': { Config: h.config },
    '../utils/Utils': { Utils: utils },
    '../Tools': {
      Tools: {
        chooseDownloadMethod: () => 'downloadsAPI',
        getXRestrictText: () => 'safe',
        getAITypeTextEnglish: () => 'unknown',
        replaceATag: (text) => text,
      },
    },
    '../Language': { lang: { transl: (s) => s } },
    '../Log': { log: { success: noop } },
    '../Toast': { toast: { success: noop } },
    '../setting/NameRuleManager': {},
  }
  h.load = diagnosticsLoader(
    vm.createContext({
      Blob,
      console,
      URL: { createObjectURL: () => 'blob:fixture' },
      window: {
        addEventListener(event, fn) {
          if (!h.events.has(event)) h.events.set(event, [])
          h.events.get(event).push(fn)
        },
      },
    }),
    deps
  )
  h.meta = h.load('download/SaveWorkMeta.ts').saveWorkMeta
  h.description = h.load('download/SaveWorkDescription.ts').saveWorkDescription
  h.result = {
    id: '123_p0',
    idNum: 123,
    type: 0,
    uploadDate: '2027-01-01',
    original: 'https://example.invalid/v1/123_p0.jpg',
    thumb: '',
    tags: [],
    xRestrict: 0,
    aiType: 0,
    user: 'synthetic',
    userId: '1',
    title: 'synthetic',
    description: 'synthetic description',
    fullWidth: 1,
    fullHeight: 1,
    bmk: 0,
    date: '2027-01-01',
  }
  return h
}

test('metadata waits for both formats and concurrent pages share their submission', async () => {
  const h = harness()
  const first = h.meta.saveFor(h.result, () => {})
  const second = h.meta.saveFor({ ...h.result, id: '123_p1' }, () => {})
  await flush()
  assert.equal(h.sent.length, 1)
  assert.match(h.sent[0].message.fileName, /123_p0-meta.txt$/)
  assert.equal(h.meta.savedIds.size, 0)
  h.sent[0].resolve()
  await flush()
  assert.equal(h.sent.length, 2)
  assert.match(h.sent[1].message.fileName, /123_p0-meta.json$/)
  assert.equal(h.meta.savedIds.size, 0)
  h.sent[1].resolve()
  await Promise.all([first, second])
  assert.equal(h.meta.savedIds.size, 1)
  assert.equal(h.meta.pending.size, 0)
  await h.meta.saveFor(h.result, () => {})
  assert.equal(h.sent.length, 2)
})

for (const producer of ['meta', 'description']) {
  test(
    producer +
      ' propagates failed submission and does not mark the work complete',
    async () => {
      const h = harness()
      const run = h[producer].saveFor(h.result, () => {})
      const failed = assert.rejects(run, /reply lost/)
      await flush()
      h.sent[0].reject(new Error('reply lost'))
      await failed
      assert.equal(h[producer].savedIds.size, 0)
      assert.equal(h.sent.length, 1)
    }
  )
}

test('owner drift between metadata formats stops the second submission', async () => {
  const h = harness()
  let current = true
  const run = h.meta.saveFor(h.result, () => {
    if (!current) throw new Error('owner changed')
  })
  const failed = assert.rejects(run, /owner changed/)
  await flush()
  current = false
  h.sent[0].resolve()
  await failed
  assert.equal(h.sent.length, 1)
  assert.equal(h.meta.savedIds.size, 0)
})

test('the same work with a different version is not suppressed by an earlier sidecar', async () => {
  const h = harness()
  let run = h.description.saveFor(h.result, () => {})
  await flush()
  h.sent[0].resolve()
  await run
  run = h.description.saveFor(
    { ...h.result, original: 'https://example.invalid/v2/123_p0.jpg' },
    () => {}
  )
  await flush()
  assert.equal(h.sent.length, 2)
  h.sent[1].resolve()
  await run
  assert.equal(h.description.savedIds.size, 2)
})

test('disabled sidecars do not become a completed cache entry', async () => {
  const h = harness()
  h.settings.saveMetaType0 = false
  h.settings.saveWorkDescription = false
  await h.meta.saveFor(h.result, () => {})
  await h.description.saveFor(h.result, () => {})
  assert.equal(h.meta.savedIds.size, 0)
  assert.equal(h.description.savedIds.size, 0)
  assert.equal(h.sent.length, 0)
})

test('owner drift during data conversion prevents the browser message', async () => {
  const h = harness()
  h.config.sendDataURL = true
  h.dataURLGate = deferred()
  let current = true
  const run = h.description.saveFor(h.result, () => {
    if (!current) throw new Error('owner changed')
  })
  const failed = assert.rejects(run, /owner changed/)
  await flush()
  current = false
  h.dataURLGate.resolve('data:fixture')
  await failed
  assert.equal(h.sent.length, 0)
})

test('replacement run does not inherit a sidecar promise owned by the previous run', async () => {
  const h = harness()
  let oldOwner = true
  const old = h.description.saveFor(
    h.result,
    () => {
      if (!oldOwner) throw new Error('old owner changed')
    },
    'old-run'
  )
  const rejected = assert.rejects(old, /old owner changed/)
  await flush()
  oldOwner = false
  const next = h.description.saveFor(h.result, () => {}, 'new-run')
  await flush()
  assert.equal(h.sent.length, 2)
  h.sent[0].resolve()
  await rejected
  assert.equal(h.description.savedIds.size, 0)
  h.sent[1].resolve()
  await next
  assert.equal(h.description.savedIds.size, 1)
  assert.equal(h.description.pending.size, 0)
})
