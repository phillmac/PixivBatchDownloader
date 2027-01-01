const assert = require('node:assert/strict')
const { test } = require('node:test')
const vm = require('node:vm')
const { diagnosticsLoader } = require('./helpers/diagnostics-harness.cjs')

test('export log bounds rows and size and reports omissions after refresh', async () => {
  const events = {}
  let output
  const { exportLog: log } = diagnosticsLoader(
    vm.createContext({
      Blob,
      URL: {
        createObjectURL: (blob) => {
          output = blob
        },
      },
      window: {
        addEventListener: (k, f) => {
          events[k] = f
        },
      },
    }),
    {
      './EVT': {
        EVT: { list: { clearLog: 'clear', forceExportLogs: 'export' } },
      },
      './Language': { lang: { transl() {} } },
      './Toast': { toast: { success() {} } },
      './Tools': {
        Tools: { getPageTitle() {}, formatDateTimeInFilename() {} },
      },
      './utils/Utils': { Utils: { downloadFile() {}, replaceUnsafeStr() {} } },
      './setting/Settings': { settings: {} },
      './download/ExportCustody': {
        exportCustody: { track: (operation) => operation() },
      },
    }
  )('ExportLog.ts')
  const push = (html, key = '') => log.push({ html, key, level: 0 })
  for (let n = 0; n < 3000; n++) push('row' + n)
  assert.equal(log.record.length, 2000)
  assert.equal(log.evicted, 1000)
  for (let n = 0; n < 200; n++) push('progress' + n, 'bar')
  assert.equal(log.record.length, 2000)
  assert.equal(log.evicted, 1001)
  log.unsetKey('bar')
  assert.equal(
    log.units,
    log.record.reduce((sum, row) => sum + row.html.length, 0)
  )
  push('x'.repeat(1024 * 1024))
  assert.equal(log.record.length, 1)
  push('x'.repeat(1024 * 1024 + 1))
  push('last')
  assert.equal(log.units, 4)
  events.export()
  assert.match(await output.text(), /omitted: 3003/)
  events.clear()
  assert.equal(log.record.length + log.units + log.evicted, 0)
})

test('negative records require a precise account, page, host and file version', () => {
  const { assetKey, missingLifetime } = diagnosticsLoader(vm.createContext({}))(
    'download/MissingAssets.ts'
  )
  const url =
    'https://i.pximg.net/img-original/img/2026/01/01/01/01/01/123_p1.jpg'
  const item = { account: '456', id: '123_p1', url }
  assert.deepEqual(Array.from(assetKey(item)), [item.account, item.id, url])
  for (const change of [
    { account: '' },
    { account: '0' },
    { id: '123_p0' },
    { url: url + '?token=private' },
    { url: url.replace('i.pximg.net', 'example.com') },
    { url: url.replace('2026/', '') },
  ]) {
    assert.equal(assetKey({ ...item, ...change }), null)
  }
  assert.equal(missingLifetime, 30 * 86400 * 1000)
})

test('a batch must wait for download history commit and a failed transaction blocks restart', async () => {
  let tx, saved
  const db = {
    transaction: (name, mode, options) => {
      assert.equal(name, 'record1')
      assert.equal(mode, 'readwrite')
      assert.equal(options.durability, 'strict')
      tx = {
        objectStore: () => ({
          put: (r) => {
            saved = r
          },
        }),
      }
      return tx
    },
  }
  class DB {
    async open() {
      this.db = db
    }
  }
  const { downloadRecord: record } = diagnosticsLoader(
    vm.createContext({ window: { addEventListener() {} } }),
    {
      '../EVT': { EVT: { list: {} } },
      '../setting/Settings': {},
      '../utils/IndexedDB': { IndexedDB: DB },
      '../store/Store': {},
      '../FileName': {},
      '../utils/Utils': {},
      './DownloadRecordManager': { DownloadRecordManager: class {} },
    }
  )('download/DownloadRecord.ts')
  await record.dbReady
  const data = { id: '123_p1', n: 'example.jpg' }
  const first = record.addRecordFromRecord(data)
  await Promise.resolve()
  assert.equal(saved, data)
  assert.equal(record.writesSettled, false)
  tx.oncomplete()
  await first
  assert.equal(record.writesSettled, true)
  const second = record.addRecordFromRecord(data)
  await Promise.resolve()
  tx.error = new Error('abort')
  tx.onabort()
  await assert.rejects(second, /abort/)
  assert.equal(record.writesSettled, false)
})

test('diagnostic history measures each immutable event only once and keeps its byte limit', () => {
  let calls = 0
  class Counter extends TextEncoder {
    encode(str) {
      calls++
      return super.encode(str)
    }
  }
  const { trimDiagnosticEvents, diagnosticLimits } = diagnosticsLoader(
    vm.createContext({
      TextEncoder: Counter,
    })
  )('download/DiagnosticSerialization.ts')
  const events = []
  let dropped = 0
  for (let i = 0; i < 1200; i++) {
    events.push({ i, message: '文件'.repeat(32) })
    dropped += trimDiagnosticEvents(events)
  }
  assert.equal(calls, 1200)
  assert.ok(events.length <= diagnosticLimits.entries)
  assert.ok(
    Buffer.byteLength(JSON.stringify(events)) <= diagnosticLimits.collection
  )
  assert.equal(events.length + dropped, 1200)
  assert.equal(events[0].i, dropped)
  assert.equal(events.at(-1).i, 1199)
})

test('duplicate summary retains the count and only the most recent links', () => {
  const events = {}
  let message
  diagnosticsLoader(
    vm.createContext({
      document: { hidden: false },
      window: {
        addEventListener(name, handler) {
          events[name] = handler
        },
      },
    }),
    {
      '../EVT': {
        EVT: {
          list: {
            skipDownload: 'skip',
            downloadStop: 'stop',
            downloadComplete: 'done',
            crawlComplete: 'ready',
          },
        },
      },
      '../Language': { lang: { transl: (_, n) => 'total ' + n } },
      '../Tools': { Tools: { createWorkLink: (id) => '[' + id + ']' } },
      '../Log': {
        log: {
          log(s) {
            message = s
          },
        },
      },
      '../utils/Utils': { Utils: { debounce: (f) => f } },
      '../Colors': { Colors: {} },
    }
  )('download/ShowDuplicateLog.ts')
  const skip = (id) =>
    events.skip({ detail: { data: { id, reason: 'duplicate' } } })
  for (let i = 0; i < 500; i++) skip(i)
  assert.match(message, /total 500/)
  assert.equal(message.match(/\[\d+\]/g).length, 200)
  assert.doesNotMatch(message, /\[299\]/)
  assert.match(message, /\[300\]/)
  assert.match(message, /\[499\]/)
  events.stop()
  skip(7)
  assert.match(message, /total 1 /)
  assert.doesNotMatch(message, /\[499\]/)
})

test('signed-out metadata stays separate from authenticated and unknown contexts', () => {
  let textContent = '{"login":"no","user_id":""}'
  const document = {
    location: { hostname: 'www.pixiv.net' },
    head: { querySelector: () => ({ textContent }) },
  }
  const { assetScope, assetKey } = diagnosticsLoader(
    vm.createContext({ document })
  )('download/MissingAssets.ts')
  const item = {
    id: '123_p0',
    url: 'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/123_p0.png',
  }
  assert.equal(assetScope(''), 'signed-out')
  assert.equal(assetScope('416'), '416')
  assert.notEqual(
    assetKey({ ...item, account: assetScope('') })[0],
    assetKey({ ...item, account: assetScope('416') })[0]
  )
  for (const content of [
    '',
    '{"login":"no"}',
    '{"login":"yes","user_id":""}',
    '{"login":"no","user_id":"416"}',
    '{"login":"no","login":"yes","user_id":""}',
  ]) {
    textContent = content
    assert.equal(assetScope(''), '')
  }
  textContent = '{"login":"no","user_id":""}'
  document.location.hostname = 'example.org'
  assert.equal(assetScope(''), '')
})
