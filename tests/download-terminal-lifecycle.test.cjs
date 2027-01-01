/** Node 断言。 */
const assert = require('node:assert/strict')
/** 读取控制器源码，仅移除自动创建 UI 实例的入口。 */
const fs = require('node:fs')
/** 源码路径。 */
const path = require('node:path')
/** 串行 Node 测试。 */
const test = require('node:test')
/** 隔离页面和 worker 环境。 */
const vm = require('node:vm')
/** 执行实际 TypeScript 方法。 */
const ts = require('typescript')
/** 复用诊断模块的真实源码加载器。 */
const { diagnosticsLoader } = require('./helpers/diagnostics-harness.cjs')

/** 可手动结算的 I/O，不启动真实计时器或网络。 */
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** 排空有限的 Promise 链，不等待原生延迟。 */
async function flush() {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

/** 真实诊断和状态模块，浏览器、时钟、转换器和网络使用最小替身。 */
function harness() {
  const h = {
    timers: new Map(),
    listeners: new Map(),
    runtimeListeners: [],
    sent: [],
    evidencePackets: [],
    deliveries: [],
    nativeDownloads: [],
    revoked: [],
    events: [],
    sleeps: [],
    stored: { batchNo: {}, idList: {} },
    states: { busy: true, downloading: true },
    store: { result: [{ id: 'work', type: 2, index: 0 }], resultMeta: [] },
    settings: {
      imageSize: 'original',
      ugoiraSaveAsWebP: true,
      saveMetaType2: true,
      saveMetaFormatJSON: true,
    },
    now: 0,
  }
  let timerId = 0
  const noop = () => {}
  const window = {
    addEventListener(name, listener) {
      if (!h.listeners.has(name)) h.listeners.set(name, [])
      h.listeners.get(name).push(listener)
    },
    setTimeout(fn, ms) {
      const id = ++timerId
      h.timers.set(id, { fn, ms })
      return id
    },
    clearTimeout: (id) => h.timers.delete(id),
  }
  h.EVT = {
    list: new Proxy({}, { get: (_, key) => key }),
    fire(name, data) {
      h.events.push({ name, data })
      if (h.eventFailure === name) throw new Error('native handoff failed')
      for (const listener of h.listeners.get(name) || []) {
        listener({ type: name, detail: { data } })
      }
    },
  }
  h.browser = {
    action: { onClicked: { addListener: noop } },
    runtime: {
      onInstalled: { addListener: noop },
      onConnect: { addListener: (fn) => (h.onConnect = fn) },
      onMessage: { addListener: (fn) => h.runtimeListeners.push(fn) },
      async sendMessage(message) {
        if (message.msg === 'record_asset_attempt_evidence') {
          h.evidencePackets.push(message.record)
          if (h.evidenceFailure)
            throw new Error('diagnostic persistence failed')
          return h.journal
            ? h.journal.persistAssetAttempt(message.record)
            : { stored: true }
        }
        h.sent.push(message)
        return { stored: true }
      },
    },
    tabs: {
      onRemoved: { addListener: noop },
      onUpdated: { addListener: noop },
      sendMessage(tabId, message) {
        const delivery = { ...deferred(), tabId, message }
        h.deliveries.push(delivery)
        return delivery.promise
      },
    },
    downloads: {
      onChanged: { addListener: (fn) => (h.onChanged = fn) },
      async download(options) {
        h.nativeDownloads.push(options)
        return h.nativeDownloads.length
      },
      async search({ id }) {
        return [{ id, state: 'complete', bytesReceived: 3, totalBytes: 3 }]
      },
    },
    storage: {
      local: {
        async get() {
          return structuredClone(h.stored)
        },
        async remove(key) {
          delete h.stored[key]
        },
        async set(data) {
          Object.assign(h.stored, structuredClone(data))
        },
      },
    },
  }
  h.utils = {
    replaceExtension: (name, extension) => name.replace(/\.[^.]+$/, extension),
    sleep(ms) {
      const sleep = { ...deferred(), ms }
      h.sleeps.push(sleep)
      return sleep.promise
    },
  }
  h.fetch = async () => new Response(new Uint8Array([1, 2, 3]))
  h.converted = new Blob(['converted'])
  h.dependencies = {
    'webextension-polyfill': h.browser,
    '../EVT': { EVT: h.EVT },
    '../Log': {
      log: {
        error: noop,
        warning: noop,
        log: noop,
        success: noop,
        persistentRefresh: noop,
      },
    },
    '../Language': { lang: { transl: (value) => value } },
    '../FileName': { fileName: { createFileName: () => 'work.zip' } },
    '../ConvertUgoira/ConvertUgoira': {
      convertUgoira: {
        async webp() {
          if (h.conversionFailure) throw new Error('conversion exploded')
          return h.converted
        },
      },
    },
    './ProgressBar': {
      progressBar: {
        setProgress: noop,
        setProgressThrottle: noop,
        errorColor: noop,
        setTotalProgress: noop,
      },
    },
    '../filter/Filter': {},
    './DownloadRecord': {
      downloadRecord: {
        checkDeduplication: () => new Promise(noop),
        async commitResult() {
          await h.historyCommit?.()
        },
      },
    },
    './SaveWorkMeta': {
      saveWorkMeta: {
        async saveFor() {
          await h.metaCommit?.()
        },
      },
    },
    './SaveWorkDescription': {
      saveWorkDescription: {
        async saveFor() {
          await h.descriptionCommit?.()
        },
      },
    },
    './AutomationCommandBindings': {
      getAutomationQueueIdentity: () => h.queueIdentity || 'original-queue',
      getAutomationCommandBindings: () => ({
        token: h.runIdentity || 'original-run',
      }),
    },
    '../setting/Settings': { settings: h.settings },
    './MakeSingleNovelFile': {},
    '../utils/Utils': { Utils: h.utils },
    '../Config': { Config: { retryMax: 2 } },
    '../MsgBox': {},
    '../store/States': { states: h.states },
    '../store/Store': { store: h.store },
    '../Tools': { Tools: { createWorkLink: (id) => id } },
    './DownloadInterval': { downloadInterval: { async wait() {} } },
    './SettingPersistence': { handleSettingPatch: () => undefined },
    './CrawlRateCoordinator': {},
    './ManageFollowing': {},
    './CheckDownloadCount': {},
  }
  h.context = vm.createContext({
    console: { error: noop, warn: noop, log: noop },
    window,
    Date,
    TextEncoder,
    structuredClone,
    Blob,
    AbortController,
    URL: {
      createObjectURL: () => 'blob:prepared',
      revokeObjectURL: (url) => h.revoked.push(url),
    },
    performance: { now: () => h.now },
    navigator: { userAgent: 'Chrome' },
    setInterval: noop,
    fetch: (...args) => h.fetch(...args),
    location: { href: 'https://www.pixiv.net/test' },
    document: { title: 'test', visibilityState: 'visible' },
  })
  h.load = diagnosticsLoader(h.context, h.dependencies)
  h.diagnostics = h.load('download/DownloadDiagnostics.ts').downloadDiagnostics
  h.evidence = h.load('download/AssetAttemptEvidence.ts').assetAttemptEvidence
  h.downloadStates = h.load('download/DownloadStates.ts').downloadStates
  h.downloadStates.replace([0])
  h.Download = h.load('download/Download.ts').Download
  const leaseModule = h.load('download/GlobalDownloadLease.ts')
  h.LeaseLostError = leaseModule.GlobalDownloadLeaseLostError
  h.realAcquire = leaseModule.GlobalDownloadLease.acquire
  h.lease = {
    async renew() {},
    async release() {},
    async reportThrottle() {
      throw new leaseModule.DownloadThrottledError(60000)
    },
  }
  leaseModule.GlobalDownloadLease.acquire = async () => h.lease
  h.start = () =>
    h.diagnostics.start({
      workId: 'work',
      index: 0,
      progressBarIndex: 0,
      taskBatch: 25,
      workType: 2,
    })
  h.active = (id) => h.diagnostics.active.get(id)
  h.stages = (id) =>
    h.diagnostics.events
      .filter((event) => event.diagnosticId === id)
      .map((event) => event.stage)
  return h
}

/** 加载真实控制器，仅跳过 UI 构造函数，保留事件和推进/重试实现。 */
function controller(h) {
  // 本套件的普通手动下载夹具已确认无托管标记；模式读取另由实际准备入口回归覆盖。
  h.load('download/ExportCustody.ts').exportCustody.preparation = null
  const source = fs
    .readFileSync(
      path.join(__dirname, '../src/ts/download/DownloadControl.ts'),
      'utf8'
    )
    .replace('new DownloadControl()', 'exports.Controller = DownloadControl')
  const exports = {}
  const dependencies = {
    ...h.dependencies,
    './DownloadDiagnostics': { downloadDiagnostics: h.diagnostics },
    './AssetAttemptEvidence': { assetAttemptEvidence: h.evidence },
    './DownloadStates': { downloadStates: h.downloadStates },
    '../download/Download': { Download: h.Download },
    './DownloadCompletion': h.load('download/DownloadCompletion.ts'),
    './AssetVersion': h.load('download/AssetVersion.ts'),
    './NativeOutcomes': h.load('download/NativeOutcomes.ts'),
  }
  vm.runInContext(
    `(function(require, exports) {${
      ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      }).outputText
    }\n})`,
    h.context
  )((name) => dependencies[name] || {}, exports)
  const ctl = Object.create(exports.Controller.prototype)
  h.nativeSetDownloaded = exports.Controller.prototype.setDownloaded
  h.nativeCheckCompleteWithError =
    exports.Controller.prototype.checkCompleteWithError
  Object.assign(ctl, {
    taskBatch: 25,
    activeCount: 1,
    taskList: {
      work: {
        index: 0,
        progressBarIndex: 0,
        queueIdentity: h.queueIdentity || 'original-queue',
        versionDigest: h
          .load('download/AssetVersion.ts')
          .assetVersionKey(h.store.result[0]),
        run: 'original-run',
      },
    },
    pause: false,
    stop: false,
    downloaded: 0,
    thread: 1,
    errorIdList: [],
  })
  // UI 统计不属于本测试，队列状态更新仍走实际 downloadOrSkipAFile。
  ctl.setDownloaded = () => {
    ctl.downloaded = h.downloadStates.downloadedCount()
  }
  ctl.checkCompleteWithError = () => {
    h.tailChecks = (h.tailChecks || 0) + 1
  }
  ctl.bindEvents()
  h.pageListener = h.runtimeListeners.at(-1)
  return ctl
}

/** 建立单次尝试，直接 await 下载方法来验证真实转换及异常控制流。 */
function attempt(h) {
  const task = Object.create(h.Download.prototype)
  Object.assign(task, {
    diagnosticId: h.start(),
    retry: 0,
    leaseLossRetry: 0,
    retryInterval: [],
    progressBarIndex: 0,
    downloadStatesIndex: 0,
    error: false,
    skip: false,
  })
  task.checkSize = async () => true
  task.checkColor = async () => {}
  task.waitPreviousFileDownload = async () => {}
  const arg = {
    id: 'work',
    index: 0,
    progressBarIndex: 0,
    taskBatch: 25,
    result: {
      id: 'work',
      idNum: 123,
      type: 2,
      index: 0,
      original: 'https://example.invalid/work.zip',
      ugoiraInfo: { frames: [] },
    },
  }
  return { task, arg, id: task.diagnosticId }
}

/** 页面实际接收的保存结果。 */
function pageResult(id, msg = 'downloaded', err = '') {
  return {
    msg,
    err,
    data: {
      id: 'work',
      diagnosticId: id,
      browserDownloadId: 77,
      blobURLFront: 'blob:front',
    },
  }
}

for (const outcome of ['success', 'state-error', 'handoff-error']) {
  test(`skip event finishes only after native advancement: ${outcome}`, () => {
    const h = harness()
    const ctl = controller(h)
    const { task, id } = attempt(h)
    const setDownloaded = ctl.setDownloaded
    ctl.setDownloaded = () => {
      assert.equal(h.active(id).stage, 'skip-advancement-pending')
      if (outcome === 'state-error') throw new Error('state failed')
      setDownloaded()
    }
    if (outcome === 'handoff-error') {
      h.store.result.push({ id: 'next' })
      ctl.createDownload = () => {
        throw new Error('handoff failed')
      }
    }
    task.skipDownload({ id: 'work', reason: 'duplicate', type: 2 })
    const event = h.events.find((event) => event.name === 'skipDownload')
    assert.equal(event.data.diagnosticId, id)
    assert.equal(event.data.reason, 'duplicate')
    assert.equal(event.data.type, 2)
    assert.equal(!!h.active(id), outcome !== 'success')
    assert.equal(h.diagnostics.watchdogs.has(id), outcome !== 'success')
    assert.equal(h.stages(id).includes('skipped'), outcome === 'success')
  })
}

test('skip without an advancement listener stays diagnosable; canceled skip is terminal', () => {
  const h = harness()
  const first = attempt(h)
  first.task.skipDownload({ id: 'work', reason: 'size' })
  assert.equal(h.active(first.id).stage, 'skip-advancement-pending')
  h.states.downloading = false
  const second = attempt(h)
  second.task.skipDownload({ id: 'work', reason: 'size' })
  assert.equal(h.active(second.id), undefined)
  assert.equal(h.diagnostics.watchdogs.has(second.id), false)
  assert.equal(h.stages(second.id).at(-1), 'skip-canceled')
  assert.equal(
    h.events.filter((event) => event.name === 'skipDownload').length,
    1
  )
})

test('conversion rejection after slot replacement returns null without retiring the new attempt', async () => {
  const h = harness(),
    { task, arg } = attempt(h)
  h.conversionFailure = true
  let owned = true
  task.isCurrent = () => owned
  const conversion = task.convertUgoira(
    arg.result,
    new Blob(['zip']),
    'work.zip'
  )
  owned = false
  assert.equal(await conversion, null)
  assert.equal(
    h.events.some((event) => event.name === 'downloadError'),
    false
  )
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(h.sent.length, 0)
})

for (const conversion of ['failure', 'success', 'no-conversion']) {
  test(`actual conversion path preserves save semantics: ${conversion}`, async () => {
    const h = harness()
    controller(h)
    const { task, arg, id } = attempt(h)
    h.conversionFailure = conversion === 'failure'
    if (conversion === 'no-conversion') h.settings.ugoiraSaveAsWebP = false
    await task.download(arg)
    await flush()
    const save = h.sent.find((message) => message.msg === 'save_work_file')
    if (conversion === 'failure') {
      assert.equal(task.error, true)
      assert.equal(save, undefined)
      assert.equal(h.downloadStates.states[0], 0)
      assert.equal(h.stages(id).at(-1), 'conversion-error')
      assert.equal(h.stages(id).includes('conversion-complete'), false)
      assert.equal(
        h.events.filter((event) => event.name === 'downloadSuccess').length,
        0
      )
    } else {
      assert.equal(save.diagnosticId, id)
      assert.equal(save.blob, undefined) // Chrome 默认发送 Blob URL。
      assert.equal(
        save.fileName,
        conversion === 'success' ? 'work.webp' : 'work.zip'
      )
      const complete = h.diagnostics.events.find(
        (event) =>
          event.diagnosticId === id && event.stage === 'conversion-complete'
      )
      assert.equal(
        complete.details.blobBytes,
        conversion === 'success' ? h.converted.size : 3
      )
    }
    if (conversion !== 'failure') {
      assert.equal(h.active(id).stage, 'browser-save-message-resolved')
      h.pageListener(pageResult(id))
      await flush()
      assert.equal(h.downloadStates.states[0], 1)
      assert.equal(h.stages(id).at(-1), 'page-download-complete')
    }
    assert.equal(h.active(id), undefined)
    assert.equal(h.diagnostics.watchdogs.has(id), false)
  })
}

for (const advanced of [true, false]) {
  test(`USER_CANCELED keeps watchdog until advancement succeeds: ${advanced}`, () => {
    const h = harness()
    const ctl = controller(h)
    const id = h.start()
    if (!advanced)
      ctl.setDownloaded = () => {
        throw new Error('failed')
      }
    h.pageListener(pageResult(id, 'download_err', 'USER_CANCELED'))
    assert.equal(h.sleeps.length, 0)
    assert.equal(!!h.active(id), !advanced)
    assert.equal(h.diagnostics.watchdogs.has(id), !advanced)
    assert.equal(h.stages(id).includes('page-download-canceled'), advanced)
  })
}

for (const retry of [
  'accepted',
  'sleep-rejected',
  'handoff-threw',
  'no-task',
]) {
  test(`saveFileError retains diagnostics through delayed retry: ${retry}`, async () => {
    const h = harness()
    const ctl = controller(h)
    const id = h.start()
    if (retry === 'handoff-threw')
      ctl.createDownload = () => {
        throw new Error('failed retry')
      }
    if (retry === 'no-task')
      h.downloadStates.getFirstDownloadItem = () => undefined
    h.pageListener(pageResult(id, 'download_err', 'FILE_FAILED'))
    assert.equal(h.sleeps.length, 1)
    assert.equal(h.sleeps[0].ms, 3000)
    assert.equal(h.active(id).stage, 'page-save-retry-pending')
    assert.equal(h.diagnostics.watchdogs.has(id), true)
    assert.equal(h.downloadStates.states[0], 0)
    // 超过五分钟仍未结算的延迟保留真实看门狗；不运行真实计时器。
    h.now += 600000
    assert.equal(h.active(id).stage, 'page-save-retry-pending')
    if (retry === 'sleep-rejected')
      h.sleeps[0].reject(new Error('sleep failed'))
    else h.sleeps[0].resolve()
    await flush()
    assert.equal(!!h.active(id), retry !== 'accepted')
    assert.equal(h.diagnostics.watchdogs.has(id), retry !== 'accepted')
    if (retry === 'accepted') {
      assert.equal(h.stages(id).at(-1), 'page-save-retry-started')
      const next = h.diagnostics.pageSnapshot().activeTasks
      assert.equal(next.length, 1)
      assert.notEqual(next[0].diagnosticId, id)
      assert.equal(next[0].taskBatch, 25)
      assert.equal(next[0].index, 0)
      assert.equal(h.downloadStates.states[0], 0)
    } else if (retry !== 'no-task') {
      assert.equal(h.active(id).stage, 'page-save-retry-rejected')
    }
    assert.equal(
      h.events.filter((event) => event.name === 'saveFileError').length,
      1
    )
    assert.equal(h.sleeps.length, 1)
  })
}

for (const status of [404, 500]) {
  test(`HTTP ${status} at retryMax waits for skip acknowledgement`, async () => {
    const h = harness()
    const ctl = controller(h)
    const { task, arg, id } = attempt(h)
    h.fetch = async () => new Response(null, { status })
    ctl.setDownloaded = () => {
      throw new Error('failed advance')
    }
    await task.download(arg)
    assert.equal(task.retry, 2)
    assert.equal(h.active(id).stage, 'skip-advancement-pending')
    assert.equal(h.diagnostics.watchdogs.has(id), true)
    assert.equal(h.stages(id).includes('skipped'), false)
  })
}

for (const lease of ['terminal', 'nonterminal', 'handoff-error']) {
  test(`actual lease-loss retry path: ${lease}`, async () => {
    const h = harness()
    const { task, arg, id } = attempt(h)
    let renewals = 0
    h.lease.renew = async () => {
      if (lease !== 'nonterminal' || renewals++ === 0)
        throw new h.LeaseLostError()
    }
    if (lease === 'handoff-error') h.eventFailure = 'downloadError'
    if (lease === 'handoff-error')
      await assert.rejects(task.download(arg), /native handoff failed/)
    else await task.download(arg)
    assert.equal(task.leaseLossRetry, lease === 'nonterminal' ? 1 : 2)
    if (lease === 'terminal') {
      assert.equal(h.active(id), undefined)
      assert.equal(h.diagnostics.watchdogs.has(id), false)
      assert.equal(
        h.stages(id).filter((stage) => stage === 'global-lease-lost').length,
        1
      )
      assert.equal(h.sent.length, 0)
    } else {
      assert.ok(h.active(id))
      assert.equal(h.diagnostics.watchdogs.has(id), true)
      assert.equal(h.stages(id).includes('global-lease-lost'), false)
    }
    assert.equal(
      h.events.filter((event) => event.name === 'downloadError').length,
      lease === 'nonterminal' ? 0 : 1
    )
  })
}

/** 执行完整 worker 监听器，替换外部浏览器 I/O。 */
function worker(h) {
  h.workerDiagnostics = h.load(
    'serviceWorker/DownloadWorkerDiagnostics.ts'
  ).downloadWorkerDiagnostics
  h.load('serviceWorker/background.ts')
  h.workerListener = h.runtimeListeners.at(-1)
}

for (const outcome of ['accepted', 'rejected']) {
  test(
    'actual auxiliary worker submission remains pending until browser ' +
      outcome,
    async () => {
      const h = harness()
      worker(h)
      const gate = deferred()
      let settled = false
      h.browser.downloads.download = (options) => {
        h.nativeDownloads.push(options)
        return gate.promise
      }
      // 将真实 SendDownload 的消息交给真实 worker，不伪造成功回执。
      h.browser.runtime.sendMessage = (message) =>
        h.workerListener(message, { tab: { id: 7 } })
      const { SendDownload } = h.load('download/SendDownload.ts')
      const pending = SendDownload.noReply(
        new Blob(['sidecar']),
        'sidecar.txt',
        'downloadsAPI'
      )
      pending.then(
        () => {
          settled = true
        },
        () => {
          settled = true
        }
      )
      const rejected =
        outcome === 'rejected'
          ? assert.rejects(pending, /browser refused/)
          : undefined
      await flush()
      assert.equal(h.nativeDownloads.length, 1)
      assert.equal(settled, false)
      if (outcome === 'accepted') {
        gate.resolve(1)
        await pending
        assert.equal(h.deliveries.length, 0)
        await h.onChanged({ id: 1, state: { current: 'complete' } })
        assert.equal(h.deliveries.length, 0)
        assert.ok(h.revoked.includes('blob:prepared'))
      } else {
        gate.reject(new Error('browser refused'))
        await rejected
      }
      assert.equal(settled, true)
      assert.equal(h.nativeDownloads.length, 1)
    }
  )
}

for (const native of ['complete', 'error', 'simulated']) {
  for (const delivered of ['resolved', 'rejected']) {
    test(`worker ${native}: stays active while pending, then ${delivered}`, async () => {
      const h = harness()
      worker(h)
      const message = {
        msg:
          native === 'simulated'
            ? 'save_work_file_a_download'
            : 'save_work_file',
        id: 'work',
        taskBatch: 25,
        diagnosticId: '25:0:1',
        fileName: 'work.webp',
        blobURL: 'blob:front',
      }
      await h.workerListener(message, { tab: { id: 7 } })
      await flush()
      if (native !== 'simulated') {
        const detail =
          native === 'complete'
            ? { id: 1, state: { current: 'complete' } }
            : { id: 1, error: { current: 'FILE_FAILED' } }
        await h.onChanged(detail)
        // 待交付时原生账目已清理，再次通知不重复发送结果。
        await h.onChanged(detail)
        assert.ok(h.revoked.includes('blob:front'))
        if (native === 'error') assert.equal(h.stored.idList[7].length, 0)
      }
      assert.equal(h.deliveries.length, 1)
      assert.equal(h.nativeDownloads.length, native === 'simulated' ? 0 : 1)
      const pending = await h.workerDiagnostics.snapshot(7)
      assert.equal(pending.active.length, 1)
      assert.equal(pending.active[0].stage, 'result-message-pending')
      const delivery = h.deliveries[0]
      assert.equal(delivery.tabId, 7)
      assert.equal(
        delivery.message.msg,
        native === 'error' ? 'download_err' : 'downloaded'
      )
      assert.equal(delivery.message.data.diagnosticId, message.diagnosticId)
      if (delivered === 'resolved') delivery.resolve()
      else delivery.reject(new Error('Receiving end does not exist'))
      await flush()
      const settled = await h.workerDiagnostics.snapshot(7)
      assert.equal(settled.active.length, 0)
      assert.ok(
        settled.recentEvents.some(
          (event) =>
            event.stage ===
            (delivered === 'resolved'
              ? 'result-message-resolved'
              : 'result-delivery-failed')
        )
      )
      if (delivered === 'rejected') {
        const report = h.stored.downloadHangDiagnostics[0].report
        assert.equal(report.reason, 'result-message-rejected')
        assert.equal(report.details.diagnosticId, message.diagnosticId)
        assert.equal(report.details.workId, 'work')
        assert.equal(
          report.details.nativeError,
          native === 'error' ? 'FILE_FAILED' : ''
        )
        assert.match(report.details.error, /Receiving end/)
        assert.equal(report.worker.active[0].stage, 'result-message-rejected')
        if (native !== 'simulated') {
          assert.equal(report.details.browserDownloadId, 1)
          assert.equal(report.worker.downloads[0].id, 1)
        }
      } else assert.equal(h.stored.downloadHangDiagnostics, undefined)
      assert.equal(h.deliveries.length, 1)
    })
  }
}

/** 双重 404 要有相同版本的实证，不能用前面的 5xx 充数。 */
for (const [sequence, expected, stored] of [
  [[404], 2, true],
  [[500], 10, false],
  [[503], 1, false],
  [[429], 1, false],
  [[500, 404, 404], 3, true],
]) {
  test('retry policy ' + sequence.join(','), async () => {
    const h = harness()
    h.store.loggedUserID = '77'
    h.dependencies['../Config'].Config.retryMax = 10
    const { task, arg } = attempt(h)
    arg.id = '42_p0'
    arg.result.original =
      'https://i.pximg.net/img-original/img/2026/12/20/01/02/03/42_p0.png'
    let hits = 0
    h.fetch = async () =>
      new Response(null, {
        status: sequence[Math.min(hits++, sequence.length - 1)],
      })
    await task.download(arg)
    assert.equal(hits, expected)
    const counters = h.diagnostics.pageSnapshot().assetRequests['1440m']
    assert.equal(counters.starts, expected)
    assert.equal(counters.retries, expected - 1)
    assert.equal(counters.repeatMissing, Number(stored))
    if ([429, 503].includes(sequence[0])) {
      assert.equal(counters.limited + counters.unavailable, 1)
      assert.equal(
        h.events.filter(
          (e) =>
            e.name === 'requestPauseDownload' &&
            e.data.reason === 'rate-limited'
        ).length,
        1
      )
      assert.equal(
        h.events.some((e) =>
          ['downloadError', 'skipDownload', 'downloadSuccess'].includes(e.name)
        ),
        false
      )
    }
    const writes = h.sent.filter((x) => x.msg === 'ppbd_record_404')
    assert.equal(writes.length, Number(stored))
    if (stored) assert.equal(writes[0].asset.url, arg.result.original)
  })
}

test('known missing version advances without fetching or claiming a successful save', async () => {
  const h = harness()
  const { task, arg } = attempt(h)
  h.store.loggedUserID = '77'
  arg.id = '42_p0'
  arg.result.type = 0
  arg.result.original =
    'https://i.pximg.net/img-original/img/2026/12/20/01/02/03/42_p0.png'
  h.dependencies['./DownloadRecord'].downloadRecord.checkDeduplication =
    async () => false
  h.browser.runtime.sendMessage = async (x) => x.msg === 'ppbd_check_404'
  let probes = 0
  task.checkWidthHeight = async () => {
    probes++
    return true
  }
  let fetched = 0
  task.download = async () => {
    fetched++
  }
  await task.beforeDownload(arg)
  assert.equal(fetched, 0)
  assert.equal(probes, 0)
  assert.equal(
    h.events.find((e) => e.name === 'skipDownload').data.reason,
    'cached404'
  )
  assert.equal(
    h.events.some((e) => e.name === 'downloadSuccess'),
    false
  )
  h.browser.runtime.sendMessage = async () => {
    throw new Error('unavailable')
  }
  const next = attempt(h).task
  next.checkWidthHeight = task.checkWidthHeight
  next.download = task.download
  await next.beforeDownload(arg)
  assert.equal(probes, 1)
  assert.equal(fetched, 1)
})

test('terminal tasks release their slots and stale deliveries cannot advance a replacement', async () => {
  const h = harness()
  const ctl = controller(h)
  ctl.taskList.work.diagnosticId = 'owned'
  h.pageListener(pageResult('stale'))
  assert.equal(h.downloadStates.downloadedCount(), 0)
  h.pageListener(pageResult('owned'))
  h.pageListener(pageResult('owned'))
  await flush()
  assert.equal(h.downloadStates.downloadedCount(), 1)
  assert.equal(ctl.activeCount, 0)
  assert.equal(Object.keys(ctl.taskList).length, 0)
  assert.equal(h.events.filter((e) => e.name === 'downloadSuccess').length, 1)
})

test('bounded queue admits at most two slots with six workers and a hole', () => {
  const h = harness()
  const ctl = controller(h)
  h.store.result = Array.from({ length: 9 }, (_, i) => ({
    id: 'w' + i,
    type: 0,
  }))
  h.downloadStates.replace([1, -1, 1, -1, -1, -1, -1, -1, -1])
  Object.assign(ctl, {
    thread: 6,
    taskList: {},
    activeCount: 0,
    batchEnd: 4,
    downloaded: 2,
  })
  for (let i = 0; i < 6; i++) ctl.createDownload(i)
  assert.deepEqual(Object.keys(ctl.taskList), ['w1', 'w3'])
  assert.equal(ctl.activeCount, 2)
  for (const id of ['w3', 'w1']) {
    const data = { id, diagnosticId: ctl.taskList[id].diagnosticId }
    assert.equal(ctl.downloadOrSkipAFile(data), true)
  }
  assert.equal(ctl.activeCount, 0)
  assert.equal(h.downloadStates.summary().inProgress, 0)
  assert.equal(h.downloadStates.downloadedCount(), 4)
  assert.equal(h.downloadStates.states[4], -1)
})

test('large sparse queue cursor rewinds on save retry and resume', () => {
  const h = harness(),
    d = h.downloadStates
  const arr = Array(120000).fill(1)
  arr[600] = arr[99999] = arr[119999] = -1
  d.replace(arr)
  assert.equal(d.getFirstDownloadItem(), 600)
  assert.equal(d.getFirstDownloadItem(), 99999)
  d.setState(600, -1)
  assert.equal(d.getFirstDownloadItem(), 600)
  d.setState(600, 1)
  d.resume()
  assert.equal(d.getFirstDownloadItem(), 99999)
  assert.equal(d.getFirstDownloadItem(), 119999)
  assert.equal(d.getFirstDownloadItem(), undefined)
  d.clear()
  d.replace([-1])
  assert.equal(d.getFirstDownloadItem(), 0)
})

/** 让真实租约客户端连接隔离的 worker，跨重载只保留浏览器存储。 */
function mediaHarness(stored) {
  const h = harness()
  if (stored) h.stored = structuredClone(stored)
  h.now = 1700000000000
  h.context.Date = class extends Date {
    static now() {
      return h.now
    }
  }
  h.context.crypto = require('node:crypto').webcrypto
  h.tab = 1
  h.media = h.load('download/GlobalDownloadLease.ts')
  h.media.GlobalDownloadLease.acquire = h.realAcquire
  h.load('serviceWorker/background.ts')
  h.browser.runtime.connect = ({ name }) => {
    let send, receive
    h.onConnect({
      name,
      sender: { tab: { id: h.tab } },
      onMessage: {
        addListener(fn) {
          send = fn
        },
      },
      postMessage(reply) {
        receive(reply)
      },
    })
    return {
      onMessage: {
        addListener(fn) {
          receive = fn
        },
      },
      onDisconnect: { addListener() {} },
      postMessage(msg) {
        send(msg)
      },
      disconnect() {},
    }
  }
  return h
}

test('a rate signal pauses media across tabs and worker reloads without replay', async () => {
  const h = mediaHarness()
  let hits = 0
  h.fetch = async () => {
    hits++
    return new Response(null, {
      status: 429,
      headers: { 'Retry-After': '7500' },
    })
  }
  const run = async () => {
    const { task, arg } = attempt(h)
    await task.download(arg)
    assert.equal(h.events.at(-1).data.reason, 'rate-limited')
  }
  await run()
  assert.equal(h.stored.globalDownloadLease, undefined)
  assert.equal(h.stored.ppbdMediaCooldown.until, h.now + 7500000)
  h.tab++
  await run()
  assert.equal(hits, 1)
  const next = mediaHarness(h.stored)
  const acquire = () => next.realAcquire('media', () => false)
  next.now += 7499999
  await assert.rejects(acquire(), next.media.DownloadThrottledError)
  next.now++
  const lease = await acquire()
  await assert.rejects(
    lease.reportThrottle(new Response(null, { status: 503 })),
    (e) => e.delayMs === 120000
  )
  await lease.release()
  next.now += 120000 + 3600000
  const cooled = await acquire()
  await assert.rejects(
    cooled.reportThrottle(new Response(null, { status: 429 })),
    (e) => e.delayMs === 60000
  )
  await cooled.release()
})

test('only the lease owner can report a throttle and auxiliary fetches respect it', async () => {
  const h = mediaHarness()
  const lease = await h.realAcquire('media', () => false)
  h.tab++
  await assert.rejects(
    lease.reportThrottle(new Response(null, { status: 429 })),
    h.media.DownloadThrottledError
  )
  assert.equal(h.stored.ppbdMediaCooldown, undefined)
  h.tab--
  await lease.release()
  let hits = 0
  h.fetch = async () => {
    hits++
    return new Response('busy', { status: 503 })
  }
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      h.media.fetchGlobalDownloadBody('unused', 'test', 'blob'),
      h.media.DownloadThrottledError
    )
  assert.equal(hits, 1)
  assert.equal(h.stored.ppbdMediaCooldown.until, h.now + 60000)
})

/** 用实际合并入口和图片下载器验证限流不能退化成缺失图片。 */
function throttledMerge(h, asset) {
  h.store.result = [] // 独立合并没有 DownloadControl 原生下载队列。
  h.dependencies['../API'] = { API: {} }
  h.dependencies['./DownloadInterval'].downloadInterval.checkDisable = () =>
    false
  h.dependencies['../Tools'].Tools.converNovelEmbeddedImagetUrl = (url) => url
  h.dependencies['../Tools'].Tools.getLoggedUserID = () => ''
  h.settings.downloadNovelCoverImage = true
  h.settings.downloadNovelEmbeddedImage = true
  h.settings.novelEmbeddedImageSize = 'original'
  h.settings.novelSaveAs = 'epub'
  h.settings.saveNovelMeta = true
  h.dependencies['../Log'].log.persistentRefresh = () => {}
  h.utils.getExtension = () => 'png'
  const cover = h.load('download/DownloadNovelCover.ts').downloadNovelCover
  const embedded = h.load(
    'download/DownloadNovelEmbeddedImage.ts'
  ).downloadNovelEmbeddedImage
  const glossary = h.load(
    'download/DownloadNovelGlossaryImage.ts'
  ).downloadNovelGlossaryImage
  let saves = 0,
    records = 0,
    finishes = 0
  const dependencies = {
    ...h.dependencies,
    '../crawl/CrawlRateClient': {
      CrawlRateClient: class {
        finish() {
          finishes++
        }
      },
    },
    './MergeNovelFileName': {
      mergeNovelFileName: { getName: () => 'fixture' },
    },
    '../download/DownloadNovelCover': { downloadNovelCover: cover },
    './DownloadNovelEmbeddedImage': { downloadNovelEmbeddedImage: embedded },
    './DownloadNovelGlossaryImage': { downloadNovelGlossaryImage: glossary },
  }
  const exports = {}
  const source = fs.readFileSync(
    path.join(__dirname, '../src/ts/download/MergeNovel.ts'),
    'utf8'
  )
  vm.runInContext(
    `(function(require,exports){${
      ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText
    }\n})`,
    h.context
  )((name) => dependencies[name] || {}, exports)
  const merge = new exports.MergeNovel()
  merge.initMergeContext = () => ''
  merge.checkCanMergeSeries = async () => true
  merge.logMergeStart = merge.closeSettingsPanelOnSeriesPage = () => {}
  merge.tryGetNovelIds = async () => {
    merge.novelIdList = ['fixture']
    return true
  }
  merge.enableSlowModeIfNeeded = () => {}
  merge.getAllNovelData = async () => {
    merge.allNovelData = [
      {
        id: 'fixture',
        title: 'fixture',
        no: 1,
        embeddedImages: asset === 'embedded' ? { 1: 'unused' } : null,
      },
    ]
  }
  merge.loadGlossaryData = async () => {
    merge.glossaryImages =
      asset === 'glossary'
        ? [{ urls: { original: 'unused' }, novelImageId: 'fixture' }]
        : []
  }
  merge.loadSeriesData = async () => ({
    cover: { urls: { original: asset === 'cover' ? 'unused' : '' } },
  })
  // 保留实际 mergeByFormat/mergeEPUB/图片阶段，只替换排版和保存 I/O。
  merge.buildEPUBDescription = () => ''
  merge.buildEPUBDescriptionWithImages = (description) => description
  merge.createEPUB = () => ({ add() {}, cover() {}, image() {} })
  merge.buildEpisodeCoverHtml = async () => ''
  merge.buildEpisodeMetaHtml = () => ''
  merge.buildEPUBChapterContent = async () =>
    asset === 'embedded' ? '[uploadedimage:1]' : ''
  merge.buildEPUBChapterTitle = () => 'fixture'
  merge.logDownloadGlossaryImage = () => {}
  merge.saveEPUBFile = async () => {
    saves++
  }
  merge.downloadSeriesCoverFile = async () => {}
  merge.logMergeFinished = merge.scheduleReset = () => {}
  merge.saveMergedNovelDownloadRecords = async () => {
    records++
  }
  return {
    run: () => merge.merge('fixture'),
    counts: () => ({ saves, records, finishes }),
  }
}

for (const status of [429, 503]) {
  for (const asset of ['cover', 'embedded', 'glossary']) {
    test(`standalone merge holds ${asset} on ${status} without save, history or GET replay`, async () => {
      const h = mediaHarness()
      let gets = 0
      h.fetch = async () => {
        gets++
        return new Response('busy', { status })
      }
      const merge = throttledMerge(h, asset)
      await assert.rejects(merge.run(), h.media.DownloadThrottledError)
      assert.deepEqual(merge.counts(), { saves: 0, records: 0, finishes: 1 })
      assert.equal(gets, 1)
      assert.equal(h.stored.globalDownloadLease, undefined)
      assert.equal(h.nativeDownloads.length, 0)
      assert.equal(h.events.at(-1).data.reason, 'rate-limited')
      const blocked = throttledMerge(h, asset)
      await assert.rejects(blocked.run(), h.media.DownloadThrottledError)
      assert.deepEqual(blocked.counts(), { saves: 0, records: 0, finishes: 1 })
      assert.equal(gets, 1)
    })
  }
}

for (const asset of ['cover', 'embedded', 'glossary']) {
  test(`standalone merge preserves successful ${asset} downloads`, async () => {
    const h = mediaHarness()
    let gets = 0
    h.fetch = async () => {
      gets++
      return new Response('image')
    }
    const merge = throttledMerge(h, asset)
    assert.equal(await merge.run(), 1)
    assert.deepEqual(merge.counts(), { saves: 1, records: 1, finishes: 1 })
    assert.equal(gets, 1)
    assert.equal(h.stored.globalDownloadLease, undefined)
    assert.equal(
      h.events.some((e) => e.name === 'requestPauseDownload'),
      false
    )
  })
}

test('Retry-After supports seconds, dates with server skew, malformed and oversized input', () => {
  const h = mediaHarness()
  const parse = (value, offset = 0) =>
    h.media.retryDelay(
      new Headers({
        'Retry-After': value,
        Date: new Date(h.now + offset).toUTCString(),
      })
    )
  assert.equal(parse('120'), 120000)
  assert.equal(parse(new Date(h.now + 100000).toUTCString(), -20000), 120000)
  for (const bad of ['-1', '1.5', 'invalid', '']) assert.equal(parse(bad), 0)
  assert.equal(parse('9'.repeat(32)), Number.MAX_SAFE_INTEGER)
})

test('page counters expire, omit asset details and distinguish recovery from repeated 404', async () => {
  const h = mediaHarness()
  const metrics = h.load('download/AssetRequestMetrics.ts').assetRequestMetrics
  const run = (retry = false) =>
    metrics.fetch('sensitive', new AbortController().signal, retry, retry)
  h.fetch = async () => new Response(null, { status: 404 })
  await run()
  h.now += 4500
  h.fetch = async () => new Response('ok')
  await run(true)
  assert.equal(metrics.snapshot()['15m'].okAfterMissing, 1)
  assert.equal(metrics.snapshot()['15m'].gapsBelow5s, 1)
  assert.equal(metrics.snapshot()['15m'].repeatMissing, 0)
  assert.ok(!JSON.stringify(metrics.snapshot()).includes('sensitive'))
  h.now += 15 * 60000
  assert.equal(metrics.snapshot()['15m'].starts, 0)
  assert.equal(metrics.snapshot()['60m'].starts, 2)
  h.now += 1440 * 60000
  assert.equal(metrics.snapshot()['1440m'].starts, 0)
})

/** 从真实发送快照合并同一次尝试的阶段。 */
function attemptRecords(h) {
  const merge = h.load('download/AssetAttemptEvidence.ts').mergeAttempt
  const records = new Map()
  for (const packet of h.evidencePackets)
    records.set(packet.id, merge(records.get(packet.id), packet))
  return [...records.values()]
}

for (const failure of [
  'incomplete-body',
  'lease-loss',
  'lease-failure',
  'downstream-error',
]) {
  test(`attempt evidence separates HTTP 200, body completion and ${failure} retry`, async () => {
    const h = harness()
    const { task, arg } = attempt(h)
    let requests = 0,
      renewals = 0
    h.fetch = async () => {
      requests++
      if (failure === 'incomplete-body' && requests === 1) {
        let read = false
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (read) controller.error(new Error('incomplete body'))
              else {
                read = true
                controller.enqueue(new Uint8Array([1, 2, 3]))
              }
            },
          })
        )
      }
      return new Response('complete')
    }
    h.lease.renew = async () => {
      if (failure === 'lease-loss' && renewals++ === 0)
        throw new h.LeaseLostError()
      if (failure === 'lease-failure' && renewals++ === 0)
        throw new Error('lease port unavailable')
    }
    if (failure === 'downstream-error') {
      arg.result.type = 0
      let filters = 0
      task.checkColor = async () => {
        if (filters++ === 0) throw new Error('downstream filter failed')
      }
    }
    await task.download(arg)
    await flush()
    const records = attemptRecords(h)
    assert.equal(requests, 2)
    assert.equal(records.length, 2)
    assert.equal(records[0].status, 200)
    assert.equal(
      records[0].stages['body-complete'] !== undefined,
      failure === 'downstream-error'
    )
    assert.equal(records[0].rare, true)
    assert.equal(records[1].parent, records[0].id)
    assert.equal(records[1].reason, failure)
    assert.ok(records[1].stages['body-complete'] !== undefined)
    assert.equal(records[1].stages['browser-download-complete'], undefined)
    assert.equal(records[1].stages['history-committed'], undefined)
    assert.equal(h.sent.filter((m) => m.msg === 'save_work_file').length, 1)
  })
}

test('failed diagnostic persistence does not create GETs or change a successful save handoff', async () => {
  const h = harness()
  h.evidenceFailure = true
  const { task, arg } = attempt(h)
  let requests = 0
  h.fetch = async () => {
    requests++
    return new Response('complete')
  }
  await task.download(arg)
  await flush()
  assert.equal(requests, 1)
  assert.equal(task.retry + task.leaseLossRetry, 0)
  assert.equal(h.sent.filter((m) => m.msg === 'save_work_file').length, 1)
  assert.ok(h.evidence.health().persistenceFailures > 0)
})

test('browser save failure links the actual replacement Download request to the completed body', async () => {
  const h = harness(),
    ctl = controller(h)
  const { task, arg, id } = attempt(h)
  h.store.result = [arg.result]
  h.settings.downType2 = true
  h.dependencies['./DownloadRecord'].downloadRecord.checkDeduplication =
    async () => false
  ctl.taskList.work.diagnosticId = id
  let requests = 0
  h.fetch = async () => {
    requests++
    return new Response('complete')
  }
  await task.download(arg)
  await flush()
  h.pageListener(pageResult(id, 'download_err', 'FILE_FAILED'))
  assert.equal(h.sleeps.length, 1)
  h.sleeps[0].resolve()
  await flush()
  await flush()
  const records = attemptRecords(h)
  assert.equal(requests, 2)
  assert.equal(records.length, 2)
  assert.notEqual(ctl.taskList.work.diagnosticId, id)
  assert.equal(records[1].reason, 'browser-save-retry')
  assert.equal(records[1].parent, records[0].id)
  assert.ok(records[0].stages['body-complete'] !== undefined)
  assert.ok(records[0].stages['page-download-error'] !== undefined)
  assert.equal(h.downloadStates.downloadedCount(), 0)
})

test('durable rare attempts survive worker/document reload and normal-record eviction', async () => {
  const h = harness()
  const journal = h.load('serviceWorker/AssetAttemptJournal.ts')
  const { task, arg } = attempt(h)
  h.fetch = async () => new Response('complete')
  await task.download(arg)
  await flush()
  const record = h.evidence.packet(task.diagnosticId)
  record.rare = true
  record.stages['browser-download-error'] = Date.now()
  await journal.persistAssetAttempt(record)
  for (let i = 0; i < 90; i++) {
    await journal.persistAssetAttempt({
      ...record,
      id: `fixture-document:${i}`,
      rare: false,
      stages: {},
    })
  }
  const next = harness()
  next.stored = structuredClone(h.stored)
  const reloaded = next.load('serviceWorker/AssetAttemptJournal.ts')
  const summary = await reloaded.assetAttemptSummary()
  assert.equal(summary.retained, 65)
  assert.equal(summary.rare, 1)
  assert.equal(summary.evictions, 26)
  assert.equal(summary.stages['browser-download-error'], 1)
  const exported = JSON.stringify(summary)
  for (const privateValue of [
    record.id,
    'position',
    'batch',
    'example.invalid',
    'work.zip',
  ])
    assert.ok(!exported.includes(privateValue))
  assert.ok(
    JSON.stringify(next.stored.ppbdAssetAttemptEvidenceV1).length < 524288
  )
})

for (const status of [429, 503]) {
  test(`initial HTTP ${status} evidence survives routine traffic and worker reload`, async () => {
    const h = harness()
    h.journal = h.load('serviceWorker/AssetAttemptJournal.ts')
    const { task, arg } = attempt(h)
    let requests = 0
    h.fetch = async () => {
      requests++
      return new Response(null, { status })
    }
    await task.download(arg)
    await flush()
    const record = h.evidence.packet(task.diagnosticId)
    assert.equal(requests, 1)
    assert.equal(task.retry + task.leaseLossRetry, 0)
    assert.equal(h.sent.filter((m) => m.msg === 'save_work_file').length, 0)
    assert.equal(record.status, status)
    assert.equal(record.reason, 'initial-or-restored')
    assert.equal(record.rare, true)
    assert.ok(record.stages['rate-limited'] !== undefined)
    assert.equal(record.stages['request-failed'], undefined)
    assert.equal(record.stages['body-complete'], undefined)
    await h.journal.persistAssetAttempt(record)
    for (let i = 0; i < 90; i++) {
      await h.journal.persistAssetAttempt({
        ...record,
        id: `fixture-document:${i}`,
        status: 200,
        rare: false,
        stages: { 'body-complete': Date.now() },
      })
    }
    const next = harness()
    next.stored = structuredClone(h.stored)
    const summary = await next
      .load('serviceWorker/AssetAttemptJournal.ts')
      .assetAttemptSummary()
    assert.equal(summary.retained, 65)
    assert.equal(summary.rare, 1)
    assert.equal(summary.evictions, 26)
    assert.equal(summary.stages['rate-limited'], 1)
    assert.equal(summary.successfulResponses, 64)
  })
}

test('late page snapshots cannot erase actual worker save completion', async () => {
  const h = harness()
  worker(h)
  const { task, arg, id } = attempt(h)
  await task.download(arg)
  await flush()
  const message = h.sent.find((m) => m.msg === 'save_work_file')
  await h.workerListener(message, { tab: { id: 7 } })
  await h.onChanged({ id: 1, state: { current: 'complete' } })
  await flush()
  const journal = h.load('serviceWorker/AssetAttemptJournal.ts')
  await journal.persistAssetAttempt(h.evidence.packet(id))
  const summary = await journal.assetAttemptSummary()
  assert.equal(summary.successfulResponses, 1)
  assert.equal(summary.stages['body-complete'], 1)
  assert.equal(summary.stages['browser-download-complete'], 1)
  assert.equal(summary.stages['history-committed'], 0)
})

test('stalled diagnostics stay bounded without holding the native transfer', async () => {
  const h = harness()
  h.evidence.configure(() => new Promise(() => {}))
  for (let i = 0; i < 400; i++) {
    h.evidence.start(`task-${i}`, 25, i)
    h.evidence.begin(`task-${i}`, true)
    h.evidence.stage(`task-${i}`, 'fetch-start')
  }
  const health = h.evidence.health()
  assert.equal(health.retainedTasks, 256)
  assert.equal(health.pending, 32)
  assert.equal(health.inFlight, 1)
  assert.ok(health.queueDrops > 0)
  let gets = 0
  h.fetch = async () => {
    gets++
    return new Response('complete')
  }
  const { task, arg } = attempt(h)
  await task.download(arg)
  assert.equal(gets, 1)
  assert.equal(h.sent.filter((m) => m.msg === 'save_work_file').length, 1)
})

test('actual storage rejection leaves one GET and one native save handoff', async () => {
  const h = harness()
  h.journal = h.load('serviceWorker/AssetAttemptJournal.ts')
  h.browser.storage.local.set = async () => {
    throw new Error('storage unavailable')
  }
  const { task, arg } = attempt(h)
  let gets = 0
  h.fetch = async () => {
    gets++
    return new Response('complete')
  }
  await task.download(arg)
  await flush()
  const reply = await h.journal.persistAssetAttempt(
    h.evidence.packet(task.diagnosticId)
  )
  assert.equal(reply.stored, false)
  assert.equal(gets, 1)
  assert.equal(h.sent.filter((m) => m.msg === 'save_work_file').length, 1)
  assert.ok((await h.journal.assetAttemptSummary()).failures > 0)
})

test('real lease acquire, forced EOF renewal and release remain independent of diagnostics', async () => {
  const h = mediaHarness()
  const { task, arg, id } = attempt(h)
  await task.download(arg)
  await flush()
  const record = h.evidence.packet(id)
  for (const phase of [
    'lease-acquired',
    'lease-renewed',
    'lease-released',
    'body-eof',
    'body-complete',
  ]) {
    assert.ok(record.stages[phase] !== undefined, phase)
  }
  assert.equal(record.renewals, 1)
  assert.equal(h.stored.globalDownloadLease, undefined)
  const lease = await h.realAcquire(
    'media',
    () => false,
    () => {
      throw new Error('diagnostic callback failed')
    }
  )
  await lease.renew(true)
  await lease.release()
  assert.equal(h.stored.globalDownloadLease, undefined)
})

for (const outcome of ['commit', 'abort']) {
  test(`history evidence waits for the actual IndexedDB transaction: ${outcome}`, async () => {
    const h = harness()
    let tx
    h.dependencies['../utils/IndexedDB'] = {
      IndexedDB: class {
        async open() {
          this.db = {
            transaction() {
              tx = {
                objectStore: () => ({ put() {} }),
                error: new Error('abort'),
              }
              return tx
            },
          }
        }
      },
    }
    h.dependencies['./DownloadRecordManager'] = {
      DownloadRecordManager: class {},
    }
    const history = h.load('download/DownloadRecord.ts').downloadRecord
    await history.dbReady
    const { task, arg, id } = attempt(h)
    h.store.findResult = () => ({
      ...arg.result,
      id: '123_p0',
      original:
        'https://i.pximg.net/img-original/img/2026/12/31/00/00/00/123_p0.jpg',
    })
    await task.download(arg)
    const commit = history.commitResult(h.store.findResult(), id)
    const committed =
      outcome === 'commit' ? commit : assert.rejects(commit, /abort/)
    await flush()
    assert.equal(h.evidence.packet(id).stages['history-committed'], undefined)
    assert.equal(history.writesSettled, false)
    tx[outcome === 'commit' ? 'oncomplete' : 'onabort']()
    await committed
    await flush()
    const record = h.evidence.packet(id)
    assert.ok(
      record.stages[
        outcome === 'commit' ? 'history-committed' : 'history-failed'
      ] !== undefined
    )
    assert.equal(history.writesSettled, outcome === 'commit')
  })
}

test('contradictory response evidence is retained as a conflict, never overwritten', async () => {
  const h = harness()
  const { task, arg, id } = attempt(h)
  await task.download(arg)
  const record = h.evidence.packet(id)
  const journal = h.load('serviceWorker/AssetAttemptJournal.ts')
  assert.equal((await journal.persistAssetAttempt(record)).stored, true)
  assert.equal(
    (await journal.persistAssetAttempt({ ...record, status: 404 })).stored,
    false
  )
  const summary = await journal.assetAttemptSummary()
  assert.equal(summary.conflicts, 1)
  assert.equal(summary.successfulResponses, 1)
})

test('an invalid existing journal is preserved rather than replaced with empty evidence', async () => {
  const h = harness()
  const { task, arg, id } = attempt(h)
  await task.download(arg)
  h.stored.ppbdAssetAttemptEvidenceV1 = {
    schema: 99,
    records: [{ retained: 'unknown evidence' }],
  }
  const before = JSON.stringify(h.stored)
  const journal = h.load('serviceWorker/AssetAttemptJournal.ts')
  assert.equal(
    (await journal.persistAssetAttempt(h.evidence.packet(id))).stored,
    false
  )
  assert.equal((await journal.assetAttemptSummary()).unavailable, true)
  assert.equal(JSON.stringify(h.stored), before)
})

test('corrupt persisted fields and counters cannot be silently normalized during a later write', async () => {
  const h = harness()
  const { task, arg, id } = attempt(h)
  await task.download(arg)
  const journal = h.load('serviceWorker/AssetAttemptJournal.ts')
  const record = h.evidence.packet(id)
  await journal.persistAssetAttempt(record)
  const valid = structuredClone(h.stored.ppbdAssetAttemptEvidenceV1)
  for (const corrupt of [
    (v) => {
      v.records[0].status = -1
    },
    (v) => {
      v.records[0].loaded = '7'
    },
    (v) => {
      delete v.records[0].renewals
    },
    (v) => {
      v.records[0].rare = 1
    },
    (v) => {
      v.records[0].stages['fetch-response'] = 'invalid'
    },
    (v) => {
      v.records[0].stages['unrecognized-stage'] = 1
    },
    (v) => {
      v.records[0].unrecognizedField = 'preserve'
    },
    (v) => {
      v.evictions = -1
    },
    (v) => {
      v.queueDrops = '1'
    },
    (v) => {
      delete v.failures
    },
  ]) {
    const broken = structuredClone(valid)
    corrupt(broken)
    h.stored.ppbdAssetAttemptEvidenceV1 = broken
    const before = JSON.stringify(h.stored)
    assert.equal((await journal.persistAssetAttempt(record)).stored, false)
    assert.equal((await journal.assetAttemptSummary()).unavailable, true)
    assert.equal(JSON.stringify(h.stored), before)
  }
})

test('native final position waits for metadata, description and history in order', async () => {
  const h = harness(),
    ctl = controller(h)
  const meta = deferred(),
    description = deferred(),
    history = deferred()
  const reached = []
  h.metaCommit = async () => {
    reached.push('meta')
    await meta.promise
  }
  h.descriptionCommit = async () => {
    reached.push('description')
    await description.promise
  }
  h.historyCommit = async () => {
    reached.push('history')
    await history.promise
  }
  h.pageListener(pageResult('owned'))
  h.pageListener(pageResult('owned'))
  await flush()
  assert.deepEqual(reached, ['meta'])
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(ctl.activeCount, 1)
  meta.resolve()
  await flush()
  assert.deepEqual(reached, ['meta', 'description'])
  assert.equal(h.downloadStates.states[0], 0)
  description.resolve()
  await flush()
  assert.deepEqual(reached, ['meta', 'description', 'history'])
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(h.events.filter((e) => e.name === 'downloadSuccess').length, 0)
  history.resolve()
  await flush()
  assert.equal(h.downloadStates.states[0], 1)
  assert.equal(ctl.activeCount, 0)
  assert.equal(h.events.filter((e) => e.name === 'downloadSuccess').length, 1)
})

test('native final position also waits for durable custody outcome before success or bitmap cleanup', async () => {
  const h = harness(),
    ctl = controller(h),
    gate = deferred()
  const reasons = []
  ctl.taskList.work.outcome = {
    finish(reason) {
      reasons.push(reason)
      return gate.promise
    },
  }
  void ctl.completeSavedFile(pageResult('owned').data)
  void ctl.completeSavedFile(pageResult('owned').data)
  await flush()
  assert.deepEqual(reasons, ['complete'])
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(
    h.events.some((e) => e.name === 'downloadSuccess'),
    false
  )
  gate.resolve()
  await flush()
  assert.equal(h.downloadStates.states[0], 1)
  assert.equal(ctl.activeCount, 0)
  assert.equal(h.events.filter((e) => e.name === 'downloadSuccess').length, 1)
})

test('failed native custody outcome cannot be reported saved even after committed history', async () => {
  const h = harness(),
    ctl = controller(h)
  let history = 0,
    writes = 0
  h.historyCommit = async () => {
    history++
  }
  ctl.taskList.work.outcome = {
    async finish() {
      writes++
      throw new Error('custody commit failed')
    },
  }
  void ctl.completeSavedFile(pageResult('owned').data)
  await flush()
  assert.equal(history, 1)
  assert.equal(writes, 1)
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(ctl.pauseReason, 'native-completion-failed')
  assert.equal(
    h.events.some((e) => e.name === 'downloadSuccess'),
    false
  )
  void ctl.completeSavedFile(pageResult('owned').data)
  await flush()
  assert.equal(writes, 1)
})

for (const reason of ['duplicate', '404', 'cached404', 'size']) {
  test(
    'native skip commits its own durable outcome before bitmap advancement: ' +
      reason,
    async () => {
      const h = harness(),
        ctl = controller(h),
        gate = deferred(),
        reasons = []
      ctl.taskList.work.outcome = {
        finish(value) {
          reasons.push(value)
          return gate.promise
        },
      }
      const data = { id: 'work', diagnosticId: 'owned', reason }
      h.EVT.fire('skipDownload', data)
      h.EVT.fire('skipDownload', data)
      await flush()
      assert.equal(h.downloadStates.states[0], 0)
      assert.deepEqual(reasons, [reason])
      assert.equal(ctl.pause, false)
      assert.equal(
        h.events.some((e) => e.name === 'downloadPositionSettled'),
        false
      )
      gate.resolve()
      await flush()
      assert.equal(h.downloadStates.states[0], 1)
      assert.equal(
        h.events.filter((e) => e.name === 'downloadPositionSettled').length,
        1
      )
      assert.equal(
        h.events.some((e) => e.name === 'downloadSuccess'),
        false
      )
    }
  )
}

test('failed skip persistence retains its native position and prevents follow-on work', async () => {
  const h = harness(),
    ctl = controller(h)
  ctl.taskList.work.outcome = {
    async finish() {
      throw new Error('IDB unavailable')
    },
  }
  h.EVT.fire('skipDownload', {
    id: 'work',
    diagnosticId: 'owned',
    reason: '404',
  })
  await flush()
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(ctl.activeCount, 1)
  assert.equal(ctl.pauseReason, 'native-outcome-failed')
})

test('late outcome commit cannot advance or pause a replacement native slot', async () => {
  const h = harness(),
    ctl = controller(h),
    gate = deferred()
  ctl.taskList.work.outcome = {
    finish() {
      return gate.promise
    },
  }
  h.EVT.fire('skipDownload', {
    id: 'work',
    diagnosticId: 'owned',
    reason: 'duplicate',
  })
  const replacement = { ...ctl.taskList.work, completion: undefined }
  ctl.taskList.work = replacement
  gate.resolve()
  await flush()
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(ctl.taskList.work, replacement)
  assert.equal(ctl.pause, false)
})

test('stale skip cannot commit an outcome for the replacement attempt at the same position', async () => {
  const h = harness(),
    ctl = controller(h)
  let writes = 0
  ctl.taskList.work.diagnosticId = 'new-attempt'
  ctl.taskList.work.outcome = {
    async finish() {
      writes++
    },
  }
  h.EVT.fire('skipDownload', {
    id: 'work',
    diagnosticId: 'old-attempt',
    reason: 'duplicate',
  })
  await flush()
  assert.equal(writes, 0)
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(ctl.taskList.work.completion, undefined)
  assert.equal(ctl.pause, false)
})

test('browser-save retry does not begin its delay or new instance until uncertainty is durable', async () => {
  const h = harness(),
    ctl = controller(h),
    gate = deferred(),
    reasons = []
  ctl.taskList.work.outcome = {
    finish(reason) {
      reasons.push(reason)
      return gate.promise
    },
  }
  let starts = 0
  ctl.createDownload = () => {
    starts++
    return true
  }
  const pending = ctl.saveFileError(pageResult('owned').data)
  await flush()
  assert.deepEqual(reasons, ['browser-save-failed'])
  assert.equal(h.sleeps.length, 0)
  assert.equal(starts, 0)
  gate.resolve()
  await flush()
  assert.equal(h.sleeps.length, 1)
  h.sleeps[0].resolve()
  await pending
  assert.equal(starts, 1)
  assert.equal(h.downloadStates.states[0], -1)
})

test('native attempt persistence failure prevents even a history lookup before the first GET', async () => {
  const h = harness(),
    { task, arg } = attempt(h)
  let lookups = 0
  h.dependencies['./DownloadRecord'].downloadRecord.checkDeduplication =
    async () => {
      lookups++
      return true
    }
  arg.outcome = {
    async begin() {
      throw new Error('intent unavailable')
    },
  }
  await task.beforeDownload(arg)
  assert.equal(lookups, 0)
  assert.equal(h.sent.length, 0)
  assert.equal(
    h.events.find((e) => e.name === 'requestPauseDownload').data.reason,
    'native-outcome-failed'
  )
})

test('denied storage reservation requests a drain before history, GET or browser save', async () => {
  const h = harness(),
    { task, arg, id } = attempt(h)
  const { CapacityUnavailable } = h.load('download/CustodyCapacityProtocol.ts')
  let lookups = 0,
    gets = 0
  h.dependencies['./DownloadRecord'].downloadRecord.checkDeduplication =
    async () => {
      lookups++
      return false
    }
  h.fetch = async () => {
    gets++
    throw new Error('must not fetch')
  }
  arg.outcome = {
    async begin() {
      throw new CapacityUnavailable()
    },
  }
  await task.beforeDownload(arg)
  assert.equal(lookups, 0)
  assert.equal(gets, 0)
  assert.equal(h.sent.length, 0)
  const pause = h.events.find((e) => e.name === 'requestPauseDownload')
  assert.equal(pause.data.reason, 'storage-budget')
  assert.equal(pause.data.id, arg.id)
  assert.equal(pause.data.diagnosticId, id)
})

test('storage drain commits deferral, keeps funded work active and pauses with the exact partial bitmap', async () => {
  const h = harness(),
    ctl = controller(h),
    deferral = deferred(),
    outcomes = []
  ctl.checkCompleteWithError = h.nativeCheckCompleteWithError
  ctl.taskList.work.diagnosticId = 'denied'
  ctl.taskList.work.outcome = {
    finish(reason) {
      outcomes.push(reason)
      return deferral.promise
    },
  }
  h.store.result.push({ ...h.store.result[0], id: 'second', index: 1 })
  h.downloadStates.replace([0, 0])
  ctl.activeCount = 2
  ctl.taskList.second = {
    ...ctl.taskList.work,
    index: 1,
    diagnosticId: 'funded',
    versionDigest: h
      .load('download/AssetVersion.ts')
      .assetVersionKey(h.store.result[1]),
    outcome: {
      async finish(reason) {
        outcomes.push(reason)
      },
    },
  }
  h.EVT.fire('requestPauseDownload', {
    reason: 'storage-budget',
    id: 'work',
    diagnosticId: 'denied',
  })
  await flush()
  assert.equal(ctl.pause, false)
  assert.equal(ctl.activeCount, 2)
  assert.equal(ctl.createDownload(0), false)
  assert.deepEqual([...h.downloadStates.states], [0, 0])
  deferral.resolve()
  await flush()
  assert.equal(ctl.activeCount, 1)
  assert.equal(ctl.pause, false)
  assert.deepEqual([...h.downloadStates.states], [-1, 0])
  h.EVT.fire('skipDownload', {
    id: 'second',
    diagnosticId: 'funded',
    reason: 'duplicate',
  })
  await flush()
  assert.deepEqual(outcomes, ['storage-deferred', 'duplicate'])
  assert.deepEqual([...h.downloadStates.states], [-1, 1])
  assert.equal(ctl.activeCount, 0)
  assert.equal(Object.keys(ctl.taskList).length, 0)
  assert.equal(ctl.pause, true)
  assert.equal(ctl.pauseReason, 'storage-budget')
  assert.equal(h.events.filter((e) => e.name === 'downloadPause').length, 1)
  assert.equal(h.events.filter((e) => e.name === 'downloadComplete').length, 0)
  assert.equal(h.nativeDownloads.length, 0)
})

test('failed storage deferral holds the native slot, while a stale denial cannot pause its replacement', async () => {
  for (const stale of [false, true]) {
    const h = harness(),
      ctl = controller(h)
    ctl.checkCompleteWithError = h.nativeCheckCompleteWithError
    let writes = 0
    ctl.taskList.work.diagnosticId = 'current'
    ctl.taskList.work.outcome = {
      async finish() {
        writes++
        throw new Error('commit unavailable')
      },
    }
    h.EVT.fire('requestPauseDownload', {
      reason: 'storage-budget',
      id: 'work',
      diagnosticId: stale ? 'old' : 'current',
    })
    await flush()
    assert.equal(writes, stale ? 0 : 1)
    assert.equal(ctl.activeCount, 1)
    assert.equal(h.downloadStates.states[0], 0)
    assert.equal(ctl.pause, !stale)
    if (!stale) assert.equal(ctl.pauseReason, 'native-outcome-failed')
  }
})

for (const order of ['failure-first', 'drain-first'])
  test(
    'storage drain retains failed funded work as pending: ' + order,
    async () => {
      const h = harness(),
        ctl = controller(h),
        outcomes = []
      ctl.checkCompleteWithError = h.nativeCheckCompleteWithError
      ctl.taskList.work.diagnosticId = 'denied'
      ctl.taskList.work.outcome = {
        async finish(reason) {
          outcomes.push(reason)
        },
      }
      h.store.result.push({ ...h.store.result[0], id: 'second', index: 1 })
      h.downloadStates.replace([0, 0])
      ctl.activeCount = 2
      ctl.taskList.second = {
        ...ctl.taskList.work,
        index: 1,
        diagnosticId: 'funded',
        versionDigest: h
          .load('download/AssetVersion.ts')
          .assetVersionKey(h.store.result[1]),
        outcome: {
          async finish(reason) {
            outcomes.push(reason)
          },
        },
      }
      const fail = async () => {
        h.EVT.fire('downloadError', 'second')
        await flush()
      }
      if (order === 'failure-first') await fail()
      h.EVT.fire('requestPauseDownload', {
        reason: 'storage-budget',
        id: 'work',
        diagnosticId: 'denied',
      })
      await flush()
      if (order === 'drain-first') await fail()
      assert.equal(ctl.pauseReason, 'storage-budget')
      assert.equal(ctl.activeCount, 0)
      assert.deepEqual([...h.downloadStates.states], [-1, -1])
      assert.deepEqual(outcomes.sort(), ['download-failed', 'storage-deferred'])
      assert.equal(
        h.events.filter((e) => e.name === 'downloadComplete').length,
        0
      )
    }
  )

test('managed native task ignores legacy completion and error messages before history or progress', async () => {
  const h = harness(),
    ctl = controller(h)
  ctl.taskList.work.outcome = {}
  let histories = 0
  h.historyCommit = async () => {
    histories++
  }
  h.pageListener(pageResult('owned'))
  h.pageListener(pageResult('owned', 'download_err', 'USER_CANCELED'))
  h.pageListener(pageResult('owned', 'download_err', 'FILE_FAILED'))
  await flush()
  assert.equal(histories, 0)
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(ctl.taskList.work.completion, undefined)
  assert.equal(h.sleeps.length, 0)
})

for (const kind of ['original', 'auxiliary']) {
  test(
    'actual file producer waits for local handoff without sending legacy saves: ' +
      kind,
    async () => {
      const h = harness(),
        { task, id } = attempt(h),
        gate = deferred(),
        saves = []
      let completed = 0,
        returned = false
      task.outcome = {
        async save(blob, key, role) {
          saves.push({ blob, key, role })
          await gate.promise
          return { owner: { tab: 3 }, downloadId: 77 }
        },
      }
      task.custodySaved = async (data) => {
        completed++
        assert.equal(data.diagnosticId, id)
        assert.equal(data.browserDownloadId, 77)
      }
      const pending = task
        .sendDownload(
          new Blob(['abc']),
          'blob:prepared',
          'work.png',
          'work',
          25,
          kind === 'original',
          kind
        )
        .then(() => {
          returned = true
        })
      await flush()
      assert.equal(returned, false)
      assert.equal(completed, 0)
      assert.equal(saves[0].role, kind)
      assert.equal(h.sent.length, 0)
      gate.resolve()
      await pending
      assert.equal(completed, kind === 'original' ? 1 : 0)
      assert.ok(h.revoked.includes('blob:prepared'))
    }
  )
}

test('actual producer refuses anchor fallback and pauses on uncertain custody without native retry', async () => {
  for (const unsupported of [false, true]) {
    const h = harness(),
      { task } = attempt(h)
    let saves = 0,
      completed = 0
    h.settings.rememberTheLastSaveLocation = unsupported
    task.outcome = {
      async save() {
        saves++
        throw new Error('handoff unavailable')
      },
    }
    task.custodySaved = async () => {
      completed++
    }
    await task.sendDownload(
      new Blob(['abc']),
      'blob:prepared',
      'work.png',
      'work',
      25
    )
    assert.equal(saves, unsupported ? 0 : 1)
    assert.equal(completed, 0)
    assert.equal(h.sent.length, 0)
    assert.equal(
      h.events.filter(
        (e) =>
          e.name === 'requestPauseDownload' &&
          e.data.reason === 'local-custody-failed'
      ).length,
      1
    )
    assert.equal(
      h.events.some((e) => e.name === 'downloadError'),
      false
    )
    assert.equal(h.revoked.length, 0)
  }
})

test('late handoff cannot complete or pause a replacement file producer', async () => {
  for (const failure of [false, true]) {
    const h = harness(),
      { task } = attempt(h),
      gate = deferred()
    let owned = true,
      completed = 0
    task.isCurrent = () => owned
    task.outcome = { save: () => gate.promise }
    task.custodySaved = async () => {
      completed++
    }
    const pending = task.sendDownload(
      new Blob(['abc']),
      'blob:prepared',
      'work.png',
      'work',
      25
    )
    await flush()
    owned = false
    if (failure) gate.reject(new Error('old handoff failed'))
    else gate.resolve({ owner: { tab: 3 }, downloadId: 77 })
    await pending
    assert.equal(completed, 0)
    assert.equal(
      h.events.some((e) => e.name === 'requestPauseDownload'),
      false
    )
  }
})

test('a failed save notification cannot invalidate a durable native handoff', async () => {
  const h = harness(),
    { task } = attempt(h)
  let completed = 0
  h.eventFailure = 'sendBrowserDownload'
  task.outcome = { save: async () => ({ owner: { tab: 3 }, downloadId: 77 }) }
  task.custodySaved = async () => {
    completed++
  }
  await task.sendDownload(
    new Blob(['abc']),
    'blob:prepared',
    'work.png',
    'work',
    25
  )
  assert.equal(completed, 1)
  assert.equal(
    h.events.some((e) => e.name === 'requestPauseDownload'),
    false
  )
  assert.equal(h.sent.length, 0)
})

for (const stage of ['meta', 'description', 'history']) {
  test(
    'failed completion keeps position and pauses without repeat: ' + stage,
    async () => {
      const h = harness(),
        ctl = controller(h)
      let calls = 0
      h[stage + 'Commit'] = async () => {
        calls++
        throw new Error('failed persistence')
      }
      h.pageListener(pageResult('owned'))
      await flush()
      assert.equal(h.downloadStates.states[0], 0)
      assert.equal(ctl.activeCount, 1)
      assert.equal(ctl.taskList.work.completion, 'failed')
      assert.equal(ctl.pauseReason, 'native-completion-failed')
      assert.equal(
        h.events.some((e) => e.name === 'downloadSuccess'),
        false
      )
      h.pageListener(pageResult('owned'))
      await flush()
      assert.equal(calls, 1)
    }
  )
}

for (const drift of ['version', 'queue', 'task', 'bitmap', 'stop']) {
  test('completion cannot advance changed ownership: ' + drift, async () => {
    const h = harness(),
      ctl = controller(h),
      gate = deferred()
    let histories = 0
    h.metaCommit = () => gate.promise
    h.historyCommit = async () => {
      histories++
    }
    h.pageListener(pageResult('owned'))
    await flush()
    if (drift === 'version') h.store.result[0].original = 'different-version'
    if (drift === 'queue') h.queueIdentity = 'replacement-same-count'
    if (drift === 'task') ctl.taskList.work = { ...ctl.taskList.work }
    if (drift === 'bitmap') h.downloadStates.setState(0, -1)
    if (drift === 'stop') ctl.stop = true
    gate.resolve()
    await flush()
    assert.notEqual(h.downloadStates.states[0], 1)
    assert.equal(histories, 0)
    assert.equal(
      h.events.some((e) => e.name === 'downloadSuccess'),
      false
    )
  })
}

test('final native cleanup event cannot run before history settlement', async () => {
  const h = harness(),
    ctl = controller(h),
    history = deferred()
  let cleanup = false,
    resets = 0
  ctl.setDownloaded = h.nativeSetDownloaded.bind(ctl)
  ctl.reset = () => {
    resets++
  }
  h.listeners.set('downloadComplete', [
    () => {
      cleanup = true
    },
  ])
  h.historyCommit = () => history.promise
  h.pageListener(pageResult('owned'))
  await flush()
  assert.equal(h.downloadStates.states[0], 0)
  assert.equal(resets, 0)
  assert.equal(cleanup, false)
  history.resolve()
  await flush()
  assert.equal(h.downloadStates.states[0], 1)
  assert.equal(resets, 1)
  assert.equal(cleanup, false)
  for (const timer of h.timers.values()) if (timer.ms === 0) timer.fn()
  assert.equal(cleanup, true)
})

for (const conflict of ['skip', 'save-error']) {
  test(
    'contradictory terminal result cannot bypass pending settlement: ' +
      conflict,
    async () => {
      const h = harness(),
        ctl = controller(h),
        gate = deferred()
      ctl.taskList.work.diagnosticId = 'owned'
      h.metaCommit = () => gate.promise
      h.pageListener(pageResult('owned'))
      await flush()
      if (conflict === 'skip')
        h.EVT.fire('skipDownload', {
          id: 'work',
          diagnosticId: 'owned',
          reason: 'duplicate',
        })
      else h.pageListener(pageResult('owned', 'download_err', 'USER_CANCELED'))
      assert.equal(h.downloadStates.states[0], 0)
      assert.equal(ctl.taskList.work.completion, 'failed')
      gate.resolve()
      await flush()
      assert.equal(h.downloadStates.states[0], 0)
      assert.equal(
        h.events.some((e) => e.name === 'downloadSuccess'),
        false
      )
      assert.equal(ctl.activeCount, 1)
    }
  )
}

for (const drift of ['version', 'queue']) {
  test(
    'save result cannot claim identity changed before delivery: ' + drift,
    async () => {
      const h = harness(),
        ctl = controller(h)
      let sidecars = 0
      h.metaCommit = async () => {
        sidecars++
      }
      if (drift === 'version')
        h.store.result[0].original = 'replacement-version'
      else h.queueIdentity = 'same-count-replacement'
      h.pageListener(pageResult('owned'))
      await flush()
      assert.equal(sidecars, 0)
      assert.equal(h.downloadStates.states[0], 0)
      assert.equal(ctl.pauseReason, 'native-completion-failed')
    }
  )
}

test('late settlement failure cannot pause a replacement run', async () => {
  const h = harness(),
    ctl = controller(h)
  const old = deferred(),
    replacement = deferred()
  ctl.taskList.work.diagnosticId = 'old'
  h.metaCommit = () => old.promise
  h.pageListener(pageResult('old'))
  await flush()
  const task = { ...ctl.taskList.work, diagnosticId: 'new', run: 'new-run' }
  delete task.completion
  ctl.taskList.work = task
  h.metaCommit = async () => {}
  h.historyCommit = () => replacement.promise
  h.pageListener(pageResult('new'))
  await flush()
  old.reject(new Error('old submission failed'))
  await flush()
  assert.equal(ctl.pause, false)
  assert.equal(task.completion, 'pending')
  assert.equal(h.downloadStates.states[0], 0)
  replacement.resolve()
  await flush()
  assert.equal(ctl.pause, false)
  assert.equal(h.downloadStates.states[0], 1)
})

for (const [original, expected] of [
  [
    'https://i.pximg.net/img-original/img/2026/12/31/00/00/00/123_p0.jpg',
    '2026/12/31/00/00/00',
  ],
  [
    'https://i.pximg.net/imgaz/upload/20170808/670930758.jpg',
    'imgaz/upload/20170808',
  ],
  [
    'https://i.pximg.net/imgaz/upload/20170809/670930758.jpg',
    'imgaz/upload/20170809',
  ],
  ['https://example.invalid/unversioned.jpg', null],
]) {
  test(
    'mandatory history commit retains supported version: ' +
      (expected || 'reject unknown'),
    async () => {
      const h = harness(),
        saved = []
      h.dependencies['../utils/IndexedDB'] = {
        IndexedDB: class {
          async open() {
            this.db = {
              transaction(name, mode, options) {
                assert.equal(options.durability, 'strict')
                const tx = {
                  objectStore: () => ({ put: (record) => saved.push(record) }),
                }
                queueMicrotask(() => tx.oncomplete())
                return tx
              },
            }
          }
        },
      }
      h.dependencies['./DownloadRecordManager'] = {
        DownloadRecordManager: class {},
      }
      const history = h.load('download/DownloadRecord.ts').downloadRecord
      const result = { id: '123_p0', type: 0, original }
      if (expected === null) {
        await assert.rejects(
          history.commitResult(result),
          /Unsupported image history version/
        )
        assert.equal(saved.length, 0)
        assert.equal(history.writesSettled, false)
      } else {
        await history.commitResult(result)
        assert.equal(saved.length, 1)
        assert.equal(saved[0].d, expected)
        assert.equal(history.writesSettled, true)
      }
    }
  )
}
