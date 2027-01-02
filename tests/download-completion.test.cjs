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
    blobs: [],
    committed: [],
    store: { result: [], resultMeta: [] },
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
    './ExportCustody': {
      exportCustody: {
        save: async (_blob, _name, manual) => manual(),
        track: (operation) => operation(),
      },
    },
    '../EVT': { EVT: { list: new Proxy({}, { get: (_, key) => key }) } },
    '../store/Store': { store: h.store },
    './AutomationCommandBindings': {
      getAutomationQueueIdentity: () => h.queueIdentity || 'queue',
    },
    './DownloadRecord': {
      downloadRecord: {
        async commitResult(data) {
          h.committed.push(data)
        },
      },
    },
    '../FileName': {
      fileName: {
        createFileName: (data) =>
          h.nameRule ? h.nameRule(data) : 'synthetic/' + data.id + '.jpg',
      },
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
      structuredClone,
      console,
      URL: {
        createObjectURL: (blob) => {
          h.blobs.push(blob)
          return 'blob:fixture/' + h.blobs.length
        },
      },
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
    index: 0,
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

/** 对真实完成流程逐个确认浏览器消息，返回实际文件名和载荷。 */
async function settle(h, promise) {
  let consumed = 0
  for (let step = 0; step < 12; step++) {
    await flush()
    while (consumed < h.sent.length) h.sent[consumed++].resolve()
  }
  await promise
  return Promise.all(
    h.sent.map(async ({ message }) => ({
      name: message.fileName,
      content:
        await h.blobs[Number(message.blobURL.split('/').at(-1)) - 1].text(),
    }))
  )
}

test('actual TXT, JSON and description producers all wait for protected local handoff before history', async () => {
  const h = harness()
  h.store.result = [h.result]
  const copies = []
  const handoff = (blob, key) => {
    const gate = deferred()
    copies.push({ blob, key, ...gate })
    return gate.promise
  }
  const { completeDownload } = h.load('download/DownloadCompletion.ts')
  const promise = completeDownload(
    h.result,
    { id: h.result.id, uuid: false },
    () => true,
    'custody-run',
    handoff
  )
  for (let n = 0; n < 3; n++) {
    await flush()
    assert.equal(copies.length, n + 1)
    assert.equal(h.committed.length, 0)
    copies[n].resolve()
  }
  await promise
  assert.equal(h.committed.length, 1)
  assert.equal(h.sent.length, 0)
  assert.ok(copies[0].key.endsWith('-meta.txt'))
  assert.ok(copies[1].key.endsWith('-meta.json'))
  assert.equal(await copies[2].blob.text(), h.result.description)
})

test('a failed protected sidecar retains the native history boundary and never falls back to overwrite', async () => {
  const h = harness()
  h.store.result = [h.result]
  let copies = 0
  const { completeDownload } = h.load('download/DownloadCompletion.ts')
  await assert.rejects(
    completeDownload(
      h.result,
      { id: h.result.id, uuid: false },
      () => true,
      'custody-run',
      async () => {
        if (++copies === 2) throw new Error('host seal failed')
      }
    ),
    /host seal failed/
  )
  assert.equal(copies, 2)
  assert.equal(h.committed.length, 0)
  assert.equal(h.sent.length, 0)
})

for (const restored of [false, true]) {
  test(
    'work sidecars stay identical when later pages finish first; restored=' +
      restored,
    async () => {
      const runs = []
      for (const reverse of [false, true]) {
        const h = harness()
        const p0 = {
          ...h.result,
          tags: ['canonical'],
          thumb: 'https://example.invalid/v1/123_p0.jpg',
        }
        const p7 = {
          ...p0,
          id: '123_p7',
          index: 7,
          original: 'https://example.invalid/v1/123_p7.jpg',
          thumb: 'https://example.invalid/v1/123_p7.jpg',
        }
        h.store.result = [p0, p7]
        h.store.resultMeta = restored ? [] : [p0]
        h.nameRule = (data) => `synthetic/${data.id}_page-${data.index}.jpg`
        const { completeDownload } = h.load('download/DownloadCompletion.ts')
        const pages = reverse ? [p7, p0] : [p0, p7]
        const promise = Promise.all(
          pages.map((data) =>
            completeDownload(
              data,
              { id: data.id, uuid: false },
              () => true,
              'same-run'
            )
          )
        )
        const files = await settle(h, promise)
        assert.equal(files.length, 3)
        assert.ok(files.every((file) => file.name.includes('123_p0_page-0')))
        const json = JSON.parse(
          files.find((file) => file.name.endsWith('.json')).content
        )
        assert.equal(json.id, p0.id)
        assert.equal(json.index, 0)
        assert.equal(json.original, p0.original)
        assert.deepEqual(h.committed.map((data) => data.id).sort(), [
          '123_p0',
          '123_p7',
        ])
        runs.push(files)
      }
      assert.deepEqual(runs[0], runs[1])
    }
  )
}

test('both sidecar producers retain the same snapshot across asynchronous mutation', async () => {
  const h = harness()
  const meta = { ...h.result, tags: ['original'] }
  const page = {
    ...meta,
    id: '123_p7',
    index: 7,
    original: 'https://example.invalid/v1/123_p7.jpg',
  }
  h.store.resultMeta = [meta]
  h.store.result = [page]
  const { completeDownload } = h.load('download/DownloadCompletion.ts')
  const promise = completeDownload(
    page,
    { id: page.id, uuid: false },
    () => true,
    'run'
  )
  await flush()
  meta.id = 'changed'
  meta.description = 'changed'
  meta.tags.push('changed')
  h.store.resultMeta = [{ ...meta, uploadDate: 'different-version' }]
  const files = await settle(h, promise)
  assert.ok(files.every((file) => file.name.includes('123_p0')))
  assert.deepEqual(
    JSON.parse(files.find((file) => file.name.endsWith('.json')).content).tags,
    ['original']
  )
  assert.equal(files.at(-1).content, 'synthetic description')
})

for (const drift of ['uploadDate', 'original', 'type']) {
  test('work sidecar selection cannot borrow a different ' + drift, () => {
    const h = harness()
    const other = { ...h.result, [drift]: drift === 'type' ? 1 : 'different' }
    h.store.resultMeta = [other]
    h.store.result = [other, h.result]
    const { captureWorkSidecar } = h.load('download/WorkSidecarSource.ts')
    assert.deepEqual(captureWorkSidecar(h.result), h.result)
  })
}

test('restored selection without p0 uses retained queue order, never completion order', () => {
  const h = harness()
  const p3 = {
    ...h.result,
    id: '123_p3',
    index: 3,
    original: 'https://example.invalid/v1/123_p3.jpg',
  }
  const p7 = {
    ...h.result,
    id: '123_p7',
    index: 7,
    original: 'https://example.invalid/v1/123_p7.jpg',
  }
  h.store.result = [p3, p7]
  const { captureWorkSidecar } = h.load('download/WorkSidecarSource.ts')
  assert.deepEqual(captureWorkSidecar(p7), p3)
  assert.deepEqual(captureWorkSidecar(p3), p3)
})

test('disabled sidecars never inspect the queue but still commit native history', async () => {
  const h = harness()
  h.settings.saveMetaType0 = false
  h.settings.saveWorkDescription = false
  Object.defineProperty(h.store, 'resultMeta', {
    get() {
      throw new Error('unexpected queue access')
    },
  })
  Object.defineProperty(h.store, 'result', {
    get() {
      throw new Error('unexpected queue access')
    },
  })
  const { completeDownload } = h.load('download/DownloadCompletion.ts')
  await completeDownload(
    h.result,
    { id: h.result.id, uuid: false },
    () => true,
    'run'
  )
  assert.equal(h.sent.length, 0)
  assert.deepEqual(h.committed, [h.result])
})

test('enabled sidecar lookup indexes one large queue once rather than once per completion', () => {
  const h = harness()
  let reads = 0
  const count = 10000
  h.store.result = Array.from({ length: count }, (_, n) => ({
    ...h.result,
    idNum: n + 1,
    id: `${n + 1}_p0`,
    get original() {
      reads++
      return `https://example.invalid/v1/${n + 1}_p0.jpg`
    },
  }))
  const { captureWorkSidecar } = h.load('download/WorkSidecarSource.ts')
  for (const item of h.store.result)
    assert.equal(captureWorkSidecar(item).id, item.id)
  assert.ok(reads <= count * 4, `unexpected repeated scans: ${reads}`)
})

for (const replacement of ['queue identity', 'array', 'lifecycle']) {
  test('sidecar source index releases a replaced queue: ' + replacement, () => {
    const h = harness()
    h.store.result = [h.result]
    const { captureWorkSidecar } = h.load('download/WorkSidecarSource.ts')
    assert.equal(captureWorkSidecar(h.result).title, 'synthetic')
    const next = { ...h.result, title: 'replacement' }
    if (replacement === 'array') h.store.result = [next]
    else {
      h.store.result[0] = next
      if (replacement === 'queue identity')
        h.queueIdentity = 'replacement-queue'
      else for (const listener of h.events.get('resultChange')) listener()
    }
    assert.equal(captureWorkSidecar(next).title, 'replacement')
  })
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

for (const suffix of ['', ' (1)', ' (2)']) {
  test('native completion commits the original work with browser filename suffix ' + JSON.stringify(suffix), async () => {
    const h = harness()
    h.store.result = [h.result]
    const { completeDownload } = h.load('download/DownloadCompletion.ts')
    const data = {
      id: h.result.id,
      uuid: false,
      browserDownloadId: 42,
      browserSetFilename: '/downloads/synthetic/123_p0' + suffix + '.jpg',
    }
    const files = await settle(h, completeDownload(h.result, data, () => true, 'native-run'))
    assert.equal(files.length, 3)
    assert.ok(files.every(file => file.name.includes('123_p0') && !file.name.includes(suffix || '(never)')))
    assert.deepEqual(h.committed, [h.result])
  })
}

test('UUID filename rejection still prevents native history commit', async () => {
  const h = harness()
  h.store.result = [h.result]
  const { completeDownload } = h.load('download/DownloadCompletion.ts')
  await assert.rejects(completeDownload(h.result, {
    id: h.result.id,
    uuid: true,
    browserSetFilename: '/downloads/12345678-abcd-abcd-abcd-123456789abc.jpg',
  }, () => true, 'native-run'), /ownership changed/)
  assert.equal(h.committed.length, 0)
  assert.equal(h.sent.length, 0)
})

test('controller advances native bitmap and finishes queue for suffixed browser completion messages', async () => {
  const h = harness()
  h.settings.saveMetaType0 = false
  h.settings.saveWorkDescription = false
  const second = { ...h.result, id: '124_p0', idNum: 124 }
  h.store.result = [h.result, second]
  h.store.waitingIdList = []
  const bitmap = [0, 0]
  const events = []
  const timers = []
  let listener
  const noop = () => {}
  const fs = require('node:fs')
  const path = require('node:path')
  const ts = require('typescript')
  const exports = {}
  const deps = {
    'webextension-polyfill': { default: { runtime: {
      onMessage: { addListener(fn) { listener = fn } }, sendMessage: noop,
    } } },
    '../EVT': { EVT: { list: new Proxy({}, { get: (_, key) => key }), fire: (name) => events.push(name) } },
    '../store/Store': { store: h.store },
    '../store/States': { states: { downloading: true } },
    './AutomationCommandBindings': { getAutomationQueueIdentity: () => 'queue' },
    './AssetVersion': { assetVersionKey: (result) => result.id },
    './DownloadCompletion': h.load('download/DownloadCompletion.ts'),
    './DownloadStates': { downloadStates: {
      states: bitmap, setState: (i, value) => { bitmap[i] = value },
      downloadedCount: () => bitmap.filter(x => x === 1).length,
    } },
    './ProgressBar': { progressBar: { setTotalProgress: noop } },
    './DownloadDiagnostics': { downloadDiagnostics: { enter: noop, finish: noop } },
    '../Log': { log: { log: noop, success: noop, persistentRefresh: noop } },
    '../Language': { lang: { transl: s => s } },
  }
  const source = fs.readFileSync(path.join(__dirname, '../src/ts/download/DownloadControl.ts'), 'utf8')
    .replace('new DownloadControl()', 'exports.Controller = DownloadControl')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, {
    exports, require: key => deps[key] || {}, console,
    URL: { revokeObjectURL: noop },
    window: { addEventListener: noop, setTimeout: fn => timers.push(fn), clearTimeout: noop },
  })
  const ctl = Object.create(exports.Controller.prototype)
  Object.assign(ctl, { taskBatch: 1, thread: 2, activeCount: 2, downloaded: 0,
    errorIdList: [], taskList: Object.fromEntries(h.store.result.map((item, index) => [
      item.id, { index, progressBarIndex: index, queueIdentity: 'queue',
        versionDigest: item.id, diagnosticId: 'diag-' + index, run: 'native' },
    ])) })
  ctl.bindEvents()
  const message = index => ({ msg: 'downloaded', data: {
    id: h.store.result[index].id, diagnosticId: 'diag-' + index, uuid: false,
    browserDownloadId: index + 1, browserSetFilename: '/downloads/shared (' + (index + 1) + ').jpg',
  } })
  listener(message(1))
  await flush()
  assert.deepEqual(bitmap, [0, 1])
  assert.equal(ctl.activeCount, 1)
  assert.equal(h.store.remainingDownload, 1)
  listener(message(1))
  await flush()
  assert.equal(h.committed.length, 1)
  listener(message(0))
  await flush()
  assert.deepEqual(bitmap, [1, 1])
  assert.equal(ctl.activeCount, 0)
  assert.equal(h.store.remainingDownload, 0)
  assert.equal(Object.keys(ctl.taskList).length, 0)
  assert.deepEqual(h.committed, [second, h.result])
  assert.equal(events.filter(e => e === 'downloadSuccess').length, 2)
  assert.equal(events.filter(e => e === 'downloadPositionSettled').length, 2)
  assert.equal(events.includes('downloadComplete'), false)
  timers.forEach(fn => fn())
  assert.equal(events.filter(e => e === 'downloadComplete').length, 1)
})
