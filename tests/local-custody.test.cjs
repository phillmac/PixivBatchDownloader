const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const test = require('node:test')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb')
const { diagnosticsLoader } = require('./helpers/diagnostics-harness.cjs')

for (const abort of [false, true])
  test(`native chunk add waits for actual transaction completion: abort=${abort}`, async () => {
    const h = harness(),
      db = new (h.load('utils/IndexedDB.ts').IndexedDB)()
    await db.open('synthetic-native-chunks', 1, (database) =>
      database.createObjectStore('taskData', { keyPath: 'id' })
    )
    const transaction = db.db.transaction.bind(db.db)
    let settled = false,
      requested = false,
      completed = false
    db.db.transaction = (...args) => {
      const tx = transaction(...args)
      if (args[1] !== 'readwrite') return tx
      assert.equal(args[2].durability, 'strict')
      const objectStore = tx.objectStore.bind(tx)
      tx.addEventListener('complete', () => {
        completed = true
      })
      tx.objectStore = (name) => {
        const store = objectStore(name),
          add = store.add.bind(store)
        store.add = (row) => {
          const request = add(row)
          request.addEventListener('success', () => {
            requested = true
            assert.equal(settled, false)
            if (abort) tx.abort()
          })
          return request
        }
        return store
      }
      return tx
    }
    const writing = db
      .add('taskData', { id: 1, data: ['synthetic'] })
      .then(() => {
        settled = true
      })
    if (abort) await assert.rejects(writing)
    else await writing
    assert.equal(requested, true)
    assert.equal(completed, !abort)
    assert.equal(settled, !abort)
    const saved = await db.get('taskData', 1)
    assert.equal(!!saved, !abort)
    db.db.close()
  })

/** Actual checkpoint API, content producers and worker/IDB; only native storage/UI and host acknowledgements are synthetic. */
function lifecycleHarness(options = {}) {
  const h = exportHarness()
  h.taskId = 101
  h.bits = '000'
  h.store = {
    loggedUserID: '1',
    result: [0, 1, 2].map((page) => ({
      id: `100_p${page}`,
      idNum: 100,
      type: 0,
      original: `synthetic-${page}`,
      ext: 'png',
      uploadDate: 'synthetic-date',
    })),
  }
  h.settings = {
    imageSize: 'original',
    deduplication: true,
    DonotCrawlAlreadyDownloadedWorks: true,
    downloadUgoiraFirst: false,
    autoStartDownload: false,
    bmkAfterDL: false,
  }
  h.newDocument = (number) => {
    const sender = {
      tab: { id: 3 },
      frameId: 0,
      documentId: String(number).repeat(32),
    }
    h.sender = sender
    h.currentDocument = sender.documentId
    const f = {
      document: `${number}-456:0`,
      revision: 1,
      writes: [],
      reads: [],
      nativeSettled: true,
      historySettled: true,
      held: false,
      intervals: [],
      sender,
    }
    const url = 'https://www.pixiv.net/en/users/1',
      location = { href: url }
    const browser = {
      ...h.browser,
      runtime: {
        ...h.browser.runtime,
        sendMessage: async (request) => {
          const read =
            request.msg.endsWith('_read') ||
            request.msg === 'ppbd_custody_attempt_capacity'
          ;(read ? f.reads : f.writes).push(request.msg)
          await f.beforeSend?.(request)
          const row = await h.send(request, sender)
          if (request.msg === 'ppbd_custody_save') await h.ack(row)
          if (f.loseReply === request.msg)
            throw new Error('lost lifecycle acknowledgement')
          return row
        },
      },
    }
    const resume = {
      get writesSettled() {
        return f.nativeSettled
      },
      committedStates: async () => h.bits,
      holdCheckpoint: (id) => {
        assert.equal(id, h.taskId)
        assert.equal(f.nativeSettled, true)
        f.held = true
      },
      releaseCheckpoint: (id) => {
        assert.equal(id, h.taskId)
        f.held = false
      },
    }
    const deps = {
      'webextension-polyfill': browser,
      '../Config': { Config: {} },
      '../EVT': {
        EVT: {
          list: new Proxy({}, { get: (_, key) => key }),
          fire: () => {
            f.paused = true
          },
        },
      },
      '../store/Store': { store: h.store },
      '../setting/Settings': { settings: h.settings },
      './MissingAssets': { assetScope: (id) => id },
      './Resume': { resume },
      './DownloadRecord': {
        downloadRecord: {
          get writesSettled() {
            return f.historySettled
          },
        },
      },
      './AutomationCommandBindings': {
        getAutomationQueueIdentity: () => f.document,
        getAutomationCommandBindings: () => ({
          token: `${f.document}:${f.revision}`,
        }),
        consumeAutomationCommandToken: () => {
          f.revision++
        },
      },
      './AutomationCommands': {
        getAutomationCommands: async () => {
          const completed = [...h.bits].filter((x) => x === '1').length,
            pending = h.bits.length - completed
          const durable = options.nativeStorage
            ? await f.resume.getSavedTaskStatus()
            : {
                id: h.taskId,
                total: h.bits.length,
                completed,
                pending,
                inProgress: 0,
                url,
                URLWhenCrawlStart: url,
              }
          return {
            ready: true,
            downloadReady: true,
            url,
            token: `${f.document}:${f.revision}`,
            status: {
              phase: pending
                ? completed
                  ? 'PAUSED_RESUMABLE'
                  : 'READY'
                : 'IDLE',
              queueIdentity: f.document,
              durable,
              controller: {
                taskCount: 0,
                waitingCount: 0,
                remainingDownload: pending,
                resultLength: h.store.result.length,
                ...f.controller,
              },
            },
          }
        },
      },
    }
    f.downloadStates = {
      states: [],
      replace(value) {
        this.states = value
      },
      downloadedCount() {
        return this.states.filter((x) => x === 1).length
      },
      summary() {
        return {
          total: this.states.length,
          completed: this.downloadedCount(),
          pending: this.states.filter((x) => x === -1).length,
          inProgress: this.states.filter((x) => x === 0).length,
        }
      },
    }
    if (options.nativeStorage) {
      delete deps['./Resume']
      Object.assign(deps, {
        '../utils/Utils': { Utils: { isPixiv: () => true } },
        '../Log': { log: { log() {}, success() {}, warning() {} } },
        '../Language': { lang: { transl: (s) => s } },
        '../Toast': { toast: { show() {} } },
        '../store/States': {
          states: {
            busy: false,
            settingInitialized: false,
            async waitSettingInitialized() {},
          },
        },
        './DownloadStates': { downloadStates: f.downloadStates },
      })
    }
    f.listeners = new Map()
    const context = vm.createContext({
      console,
      location,
      TextEncoder,
      Uint8Array,
      Blob,
      crypto: require('node:crypto').webcrypto,
      performance,
      Date,
      indexedDB: h.factory,
      IDBKeyRange,
      localStorage: { getItem: () => String(Date.now()), setItem() {} },
      URL: {
        createObjectURL: () => 'blob:https://www.pixiv.net/synthetic',
        revokeObjectURL() {},
      },
      window: {
        location,
        setTimeout,
        clearTimeout,
        addEventListener(name, fn) {
          const list = f.listeners.get(name) || []
          list.push(fn)
          f.listeners.set(name, list)
        },
        removeEventListener() {},
        setInterval: (fn) => f.intervals.push(fn),
      },
    })
    f.load = diagnosticsLoader(context, deps)
    f.native = f.load('download/NativeOutcomes.ts').nativeOutcomes
    f.exports = f.load('download/ExportCustody.ts').exportCustody
    f.resume = options.nativeStorage
      ? f.load('download/Resume.ts').resume
      : resume
    f.initialize = async (seed = false) => {
      assert.ok(options.nativeStorage)
      await f.resume.ready
      const db = f.resume.IDB
      f.db = db
      h.store.resetDownloadCount = () => {}
      if (seed) {
        const bits = [...h.bits].map((b) => (b === '1' ? 1 : -1))
        await db.putMany([
          {
            storeName: 'taskMeta',
            data: {
              id: h.taskId,
              url,
              URLWhenCrawlStart: url,
              part: 1,
              date: new Date(0),
              stateSummary: {
                total: bits.length,
                completed: bits.filter((b) => b === 1).length,
                pending: bits.filter((b) => b === -1).length,
                inProgress: 0,
              },
            },
          },
          { storeName: 'taskStates', data: { id: h.taskId, states: bits } },
          {
            storeName: 'taskData',
            data: { id: Number(`${h.taskId}0`), data: h.store.result },
          },
        ])
      }
      await f.resume.restoreData()
    }
    f.api = f.load('download/BatchCheckpoint.ts')
    f.checkpoint = () =>
      f.api.custodyCheckpoint(h.bits.includes('0') ? 'restart' : 'retire')
    f.permit = async () => {
      const cp = await f.checkpoint()
      assert.ok(cp)
      const {
        taskId,
        digest,
        total,
        completed,
        queueIdentity,
        bits,
        token,
        url,
      } = cp
      return {
        taskId,
        digest,
        total,
        completed,
        queueIdentity,
        bits,
        token,
        url,
      }
    }
    f.run = async (operation, checkpoint) =>
      f.api.runNativeLifecycle({
        operation,
        checkpoint: checkpoint || (await f.permit()),
      })
    f.finish = async (position, save = false) => {
      const attempt = f.native.capture(
        position,
        h.store.result[position],
        () => true
      )
      await attempt.begin(`synthetic-${number}-${position}`)
      if (save) {
        const copy = await attempt.save(
          new Blob(['abc']),
          'synthetic/original.png',
          'original'
        )
        await h.release(copy)
        f.copy = copy.copy
      }
      await attempt.finish(save ? 'complete' : 'duplicate')
      h.bits = h.bits.slice(0, position) + '1' + h.bits.slice(position + 1)
      if (options.nativeStorage) {
        f.downloadStates.states[position] = 1
        f.resume.needPutStates = true
        f.intervals[0]()
        for (let i = 0; !f.resume.writesSettled && i < 100; i++)
          await new Promise(setImmediate)
        assert.equal(f.resume.writesSettled, true)
      }
      f.revision++
    }
    return f
  }
  return h
}

async function completedNativeFixture() {
  const h = lifecycleHarness({ nativeStorage: true }),
    f = h.newDocument(1)
  await f.initialize(true)
  await f.run({ command: 'arm' })
  await f.finish(0, true)
  await f.finish(1)
  await f.finish(2)
  const sealed = await f.run({
    command: 'seal',
    boundary: 'd'.repeat(32),
    purpose: 'retire',
  })
  return {
    h,
    f,
    sealed,
    permit: await f.permit(),
    operation: {
      command: 'retire',
      boundary: sealed.boundary.boundary,
      digest: sealed.boundary.digest,
    },
  }
}

test('actual native retirement preserves all recovery records and pending archive copies, then admits a fresh document queue', async () => {
  const { h, f, sealed, permit, operation } = await completedNativeFixture()
  const before = await f.db.getMany([
    { storeName: 'taskMeta', key: 101 },
    { storeName: 'taskStates', key: 101 },
    { storeName: 'taskData', key: 1010 },
  ])
  const retired = await f.run(operation, permit)
  assert.equal(retired.state, 'retired')
  assert.equal(retired.receipt.metadata, JSON.stringify(before[0]))
  assert.equal(await f.checkpoint(), null)
  assert.equal(await f.db.get('taskMeta', 101), null)
  assert.deepEqual(await f.db.get('taskStates', 101), before[1])
  assert.deepEqual(await f.db.get('taskData', 1010), before[2])
  assert.equal(f.resume.lifecycleTask, 101)
  assert.equal(f.native.ready(), false)
  assert.equal((await h.journal.read(f.copy)).state, 'released')
  await assert.rejects(f.run(operation, permit), /checkpoint mismatch/)
  const receipt = await f.api.custodyRetirement(101, sealed.boundary.boundary)
  assert.equal(JSON.stringify(receipt), JSON.stringify(retired.receipt))
  await assert.rejects(f.resume.saveData(), /lifecycle held/)
  f.db.db.close()
  const next = h.newDocument(2)
  await next.initialize()
  assert.equal(await next.resume.getSavedTaskStatus(), null)
  assert.deepEqual(
    await next.api.custodyRetirement(101, sealed.boundary.boundary),
    receipt
  )
  h.taskId = 202
  h.bits = '000'
  h.store.result = h.store.result.map((row) => ({
    ...row,
    id: row.id.replace('100', '200'),
    idNum: 200,
  }))
  await next.initialize(true)
  await next.run({ command: 'arm' })
  assert.equal(next.native.ready(), true)
  assert.equal(h.calls.length, 1)
  assert.deepEqual(
    await next.api.custodyRetirement(101, sealed.boundary.boundary),
    receipt
  )
  next.db.db.close()
})

test('retirement with a lost command reply recovers by reads after document replacement', async () => {
  const { h, f, permit, operation } = await completedNativeFixture()
  await assert.rejects(
    (async () => {
      await f.run(operation, permit)
      throw new Error('lost outer reply')
    })(),
    /lost outer reply/
  )
  const writes = h.writes,
    calls = h.calls.length
  f.db.db.close()
  const fresh = h.newDocument(2)
  await fresh.initialize()
  const receipt = await fresh.api.custodyRetirement(101, operation.boundary)
  assert.equal(receipt.checkpoint.bits, '111')
  assert.equal(receipt.boundaryDigest, operation.digest)
  assert.equal(await fresh.resume.getSavedTaskStatus(), null)
  assert.equal(h.writes, writes)
  assert.equal(h.calls.length, calls)
  assert.equal(fresh.native.ready(), false)
  fresh.db.db.close()
})

test('a completed native task adopts retirement without reopening producers after replacement', async () => {
  const { h, f, sealed, operation } = await completedNativeFixture()
  const data = JSON.stringify(await f.db.get('taskData', 1010))
  const calls = h.calls.length
  f.db.db.close()
  h.restart()
  const fresh = h.newDocument(2)
  await fresh.initialize()
  fresh.loseReply = 'ppbd_custody_boundary_adopt'
  const adopted = await fresh.run({
    command: 'adopt',
    boundary: operation.boundary,
    digest: operation.digest,
  })
  assert.equal(adopted.state, 'sealed')
  assert.equal(adopted.boundary.owner.document, sealed.boundary.owner.document)
  assert.equal(adopted.boundary.adopted.document, fresh.document)
  assert.equal(fresh.native.ready(), false)
  assert.equal(fresh.exports.snapshot().held, true)
  assert.equal(fresh.resume.lifecycleTask, h.taskId)
  assert.throws(
    () => fresh.native.capture(0, h.store.result[0], () => true),
    /queue drift/
  )
  const retired = await fresh.run(operation)
  assert.equal(retired.state, 'retired')
  assert.equal(await fresh.db.get('taskMeta', 101), null)
  assert.equal(JSON.stringify(await fresh.db.get('taskData', 1010)), data)
  assert.equal(h.calls.length, calls)
  assert.equal(
    fresh.writes.filter((x) => x === 'ppbd_custody_boundary_adopt').length,
    1
  )
  fresh.db.db.close()
})

test('retirement abort after request success rolls back metadata removal, receipt and generation together', async () => {
  const { f, permit, operation } = await completedNativeFixture()
  const transaction = f.db.db.transaction.bind(f.db.db)
  let requestSucceeded = false
  f.db.db.transaction = (...args) => {
    const tx = transaction(...args)
    if (args[1] !== 'readwrite') return tx
    assert.equal(args[2].durability, 'strict')
    const objectStore = tx.objectStore.bind(tx)
    tx.objectStore = (name) => {
      const store = objectStore(name),
        add = store.add.bind(store)
      store.add = (row) => {
        const request = add(row)
        if (row.id === 'retired-task:101')
          request.addEventListener('success', () => {
            requestSucceeded = true
            tx.abort()
          })
        return request
      }
      return store
    }
    return tx
  }
  await assert.rejects(f.run(operation, permit), /aborted/i)
  assert.equal(requestSucceeded, true)
  assert.ok(await f.db.get('taskMeta', 101))
  assert.equal(await f.api.custodyRetirement(101, operation.boundary), null)
  assert.equal((await f.db.get('resumeControl', 'shared')).generation, 0)
  assert.equal((await f.db.get('taskStates', 101)).states.join(','), '1,1,1')
  assert.equal((await f.db.get('taskData', 1010)).data.length, 3)
  assert.equal(f.native.ready(), false)
  f.db.db.close()
})

for (const corruption of [
  'bitmap',
  'version',
  'missing-chunk',
  'wrong-seal',
  'worker-owner',
  'history-write',
  'active-save',
  'settings-during-proof',
])
  test(`retirement rejects ${corruption} before removing any native data`, async () => {
    const { h, f, permit, operation } = await completedNativeFixture()
    if (corruption === 'bitmap')
      await f.db.putMany([
        { storeName: 'taskStates', data: { id: 101, states: [1, 0, 1] } },
      ])
    if (corruption === 'version') {
      const row = await f.db.get('taskData', 1010)
      row.data[1].original = 'different-version'
      await f.db.putMany([{ storeName: 'taskData', data: row }])
    }
    if (corruption === 'missing-chunk')
      await f.db.deleteMany([{ storeName: 'taskData', key: 1010 }])
    if (corruption === 'wrong-seal') operation.digest = 'f'.repeat(64)
    if (corruption === 'worker-owner') f.sender.documentId = 'f'.repeat(32)
    if (corruption === 'history-write') f.historySettled = false
    if (corruption === 'active-save') f.controller = { taskCount: 1 }
    if (corruption === 'settings-during-proof')
      f.beforeSend = async (request) => {
        if (request.msg === 'ppbd_custody_boundary_read')
          h.settings.imageSize = 'regular'
      }
    await assert.rejects(f.run(operation, permit))
    assert.ok(await f.db.get('taskMeta', 101))
    assert.equal(await f.api.custodyRetirement(101, operation.boundary), null)
    assert.equal((await f.db.get('resumeControl', 'shared')).generation, 0)
    f.db.db.close()
  })

test('native storage retirement covers 10000 positions across chunks and fences stale writers', async () => {
  const h = lifecycleHarness({ nativeStorage: true }),
    f = h.newDocument(1)
  await f.initialize()
  const url = 'https://www.pixiv.net/en/users/2',
    results = Array.from({ length: 10000 }, (_, position) => ({
      ...h.store.result[0],
      id: `200_p${position}`,
      idNum: 200,
    })),
    metadata = {
      id: 202,
      url,
      URLWhenCrawlStart: url,
      part: 2,
      date: new Date(0),
    },
    checkpoint = {
      taskId: 202,
      digest: 'f'.repeat(64),
      total: 10000,
      completed: 10000,
      queueIdentity: '1-456:0',
      bits: '1'.repeat(10000),
      url,
    }
  await f.db.putMany([
    { storeName: 'taskMeta', data: metadata },
    {
      storeName: 'taskStates',
      data: { id: 202, states: Array(10000).fill(1) },
    },
    { storeName: 'taskData', data: { id: 2020, data: results.slice(0, 6000) } },
    { storeName: 'taskData', data: { id: 2021, data: results.slice(6000) } },
  ])
  const transaction = f.load(
      'download/NativeTaskRetirement.ts'
    ).nativeTaskRetirement,
    boundary = 'a'.repeat(32)
  const receipt = await transaction(f.db.db, 202, boundary, {
    checkpoint,
    boundary,
    boundaryDigest: 'b'.repeat(64),
    preparation: h.preparation,
    metadata: JSON.stringify(metadata),
    results,
    current: () => true,
  })
  assert.equal(receipt.checkpoint.bits.length, 10000)
  assert.ok(Buffer.byteLength(JSON.stringify(receipt)) < 16384)
  assert.equal(
    (await transaction(f.db.db, 202, boundary)).digest,
    receipt.digest
  )
  assert.equal(
    await f.db.putManyIfFieldEquals(
      [{ storeName: 'taskMeta', data: metadata }],
      'resumeControl',
      'shared',
      'generation',
      0
    ),
    false
  )
  assert.equal(
    await f.db.putManyIfPresent(
      [{ storeName: 'taskStates', data: { id: 202, states: [] } }],
      'taskMeta',
      202
    ),
    false
  )
  const last = await f.db.get('taskData', 2021)
  assert.equal(last.data.length, 4000)
  last.data[0].original = 'changed-later-chunk'
  await f.db.putMany([{ storeName: 'taskData', data: last }])
  await assert.rejects(transaction(f.db.db, 202, boundary), /payload changed/)
  assert.equal((await f.db.get('taskStates', 202)).states.length, 10000)
  f.db.db.close()
})

test('read-only retirement reconciliation detects changed retained payload and never repairs it', async () => {
  const { f, permit, operation } = await completedNativeFixture()
  await f.run(operation, permit)
  const row = await f.db.get('taskData', 1010)
  row.data[1].original = 'same-count-different-version'
  await f.db.putMany([{ storeName: 'taskData', data: row }])
  await assert.rejects(
    f.api.custodyRetirement(101, operation.boundary),
    /payload changed/
  )
  assert.equal(
    (await f.db.get('taskData', 1010)).data[1].original,
    'same-count-different-version'
  )
  assert.ok(await f.db.get('resumeControl', 'retired-task:101'))
  assert.equal(await f.db.get('taskMeta', 101), null)
  f.db.db.close()
})

test('native lifecycle performs two exact adoptions with a released copy still awaiting archival', async () => {
  const h = lifecycleHarness(),
    first = h.newDocument(1)
  await first.run({ command: 'arm' })
  await first.finish(0, true)
  const sealed = await first.run({
    command: 'seal',
    boundary: 'a'.repeat(32),
    purpose: 'restart',
  })
  assert.equal(sealed.boundary.bits, '100')
  assert.equal(first.native.ready(), false)
  assert.equal(first.held, true)
  assert.equal((await h.journal.read(first.copy)).state, 'released')
  const second = h.newDocument(2)
  await second.run({
    command: 'adopt',
    boundary: sealed.boundary.boundary,
    digest: sealed.boundary.digest,
  })
  assert.equal(second.native.ready(), true)
  assert.equal(second.held, false)
  await second.finish(1)
  const next = await second.run({
    command: 'seal',
    boundary: 'b'.repeat(32),
    purpose: 'restart',
  })
  const third = h.newDocument(3)
  await third.run({
    command: 'adopt',
    boundary: next.boundary.boundary,
    digest: next.boundary.digest,
  })
  await third.finish(2)
  assert.equal(await third.api.batchCheckpoint(), null)
  const retired = await third.run({
    command: 'seal',
    boundary: 'c'.repeat(32),
    purpose: 'retire',
  })
  assert.equal(retired.boundary.bits, '111')
  assert.equal(retired.boundary.purpose, 'retire')
  assert.equal(h.calls.length, 1)
  assert.equal((await h.journal.read(first.copy)).state, 'released')
  assert.throws(
    () => first.native.capture(1, h.store.result[1], () => true),
    /drift/
  )
})

test('lost arm, seal and adoption replies recover through reads without replaying a write', async () => {
  const h = lifecycleHarness(),
    first = h.newDocument(1)
  first.loseReply = 'ppbd_custody_queue'
  assert.equal(
    (await first.run({ command: 'arm' })).acknowledgement,
    'unavailable'
  )
  await first.finish(0)
  first.loseReply = 'ppbd_custody_boundary_seal'
  const boundary = (
    await first.run({
      command: 'seal',
      boundary: 'a'.repeat(32),
      purpose: 'restart',
    })
  ).boundary
  const second = h.newDocument(2)
  second.loseReply = 'ppbd_custody_boundary_adopt'
  assert.equal(
    (
      await second.run({
        command: 'adopt',
        boundary: boundary.boundary,
        digest: boundary.digest,
      })
    ).acknowledgement,
    'unavailable'
  )
  assert.equal(first.writes.filter((x) => x === 'ppbd_custody_queue').length, 1)
  assert.equal(
    first.writes.filter((x) => x === 'ppbd_custody_boundary_seal').length,
    1
  )
  assert.equal(
    second.writes.filter((x) => x === 'ppbd_custody_boundary_adopt').length,
    1
  )
  assert.equal(second.native.ready(), true)
})

test('transient lifecycle reads are bounded; explicit recovery reads the committed intent after exhaustion', async () => {
  const h = lifecycleHarness(),
    f = h.newDocument(1)
  let reads = 0
  f.beforeSend = async (request) => {
    if (request.msg === 'ppbd_custody_queue_read' && ++reads <= 3)
      throw new Error('The message port closed before a response was received.')
  }
  const permit = await f.permit()
  await assert.rejects(f.run({ command: 'arm' }, permit), /port closed/)
  assert.equal(reads, 3)
  assert.equal(f.native.ready(), false)
  assert.equal(f.held, true)
  await assert.rejects(f.run({ command: 'arm' }, permit), /checkpoint mismatch/)
  await f.run({ command: 'reconcile' })
  assert.equal(f.native.ready(), true)
  assert.equal(f.writes.filter((x) => x === 'ppbd_custody_queue').length, 1)
})

test('checkpoint corruption, settings or membership drift, active saves and unsettled writes stop before lifecycle writes', async () => {
  for (const change of [
    'bitmap',
    'version',
    'settings',
    'active',
    'native',
    'history',
  ]) {
    const h = lifecycleHarness(),
      f = h.newDocument(1)
    await f.run({ command: 'arm' })
    await f.finish(0)
    const permit = await f.permit(),
      count = f.writes.length
    if (change === 'bitmap') h.bits = '010'
    if (change === 'version') h.store.result[1].original = 'changed'
    if (change === 'settings') h.settings.imageSize = 'regular'
    if (change === 'active') f.controller = { taskCount: 1 }
    if (change === 'native') f.nativeSettled = false
    if (change === 'history') f.historySettled = false
    await assert.rejects(
      f.run(
        { command: 'seal', boundary: 'a'.repeat(32), purpose: 'restart' },
        permit
      ),
      /checkpoint mismatch/
    )
    assert.equal(f.writes.length, count)
  }
})

test('wrong successor and unavailable diagnostics cannot unfreeze an uncertain lifecycle', async () => {
  const h = lifecycleHarness(),
    f = h.newDocument(1)
  f.beforeSend = async (request) => {
    if (request.msg === 'ppbd_custody_queue_read')
      throw new Error('unknown read failure')
  }
  await assert.rejects(f.run({ command: 'arm' }), /unknown read failure/)
  assert.equal(f.reads.length, 1)
  assert.equal(f.native.ready(), false)
  f.beforeSend = undefined
  const other = h.newDocument(2)
  await assert.rejects(other.run({ command: 'arm' }), /owner changed/)
  assert.equal(other.native.ready(), false)
  assert.equal(h.calls.length, 0)
  await f.run({ command: 'reconcile' })
  assert.equal(f.native.ready(), true)
})

test('a rejected lifecycle cannot leave native admission open behind a frozen checkpoint writer', async () => {
  const h = lifecycleHarness(),
    f = h.newDocument(1)
  await f.run({ command: 'arm' })
  assert.equal(f.native.ready(), true)
  const count = f.writes.length
  await assert.rejects(f.run({ command: 'arm' }), /ownership changed/)
  assert.equal(f.writes.length, count)
  assert.equal(f.held, true)
  assert.equal(f.native.ready(), false)
  assert.equal(f.exports.snapshot().held, true)
  assert.throws(
    () => f.native.capture(0, h.store.result[0], () => true),
    /drift/
  )
})

test('sealed exports are refused before invoking a producer or saving another copy', async () => {
  const h = lifecycleHarness(),
    f = h.newDocument(1)
  await f.run({ command: 'arm' })
  await f.finish(0)
  await f.run({ command: 'seal', boundary: 'a'.repeat(32), purpose: 'restart' })
  let invoked = false
  await assert.rejects(
    f.exports.track(async () => {
      invoked = true
    }),
    /budget exhausted or failed/
  )
  assert.equal(invoked, false)
  assert.equal(f.native.ready(), false)
  assert.equal(h.calls.length, 0)
})

test('concurrent commands consume one permit, and worker replacement preserves read-only recovery', async () => {
  const h = lifecycleHarness(),
    f = h.newDocument(1)
  let release, entered
  const waiting = new Promise((resolve) => {
    entered = resolve
  })
  f.beforeSend = async (request) => {
    if (request.msg === 'ppbd_custody_queue_read') {
      entered()
      await new Promise((resolve) => {
        release = resolve
      })
      throw new Error('synthetic unavailable read')
    }
  }
  const permit = await f.permit()
  const first = f.run({ command: 'arm' }, permit)
  await waiting
  await assert.rejects(f.run({ command: 'arm' }, permit), /busy/)
  release()
  await assert.rejects(first, /unavailable read/)
  h.restart()
  f.beforeSend = undefined
  await f.run({ command: 'reconcile' })
  assert.equal(f.native.ready(), true)
  assert.equal(f.writes.filter((msg) => msg === 'ppbd_custody_queue').length, 1)
  await assert.rejects(f.run({ command: 'arm' }, permit), /checkpoint mismatch/)
})

/** 实际 worker 入口、事务和协议；不使用真实浏览器、网络或生产文件。 */
function harness() {
  const h = {
    writes: 0,
    strict: [],
    calls: [],
    items: [],
    messages: [],
    listeners: [],
    factory: new IDBFactory(),
    preparation: 'a'.repeat(64),
  }
  const noop = () => {}
  const indexedDB = {
    open(...args) {
      if (h.unavailable) {
        const request = { error: null }
        queueMicrotask(() => request.onerror())
        return request
      }
      const request = h.factory.open(...args)
      request.addEventListener('success', () => {
        const db = request.result,
          transaction = db.transaction.bind(db)
        db.transaction = (...args) => {
          const tx = transaction(...args)
          if (args[1] === 'readwrite' && !h.seedingCapacity) {
            h.writes++
            h.strict.push(args[2]?.durability)
            tx.addEventListener('complete', () => h.onCommit?.())
            if (
              h.abortWrite === h.writes ||
              (h.abortFrom && h.writes >= h.abortFrom)
            )
              queueMicrotask(() => tx.abort())
          }
          return tx
        }
      })
      return request
    },
  }
  h.browser = {
    action: { onClicked: { addListener: noop } },
    runtime: {
      onInstalled: { addListener: noop },
      onConnect: { addListener: noop },
      onMessage: { addListener: (fn) => h.listeners.push(fn) },
    },
    tabs: {
      onRemoved: { addListener: noop },
      onUpdated: { addListener: noop },
      async sendMessage(tab, message, options) {
        if (h.deliveryError) throw new Error('lost delivery')
        if (options?.documentId && options.documentId !== h.currentDocument)
          throw new Error('owner unloaded')
        h.messages.push({ tab, message, options, document: h.currentDocument })
      },
    },
    downloads: {
      onChanged: {
        addListener: (fn) => {
          h.onChanged = fn
        },
      },
      async download(options) {
        h.calls.push(options)
        const row = await h.journal.read(options.filename.split('/')[1])
        assert.equal(row.state, 'creating')
        if (h.onDownload) return h.onDownload(options)
        const id = h.items.length + 1
        h.items.push({
          id,
          filename: '/downloads/' + options.filename,
          exists: true,
          state: 'in_progress',
          bytesReceived: 0,
          totalBytes: 3,
        })
        return id
      },
      async search(query) {
        h.search = query
        if (h.readError) throw new Error('browser read unavailable')
        return structuredClone(
          h.items
            .filter((item) =>
              query.id !== undefined
                ? item.id === query.id
                : query.state !== undefined
                  ? item.state === query.state
                  : new RegExp(query.filenameRegex).test(item.filename)
            )
            .slice(0, query.limit)
        )
      },
    },
    storage: {
      local: {
        async get() {
          if (h.storageError) throw new Error('private storage unavailable')
          return {
            ...(h.preparation === undefined
              ? {}
              : {
                  ppbdCustodyPreparationV1: {
                    schema: 1,
                    preparation: h.preparation,
                  },
                }),
            ...(h.recovery === undefined
              ? {}
              : { ppbdCustodyRecoveryV1: h.recovery }),
            ...(h.capacityGrant === undefined
              ? {}
              : { ppbdCustodyCapacityGrantV1: h.capacityGrant }),
          }
        },
        async set() {},
        async remove() {},
      },
    },
  }
  const dependencies = {
    'webextension-polyfill': h.browser,
    '../Config': { Config: {} },
    './SettingPersistence': { handleSettingPatch: () => undefined },
    './CrawlRateCoordinator': {},
    './ManageFollowing': {},
    './CheckDownloadCount': {},
    '../download/MissingAssets': {},
    './DownloadWorkerDiagnostics': { downloadWorkerDiagnostics: {} },
    './AssetAttemptJournal': {},
  }
  h.addDependency = (name, value) => {
    dependencies[name] = value
  }
  h.restart = () => {
    h.context = vm.createContext({
      indexedDB,
      IDBKeyRange,
      TextEncoder,
      Blob,
      Uint8Array,
      navigator: { userAgent: 'Chrome' },
      console,
      URL,
      setInterval: noop,
      window: { setTimeout, clearTimeout },
      crypto: require('node:crypto').webcrypto,
    })
    h.load = diagnosticsLoader(h.context, dependencies)
    h.protocol = h.load('download/CustodyProtocol.ts')
    h.journal = new (h.load('serviceWorker/CustodyJournal.ts').CustodyJournal)()
    h.listeners.length = 0
    h.load('serviceWorker/background.ts')
  }
  h.restart()
  h.sender = {
    tab: { id: 3 },
    frameId: 0,
    documentId: 'C7573765C5CB35E8E02491010AED7FFD',
  }
  h.currentDocument = h.sender.documentId
  h.identity = {
    queue: '1'.repeat(64),
    position: 7,
    work: '100',
    page: 2,
    version: '2'.repeat(64),
    kind: 'original',
    archive_key: 'pixiv/例/100_p0002.png',
    bytes: 3,
    sha256: createHash('sha256').update('abc').digest('hex'),
  }
  h.request = (copy = '3'.repeat(32), change = {}) => ({
    msg: 'ppbd_custody_save',
    intent: h.protocol.copyIntent(copy, { ...h.identity, ...change }),
    document: '123-456:7',
    diagnostic: 'task-1',
    blobURL: 'blob:https://www.pixiv.net/test',
    noReply: false,
  })
  h.bound = (row, msg, extra = {}) => ({
    msg: 'ppbd_custody_' + msg,
    copy: row.copy,
    intentDigest: row.intentDigest,
    document: row.owner.document,
    ...extra,
  })
  // Existing cases get an explicit synthetic ample grant, outside their fault
  // transaction numbering. Capacity tests disable this fixture and install via
  // the actual private worker API. No grant is renewed on worker replacement.
  h.ensureCapacity = async () => {
    if (h.noCapacityFixture || h.capacitySeeded) return
    if (!h.capacitySeeding)
      h.capacitySeeding = (async () => {
        h.seedingCapacity = true
        try {
          await h.journal.installCapacity({
            schema: 1,
            grant: 'e'.repeat(32),
            preparation: 'a'.repeat(64),
            previous: null,
            bytes: 2 ** 50,
            copies: 1000000,
          })
          h.capacitySeeded = true
        } finally {
          h.seedingCapacity = false
        }
      })().finally(() => {
        h.capacitySeeding = undefined
      })
    await h.capacitySeeding
  }
  h.send = async (request, sender = h.sender) => {
    if (['ppbd_custody_save', 'ppbd_custody_begin'].includes(request.msg))
      await h.ensureCapacity()
    return h.listeners.at(-1)(request, sender)
  }
  h.release = (row) =>
    h.send(
      h.bound(row, 'release', {
        handoffDigest: h.protocol.custodyDigest(
          h.load('serviceWorker/CustodyJournal.ts').handoffRecord(row)
        ),
      })
    )
  h.complete = () => {
    for (const item of h.items)
      Object.assign(item, { state: 'complete', bytesReceived: 3 })
  }
  return h
}

/** 实际导出管理器、worker 和严格 IDB；主机确认是离线替身。 */
function exportHarness() {
  const h = harness()
  h.document = '123-456:0'
  h.now = 0
  h.autoAck = true
  h.created = []
  h.revoked = []
  h.context.performance = { now: () => h.now }
  h.context.URL = {
    createObjectURL(blob) {
      h.created.push(blob)
      return 'blob:https://www.pixiv.net/export-' + h.created.length
    },
    revokeObjectURL: (url) => h.revoked.push(url),
  }
  h.addDependency('./AutomationCommandBindings', {
    getAutomationQueueIdentity: () => h.document,
  })
  h.events = new Map()
  h.context.window.addEventListener = (event, fn) => {
    if (!h.events.has(event)) h.events.set(event, [])
    h.events.get(event).push(fn)
  }
  const EVT = {
    list: new Proxy({}, { get: (_, key) => key }),
    fire: (event) => {
      h.paused = event === 'requestPauseDownload'
      for (const fn of h.events.get(event) || []) fn()
    },
  }
  h.addDependency('../EVT', { EVT })
  h.addDependency('./EVT', { EVT })
  h.fire = EVT.fire
  h.ack = async (row) => {
    const item = h.items.find((item) => item.id === row.downloadId)
    item.bytesReceived = item.totalBytes = row.intent.identity.bytes
    item.state = 'complete'
    await h.send(h.bound(row, 'reconcile'))
    return h.send(h.bound(row, 'acknowledge', { readyDigest: 'b'.repeat(64) }))
  }
  h.browser.runtime.sendMessage = async (request) => {
    if (request.msg === 'ppbd_custody_read') await h.beforeRead?.()
    const row = await h.send(request)
    if (request.msg === 'ppbd_custody_save') {
      h.saved = row
      if (h.autoAck) await h.ack(row)
      if (h.loseSaveReply) throw new Error('lost save reply')
    }
    return row
  }
  h.exports = h.load('download/ExportCustody.ts').exportCustody
  h.errors = []
  const track = h.exports.track.bind(h.exports)
  h.exports.track = (operation) => {
    const result = track(operation)
    void result.catch((error) => h.errors.push(String(error)))
    return result
  }
  h.utils = () => {
    h.addDependency('./SetTimeoutWorker', { setTimeoutWorker: setTimeout })
    h.context.document = {
      createElement: () => ({
        click: () => {
          h.clicks = (h.clicks || 0) + 1
        },
      }),
    }
    h.context.setTimeout = (fn, ms) => setTimeout(fn, ms === 200 ? 0 : ms)
    return h.load('utils/Utils.ts').Utils
  }
  return h
}

test('prequeue and bound-queue exports use honest identities, including empty auxiliaries', async () => {
  for (const queue of [undefined, 'c'.repeat(64)]) {
    const h = exportHarness()
    if (queue) {
      await h.exports.prepare()
      h.exports.bindQueue(queue, h.document)
    }
    await h.exports.save(new Blob([]), 'exports/empty.txt', () =>
      assert.fail('legacy save')
    )
    const id = h.saved.intent.identity
    assert.equal(id.scope, queue ? 'queue' : 'document')
    assert.equal(id.document, '123-456')
    assert.equal(id.preparation, h.preparation)
    assert.equal(id.queue, queue)
    for (const key of ['work', 'page', 'position', 'version'])
      assert.equal(key in id, false)
    assert.equal(h.saved.owner.id, 'document:123-456')
    assert.equal(h.saved.owner.noReply, true)
    assert.equal((await h.journal.read(h.saved.copy)).state, 'acknowledged')
    assert.equal(h.exports.snapshot().pendingWrites, 0)
    assert.equal(h.exports.snapshot().pendingBytes, 0)
    assert.equal(h.revoked.length, 1)
  }
})

test('document exports survive a queue revision while queue exports retain the exact revision', async () => {
  for (const scope of ['document', 'queue']) {
    const h = exportHarness()
    if (scope === 'queue') {
      await h.exports.prepare()
      h.exports.bindQueue('c'.repeat(64), h.document)
    }
    h.beforeRead = async () => {
      h.document = '123-456:1'
    }
    const saved = h.exports.save(new Blob(['safe']), 'settings.json', () =>
      assert.fail('legacy')
    )
    if (scope === 'document') {
      await saved
      assert.equal(h.exports.snapshot().failed, false)
      assert.equal((await h.journal.read(h.saved.copy)).state, 'acknowledged')
    } else {
      await assert.rejects(saved, /changed/)
      assert.equal(h.exports.snapshot().failed, true)
      assert.equal(h.revoked.length, 0)
    }
    assert.equal(h.saved.owner.document, '123-456:0')
    assert.equal(h.calls.length, 1)
  }
})

/** 真实控制器准备、开始和任务建立入口；仅替换 UI 和实际网络构造器。 */
function exportReadinessHarness() {
  const h = exportHarness()
  h.command = 'command-1'
  h.result = {
    id: '100_p2',
    idNum: 100,
    type: 0,
    original: 'synthetic',
    ext: 'png',
    uploadDate: 'synthetic',
  }
  const store = { result: [h.result] },
    states = { busy: false },
    timers = []
  const bindings = {
    getAutomationQueueIdentity: () => h.document,
    getAutomationCommandBindings: () => ({ token: h.command }),
  }
  h.addDependency('./AutomationCommandBindings', bindings)
  h.addDependency('../store/Store', { store })
  h.addDependency('../setting/Settings', {
    settings: { imageSize: 'original' },
  })
  h.native = h.load('download/NativeOutcomes.ts').nativeOutcomes
  h.requests = 0
  h.bitmapWrites = 0
  const deps = {
    './ExportCustody': { exportCustody: h.exports },
    './NativeOutcomes': { nativeOutcomes: h.native },
    './AutomationCommandBindings': bindings,
    './ManagedCrawlAutomation': { managedCrawlBlocksDownload: () => false },
    './AssetVersion': h.load('download/AssetVersion.ts'),
    '../store/Store': { store },
    '../store/States': { states },
    '../setting/Settings': { settings: { autoStartDownload: true } },
    '../EVT': {
      EVT: {
        fire(name) {
          if (name === 'downloadStart') states.busy = true
        },
      },
    },
    '../PageType': { pageType: { type: 0, list: { ArtworkSearch: 1 } } },
    '../MsgBox': { msgBox: { resetOnce() {} } },
    './DownloadStates': {
      downloadStates: {
        init() {
          h.bitmapWrites++
        },
        resume() {
          h.bitmapWrites++
        },
        getFirstDownloadItem: () => 0,
      },
    },
    '../download/Download': {
      Download: class {
        constructor() {
          h.requests++
        }
      },
    },
    '../Toast': { toast: { show() {}, error() {} } },
    '../Language': { lang: { transl: (s) => s } },
    '../Log': { log: { log() {}, warning() {} } },
    '../Config': { Config: {} },
  }
  const source = fs
    .readFileSync(
      path.join(__dirname, '../src/ts/download/DownloadControl.ts'),
      'utf8'
    )
    .replace('new DownloadControl()', 'exports.Controller = DownloadControl')
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports,
      require: (key) => deps[key] || {},
      console,
      window: { setTimeout: (fn) => timers.push(fn) },
    }
  )
  const ctl = (h.ctl = Object.create(exports.Controller.prototype))
  Object.assign(ctl, {
    automationPrepared: false,
    pause: false,
    stop: false,
    activeCount: 0,
    taskList: {},
  })
  for (const method of ['showResultBtns', 'showDownloadArea', 'setDownloaded'])
    ctl[method] = () => {}
  ctl.setDownloadThread = () => {
    ctl.thread = 1
  }
  ctl.reset = () => {
    ctl.pause = ctl.stop = false
  }
  h.flush = () => {
    while (timers.length) timers.shift()()
  }
  return h
}

test('native readiness resolves custody with automatic exports disabled before any bitmap write or GET', async () => {
  for (const mode of [
    'manual',
    'managed',
    'unavailable',
    'queue-replaced',
    'stopped',
  ]) {
    const h = exportReadinessHarness()
    if (mode === 'manual' || mode === 'queue-replaced' || mode === 'stopped')
      h.preparation = undefined
    const read = h.browser.storage.local.get
    let release
    h.browser.storage.local.get = () =>
      new Promise((resolve, reject) => {
        release = () =>
          mode === 'unavailable'
            ? reject(new Error('storage unavailable'))
            : resolve(read())
      })
    assert.equal(h.exports.snapshot().mode, 'unknown')
    assert.throws(() => h.native.capture(0, h.result, () => true), /not bound/)
    const ready = h.ctl.readyDownload()
    while (!release) await new Promise((resolve) => setImmediate(resolve))
    h.ctl.startDownload()
    h.flush()
    assert.equal(h.ctl.automationPrepared, false)
    assert.equal(h.bitmapWrites, 0)
    assert.equal(h.requests, 0)
    if (mode === 'queue-replaced') h.document = '123-456:1'
    if (mode === 'stopped') h.command = 'command-2'
    release()
    await ready
    h.flush()
    assert.equal(h.bitmapWrites, mode === 'manual' ? 1 : 0)
    assert.equal(h.requests, mode === 'manual' ? 1 : 0)
    if (mode === 'managed') {
      assert.throws(
        () => h.native.capture(0, h.result, () => true),
        /not bound/
      )
      assert.equal(h.ctl.createDownload(0), false)
      assert.equal(h.requests, 0)
    }
  }
})

test('actual noReply and anchor exports cannot bypass host custody or overwrite identical keys', async () => {
  const h = exportHarness(),
    Utils = h.utils()
  const SendDownload = h.load('download/SendDownload.ts').SendDownload
  for (const body of ['first', 'first', 'different'])
    await SendDownload.noReply(
      new Blob([body]),
      'exports/same.txt',
      'anchorDownload',
      'overwrite'
    )
  const blob = new Blob(['anchor'])
  await Utils.downloadFile(
    h.context.URL.createObjectURL(blob),
    'exports/same.txt',
    blob
  )
  assert.equal(h.calls.length, 4)
  assert.equal(new Set(h.calls.map((item) => item.filename)).size, 4)
  assert.ok(h.calls.every((item) => item.conflictAction === 'uniquify'))
  assert.equal(h.clicks || 0, 0)
  assert.deepEqual(
    (await h.journal.page()).map((row) => row.intent.identity.archive_key),
    Array(4).fill('exports/same.txt')
  )
})

test('unknown mode, changed preparation, unsupported Blob source and failed persistence never fall back', async () => {
  for (const failure of ['read', 'invalid', 'change', 'source', 'journal']) {
    const h = exportHarness()
    if (failure === 'read')
      h.browser.storage.local.get = async () => {
        throw new Error('unknown storage failure')
      }
    if (failure === 'invalid') h.preparation = 'bad'
    if (failure === 'change') {
      await h.exports.prepare()
      h.preparation = 'c'.repeat(64)
    }
    if (failure === 'journal') h.unavailable = true
    await assert.rejects(
      h.exports.save(
        failure === 'source' ? undefined : new Blob(['safe']),
        'export.txt',
        () => assert.fail('legacy fallback')
      )
    )
    assert.equal(h.calls.length, 0)
    assert.equal(h.exports.snapshot().failed, true)
    assert.equal(h.paused, true)
    assert.equal(h.exports.snapshot().pendingBytes, 0)
  }
})

test('transient preparation reads recover within budget; an exhausted read cannot authorize a save', async () => {
  for (const failures of [2, 3]) {
    const h = exportHarness(),
      read = h.browser.storage.local.get
    let reads = 0,
      fences = 0
    h.browser.storage.local.get = async (keys) => {
      if (Array.isArray(keys)) {
        fences++
        return read(keys)
      }
      if (++reads <= failures)
        throw new Error(
          'The message port closed before a response was received.'
        )
      return read()
    }
    const saved = h.exports.save(new Blob(['x']), 'export.txt', () =>
      assert.fail('legacy fallback')
    )
    if (failures === 2) await saved
    else await assert.rejects(saved, /read unavailable/)
    assert.equal(h.calls.length, failures === 2 ? 1 : 0)
    assert.equal(reads, failures === 2 ? 4 : 3) // successful worker save independently rereads preparation
    assert.equal(fences, failures === 2 ? 3 : 0) // save, reconcile and acknowledge independently check the recovery fence
  }
})

test('known manual profile preserves the ordinary anchor workflow and never creates custody copies', async () => {
  const h = exportHarness(),
    Utils = h.utils()
  h.preparation = undefined
  await Utils.downloadFile('blob:manual', 'manual.txt')
  assert.equal(h.clicks, 1)
  assert.equal(h.calls.length, 0)
  assert.equal(h.exports.snapshot().mode, 'manual')
  h.preparation = 'a'.repeat(64)
  await assert.rejects(
    Utils.downloadFile('blob:late', 'late.txt', new Blob(['late'])),
    /preparation changed/
  )
  assert.equal(h.clicks, 1)
})

test('generation and handoff remain pending until exact host acknowledgement; native arm cannot overtake them', async () => {
  const h = exportHarness()
  let unblock
  h.beforeRead = () =>
    new Promise((resolve) => {
      unblock = resolve
    })
  h.autoAck = false
  const saved = h.exports.track(() =>
    h.exports.save(new Blob(['x']), 'log.html', () => assert.fail('legacy'))
  )
  while (!unblock) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.exports.snapshot().pendingWrites, 2)
  assert.equal(h.exports.snapshot().pendingBytes, 1)
  assert.equal(h.revoked.length, 0)
  await h.ack(h.saved)
  unblock()
  await saved
  assert.equal(h.exports.snapshot().pendingWrites, 0)
  await h.exports.prepare()
})

test('lost export save reply preserves the committed intent and payload URL without another save', async () => {
  const h = exportHarness()
  h.loseSaveReply = true
  await assert.rejects(
    h.exports.save(new Blob(['retain']), 'export.txt', () =>
      assert.fail('legacy')
    ),
    /lost save reply/
  )
  assert.equal(h.calls.length, 1)
  assert.equal(h.revoked.length, 0)
  assert.equal((await h.journal.read(h.saved.copy)).state, 'acknowledged')
  assert.equal(h.exports.snapshot().failed, true)
})

test('document replacement and pending or oversized export budgets stop before unsafe saves', async () => {
  const h = exportHarness()
  const read = h.browser.storage.local.get
  h.browser.storage.local.get = async () => {
    h.document = '999:0'
    return read()
  }
  await assert.rejects(
    h.exports.save(new Blob(['x']), 'export.txt', () => assert.fail('legacy')),
    /document changed/
  )
  assert.equal(h.calls.length, 0)
  const large = exportHarness()
  await assert.rejects(
    large.exports.save({ size: 512 * 1024 ** 2 + 1 }, 'export.txt', () =>
      assert.fail('legacy')
    ),
    /byte budget/
  )
  assert.equal(large.calls.length, 0)
  const busy = exportHarness()
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const operations = Array.from({ length: 33 }, () =>
    busy.exports.track(() => gate)
  )
  release()
  await Promise.allSettled(operations)
  assert.equal(busy.exports.snapshot().failed, true)
  assert.equal(busy.exports.snapshot().pendingWrites, 0)
})

test('actual result, CSV and final log producers retain full Blobs and wait for protected handoff', async () => {
  const h = exportHarness(),
    Utils = h.utils()
  h.context.window.location = { href: 'https://example.invalid' }
  const result = {
    id: '100_p0',
    idNum: 100,
    index: 0,
    tags: [],
    description: 'synthetic',
    type: 0,
  }
  const store = { result: [result], crawlCompleteTime: new Date(0) }
  const Tools = {
    getPageTitle: () => 'synthetic',
    formatDateTimeInFilename: () => 'date',
    replaceATag: (v) => v,
    getXRestrictText: () => '',
    getAITypeTextEnglish: () => '',
  }
  const lang = { transl: (key) => key },
    toasts = []
  for (const prefix of ['../', './']) {
    h.addDependency(prefix + 'Tools', { Tools })
    h.addDependency(prefix + 'Language', { lang })
    h.addDependency(prefix + 'Toast', {
      toast: { success: (v) => toasts.push(v) },
    })
    h.addDependency(prefix + 'utils/Utils', { Utils })
  }
  h.addDependency('../store/Store', { store })
  h.addDependency('../FileName', {
    fileName: { createFileName: () => 'synthetic.png' },
  })
  h.addDependency('../Config', { Config: { worksTypeName: ['Illustration'] } })
  h.addDependency('../Log', { log: { success() {} } })
  h.addDependency('./setting/Settings', {
    settings: {
      exportLog: true,
      exportLogTiming: 'downloadComplete',
      exportLogNormal: true,
      exportLogExclude: [],
    },
  })
  h.load('download/ExportResult.ts')
  h.load('download/ExportResult2CSV.ts')
  const log = h.load('ExportLog.ts').exportLog
  log.push({ html: 'synthetic log', level: 1, key: '' })
  for (const event of ['exportResult', 'exportCSV', 'downloadComplete'])
    h.fire(event)
  assert.ok(h.exports.snapshot().pendingWrites >= 3)
  while (h.exports.snapshot().pendingWrites)
    await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.exports.snapshot().failed, false, h.errors.join('; '))
  assert.equal(h.calls.length, 3)
  assert.equal(toasts.length, 3)
  const ids = (await h.journal.page()).map((row) => row.intent.identity)
  assert.ok(
    ids.every((id) => id.scope === 'document' && id.kind === 'auxiliary')
  )
  assert.deepEqual(ids.map((id) => id.archive_key.split('.').at(-1)).sort(), [
    'csv',
    'html',
    'json',
  ])
})

test('actual timed settings export before queue creation waits for custody before recording its timestamp', async () => {
  for (const fails of [false, true]) {
    const h = exportHarness(),
      Utils = h.utils()
    const fs = require('node:fs'),
      path = require('node:path'),
      ts = require('typescript')
    const source = ts.createSourceFile(
      'Settings.ts',
      fs.readFileSync(
        path.join(__dirname, '../src/ts/setting/Settings.ts'),
        'utf8'
      ),
      ts.ScriptTarget.Latest,
      true
    )
    const owner = source.statements.find((s) => ts.isClassDeclaration(s))
    const method = owner.members.find(
      (m) => m.name?.getText(source) === 'exportSettings'
    )
    assert.ok(method)
    const SendDownload = h.load('download/SendDownload.ts').SendDownload
    const toasts = [],
      settings = {
        autoExportSettings: true,
        autoExportSettingsStrategy: 'timed',
        autoExportSettingsInterval: 1,
      }
    const ctx = vm.createContext({
      Utils,
      SendDownload,
      exportCustody: h.exports,
      Config: { appName: 'synthetic' },
      Tools: { formatDateTimeInFilename: () => 'date' },
      toast: { success: (v) => toasts.push(v) },
      lang: { transl: (v) => v },
    })
    const js = ts.transpileModule(
      `class Settings { ${method.getText(source)} }; new Settings()`,
      {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
      }
    ).outputText
    const actual = vm.runInContext(js, ctx)
    actual.settings = settings
    h.addDependency('./Settings', {
      settings,
      exportSettings: () => actual.exportSettings(),
    })
    h.addDependency('../store/States', { states: { settingInitialized: true } })
    const scheduled = [],
      stored = []
    const math = Object.create(Math)
    math.random = () => 0.25
    h.context.Math = math
    h.context.console = { ...console, error() {} }
    const oldTimeout = h.context.window.setTimeout
    h.context.window.setTimeout = (fn, ms) => {
      if ([2000, 300000].includes(ms)) {
        scheduled.push({ fn, ms })
        return 999
      }
      return oldTimeout(fn, ms)
    }
    h.browser.storage.local.set = async (data) => stored.push(data)
    h.autoAck = false
    let read
    h.beforeRead = () =>
      new Promise((resolve) => {
        read = resolve
      })
    h.load('setting/AutoExportSettings.ts')
    assert.equal(scheduled[0].ms, 2000)
    scheduled.shift().fn()
    while (!read) await new Promise((resolve) => setImmediate(resolve))
    assert.equal(h.saved.intent.identity.scope, 'document')
    assert.equal(stored.length, 0)
    assert.equal(toasts.length, 0)
    await h.ack(h.saved)
    if (fails) h.document = '999:0'
    read()
    for (let step = 0; step < 200 && !scheduled.length; step++)
      await new Promise((resolve) => setImmediate(resolve))
    assert.equal(scheduled[0]?.ms, 300000)
    assert.equal(stored.length, fails ? 0 : 1)
    assert.equal(toasts.length, fails ? 0 : 1)
    if (!fails)
      assert.equal(typeof stored[0].lastAutoExportSettingsTime, 'number')
    assert.equal(h.calls.length, 1)
    assert.equal(h.exports.snapshot().failed, fails)
  }
})

test('unavailable journal never authorizes a save; a later bounded attempt can reopen it', async () => {
  const h = harness(),
    request = h.request()
  h.unavailable = true
  await assert.rejects(h.send(request), /database unavailable/)
  assert.equal(h.calls.length, 0)
  h.unavailable = false
  assert.equal((await h.send(request)).state, 'saving')
  assert.equal(h.calls.length, 1)
})

test('browser document tokens and UUIDs remain exact across journal restore and handoff', async () => {
  for (const documentId of [
    'C7573765C5CB35E8E02491010AED7FFD',
    '12345678-1234-1234-1234-123456789abc',
  ]) {
    const h = harness()
    h.sender.documentId = documentId
    h.currentDocument = documentId
    const row = await h.send(h.request())
    h.restart()
    assert.equal(
      (await h.journal.read(row.copy)).owner.browserDocument,
      documentId
    )
    h.complete()
    await h.send(h.bound(row, 'reconcile'))
    await h.send(h.bound(row, 'acknowledge', { readyDigest: 'a'.repeat(64) }))
    assert.equal(h.messages[0].options.documentId, documentId)
    const differentCase =
      documentId === documentId.toLowerCase()
        ? documentId.toUpperCase()
        : documentId.toLowerCase()
    await assert.rejects(
      h.send(h.bound(row, 'read'), { ...h.sender, documentId: differentCase }),
      /copy owner changed/
    )
  }
})

test('absent or malformed browser document tokens fail before reserving or saving', async () => {
  for (const documentId of [
    undefined,
    '',
    'a'.repeat(31),
    'g'.repeat(32),
    '-'.repeat(36),
    '123456781234-1234-1234-123456789abc',
    'a'.repeat(200),
  ]) {
    const h = harness()
    await assert.rejects(
      h.send(h.request(), { ...h.sender, documentId }),
      /missing browser document identity/
    )
    assert.equal(h.calls.length, 0)
    assert.equal((await h.journal.page()).length, 0)
  }
})

test('actual worker commits intent before one save; completion awaits durable host acknowledgement', async () => {
  const h = harness(),
    request = h.request()
  const saved = await h.send(request)
  assert.equal(saved.state, 'saving')
  assert.deepEqual(structuredClone(h.calls[0]), {
    url: request.blobURL,
    filename: `ppbd-custody-v1/${saved.copy}/payload.png`,
    conflictAction: 'uniquify',
    saveAs: false,
  })
  h.complete()
  await h.onChanged({ id: saved.downloadId, state: { current: 'complete' } })
  assert.equal(h.messages.length, 0)
  const complete = await h.send(h.bound(saved, 'reconcile'))
  assert.equal(complete.state, 'complete')
  assert.equal(h.messages.length, 0)
  const ack = await h.send(
    h.bound(saved, 'acknowledge', { readyDigest: 'a'.repeat(64) })
  )
  assert.equal(ack.state, 'acknowledged')
  assert.equal(h.messages[0].message.msg, 'ppbd_custody_handoff')
  assert.equal(h.messages[0].message.copy, saved.copy)
  assert.deepEqual(structuredClone(h.messages[0].options), {
    frameId: 0,
    documentId: h.sender.documentId,
  })
  assert.ok(h.strict.every((value) => value === 'strict'))
})

test('worker replacement and repeated message preserve copy, including lost result delivery', async () => {
  const h = harness(),
    request = h.request(),
    saved = await h.send(request)
  h.restart()
  assert.equal((await h.send(request)).downloadId, saved.downloadId)
  h.complete()
  await h.send(h.bound(saved, 'reconcile'))
  h.deliveryError = true
  const ack = h.bound(saved, 'acknowledge', { readyDigest: 'a'.repeat(64) })
  await assert.rejects(h.send(ack), /lost delivery/)
  h.restart()
  assert.equal((await h.send(h.bound(saved, 'read'))).state, 'acknowledged')
  h.deliveryError = false
  await h.send(ack)
  assert.equal(h.messages.length, 1)
  assert.equal(h.calls.length, 1)
  await assert.rejects(
    h.send({ ...ack, readyDigest: 'b'.repeat(64) }),
    /handoff changed/
  )
})

test('concurrent repeat during browser creation reads the retained intent without another command', async () => {
  const h = harness(),
    request = h.request()
  let entered, finish
  const creating = new Promise((resolve) => {
    entered = resolve
  })
  const result = new Promise((resolve) => {
    finish = resolve
  })
  h.onDownload = () => {
    entered()
    return result
  }
  const first = h.send(request)
  await creating
  const second = await h.send(request)
  assert.equal(second.state, 'creating')
  const observed = await h.send(h.bound(second, 'reconcile'))
  assert.equal(observed.state, 'creating')
  assert.equal(h.search, undefined)
  finish(77)
  assert.equal((await first).downloadId, 77)
  assert.equal(h.calls.length, 1)
})

test('a delayed reconciliation cannot erase a committed handoff acknowledgement', async () => {
  const h = harness(),
    row = await h.send(h.request())
  h.complete()
  await h.send(h.bound(row, 'reconcile'))
  let entered, finish
  const enteredRead = new Promise((resolve) => {
    entered = resolve
  })
  const result = new Promise((resolve) => {
    finish = resolve
  })
  h.browser.downloads.search = () => {
    entered()
    return result
  }
  const read = h.send(h.bound(row, 'reconcile'))
  await enteredRead
  await h.send(h.bound(row, 'acknowledge', { readyDigest: 'a'.repeat(64) }))
  finish([])
  assert.equal((await read).state, 'acknowledged')
  assert.equal((await h.journal.read(row.copy)).state, 'acknowledged')
})

for (const reason of ['wrong-file', 'ambiguous'])
  test(`a delayed successful reconciliation cannot erase a committed ${reason} hold`, async () => {
    const h = harness(),
      request = h.request()
    h.abortFrom = 3
    await assert.rejects(h.send(request), /abort/i)
    h.abortFrom = undefined
    const row = await h.journal.read(request.intent.copy)
    h.complete()
    const valid = structuredClone(h.items),
      search = h.browser.downloads.search
    let entered, finish
    const enteredRead = new Promise((resolve) => {
      entered = resolve
    })
    const delayed = new Promise((resolve) => {
      finish = resolve
    })
    h.browser.downloads.search = () => {
      entered()
      return delayed
    }
    const read = h.send(h.bound(row, 'reconcile'))
    await enteredRead
    h.browser.downloads.search = search
    if (reason === 'wrong-file') h.items[0].filename += '.other'
    else h.items.push({ ...h.items[0], id: 2 })
    assert.equal((await h.send(h.bound(row, 'reconcile'))).reason, reason)
    finish(valid)
    assert.equal((await read).reason, reason)
    const retained = await h.journal.read(row.copy)
    assert.equal(retained.state, 'unresolved')
    assert.equal(retained.reason, reason)
    await assert.rejects(
      h.send(h.bound(row, 'acknowledge', { readyDigest: 'a'.repeat(64) })),
      /incomplete/
    )
    assert.equal(h.messages.length, 0)
    assert.equal(h.calls.length, 1)
  })

test('navigation during acknowledgement commit cannot deliver an old handoff to the replacement document', async () => {
  const h = harness(),
    row = await h.send(h.request())
  h.complete()
  await h.send(h.bound(row, 'reconcile'))
  h.onCommit = () => {
    h.currentDocument = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    h.onCommit = undefined
  }
  await assert.rejects(
    h.send(h.bound(row, 'acknowledge', { readyDigest: 'a'.repeat(64) })),
    /owner unloaded/
  )
  const retained = await h.journal.read(row.copy)
  assert.equal(retained.state, 'acknowledged')
  assert.equal(retained.owner.browserDocument, h.sender.documentId)
  assert.equal(retained.readyDigest, 'a'.repeat(64))
  assert.equal(h.messages.length, 0)
  assert.equal(h.calls.length, 1)
})

test('two identical or different saves, including auxiliary copy, use isolated paths', async () => {
  const h = harness()
  await h.send(h.request())
  await h.send(h.request('4'.repeat(32)))
  await h.send({
    ...h.request('5'.repeat(32), { sha256: 'b'.repeat(64), kind: 'auxiliary' }),
    noReply: true,
  })
  assert.equal(new Set(h.calls.map((call) => call.filename)).size, 3)
  assert.ok(h.calls.every((call) => call.conflictAction === 'uniquify'))
  assert.equal((await h.journal.page()).length, 3)
})

test('same-copy position, version, body, document or owner substitution never creates a new save', async () => {
  const h = harness(),
    request = h.request()
  const row = await h.send(request)
  for (const change of [
    { position: 8 },
    { version: 'b'.repeat(64) },
    { page: 3 },
    { sha256: 'c'.repeat(64) },
  ])
    await assert.rejects(
      h.send(h.request(row.copy, change)),
      /copy id collision/
    )
  await assert.rejects(
    h.send({ ...request, document: '123-456:8' }),
    /copy id collision/
  )
  await assert.rejects(
    h.send(request, {
      ...h.sender,
      documentId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    }),
    /copy id collision/
  )
  for (const sender of [
    { ...h.sender, frameId: 1 },
    { tab: { id: 3 }, frameId: 0 },
  ])
    await assert.rejects(h.send(request, sender), /browser document/)
  await assert.rejects(
    h.send(h.bound(row, 'read', { intentDigest: 'f'.repeat(64) })),
    /copy owner/
  )
  assert.equal(h.calls.length, 1)
})

for (const abortWrite of [1, 2])
  test(`transaction ${abortWrite} abort before save prevents browser call`, async () => {
    const h = harness()
    h.abortWrite = abortWrite
    await assert.rejects(h.send(h.request()), /abort/i)
    assert.equal(h.calls.length, 0)
    const rows = await h.journal.page()
    assert.equal(rows.length, abortWrite === 1 ? 0 : 1)
    if (rows.length) assert.equal(rows[0].state, 'unresolved')
  })

test('post-save persistence failure survives worker replacement without another download', async () => {
  const h = harness(),
    request = h.request()
  h.abortFrom = 3
  await assert.rejects(h.send(request), /abort/i)
  assert.equal(h.calls.length, 1)
  h.abortFrom = undefined
  h.restart()
  const row = await h.send(request)
  assert.equal(row.state, 'creating')
  h.complete()
  assert.equal((await h.send(h.bound(row, 'reconcile'))).state, 'complete')
  assert.equal(h.calls.length, 1)
})

test('browser API rejected acknowledgement can still be reconciled by unique path', async () => {
  const h = harness(),
    request = h.request()
  h.onDownload = (options) => {
    h.items.push({
      id: 50,
      state: 'complete',
      exists: true,
      filename: '/downloads/' + options.filename,
      bytesReceived: 3,
      totalBytes: 3,
    })
    throw new Error('ack lost after create')
  }
  await assert.rejects(h.send(request), /ack lost/)
  h.restart()
  const row = await h.send(request)
  assert.equal(row.reason, 'create-unacknowledged')
  assert.equal((await h.send(h.bound(row, 'reconcile'))).downloadId, 50)
  assert.equal(h.calls.length, 1)
})

test('read failure is retryable without mutation; incomplete or missing save cannot be acknowledged', async () => {
  const h = harness(),
    row = await h.send(h.request())
  h.readError = true
  await assert.rejects(h.send(h.bound(row, 'reconcile')), /read unavailable/)
  assert.equal((await h.journal.read(row.copy)).state, 'saving')
  h.readError = false
  assert.equal((await h.send(h.bound(row, 'reconcile'))).state, 'saving')
  const ack = h.bound(row, 'acknowledge', { readyDigest: 'a'.repeat(64) })
  await assert.rejects(h.send(ack), /incomplete/)
  h.items[0].state = 'interrupted'
  assert.equal((await h.send(h.bound(row, 'reconcile'))).reason, 'interrupted')
  h.items.length = 0
  assert.equal((await h.send(h.bound(row, 'reconcile'))).reason, 'missing')
  await assert.rejects(h.send(ack), /incomplete/)
  assert.equal(h.messages.length, 0)
})

test('wrong path, vanished file, wrong length and ambiguous creations retain unresolved bytes', async () => {
  for (const kind of ['path', 'vanished', 'length', 'ambiguous']) {
    const h = harness(),
      request = h.request()
    if (kind === 'ambiguous') h.abortFrom = 3
    let row
    try {
      row = await h.send(request)
    } catch {
      row = await h.journal.read(request.intent.copy)
    }
    h.abortFrom = undefined
    h.complete()
    if (kind === 'path') h.items[0].filename += '.other'
    if (kind === 'vanished') h.items[0].exists = false
    if (kind === 'length') h.items[0].bytesReceived--
    if (kind === 'ambiguous')
      h.items.push({
        ...h.items[0],
        id: 2,
        filename: h.items[0].filename + '.other',
      })
    const result = await h.send(h.bound(row, 'reconcile'))
    assert.equal(result.state, 'unresolved', kind)
    assert.equal(h.messages.length, 0)
    assert.equal(h.calls.length, 1)
  }
})

test('failed acknowledgement commit never delivers success; wrong document cannot acknowledge', async () => {
  const h = harness(),
    row = await h.send(h.request())
  h.complete()
  await h.send(h.bound(row, 'reconcile'))
  h.abortWrite = h.writes + 1
  const ack = h.bound(row, 'acknowledge', { readyDigest: 'a'.repeat(64) })
  await assert.rejects(h.send(ack), /abort/i)
  assert.equal((await h.journal.read(row.copy)).state, 'complete')
  await assert.rejects(
    h.send(ack, {
      ...h.sender,
      documentId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    }),
    /copy owner/
  )
  assert.equal(h.messages.length, 0)
})

test('bounded journal pages and capacity preserve pending rows without eviction', async () => {
  const h = harness(),
    base = await h.send(h.request())
  for (let n = 1; n < h.protocol.custodyLimits.pending; n++) {
    const copy = n.toString(16).padStart(32, '0'),
      intent = h.protocol.copyIntent(copy, h.identity)
    await h.journal.reserve({
      copy,
      intent,
      intentDigest: h.protocol.custodyDigest(intent),
      owner: base.owner,
      state: 'reserved',
    })
  }
  await assert.rejects(h.send(h.request('f'.repeat(32))), /pending copy limit/)
  let count = 0,
    after
  do {
    const page = await h.journal.page(after)
    assert.ok(page.length <= 64)
    if (!page.length) break
    count += page.length
    after = page.at(-1).copy
  } while (true)
  assert.equal(count, 256)
  assert.equal(h.calls.length, 1)
})

test('incremental digest matches independent SHA-256 and checks incomplete chunks or lost ownership', async () => {
  const h = harness(),
    { payloadDigest, custodyLimits } = h.protocol
  const bytes = Buffer.alloc(custodyLimits.chunk * 2 + 7, 55),
    blob = new Blob([bytes])
  let largest = 0,
    slices = 0
  const bounded = {
    size: blob.size,
    slice(start, end) {
      largest = Math.max(largest, end - start)
      slices++
      return blob.slice(start, end)
    },
  }
  assert.equal(
    await payloadDigest(bounded, () => true),
    createHash('sha256').update(bytes).digest('hex')
  )
  assert.equal(slices, 3)
  assert.ok(largest <= custodyLimits.chunk)
  await assert.rejects(
    payloadDigest({ size: 3, slice: () => new Blob(['ab']) }, () => true),
    /incomplete blob/
  )
  await assert.rejects(
    payloadDigest(blob, () => false),
    /ownership changed/
  )
  assert.equal(
    await payloadDigest(new Blob([]), () => true),
    createHash('sha256').update('').digest('hex')
  )
  assert.throws(() => h.request('3'.repeat(32), { bytes: 0 }), /file length/)
})

test('canonical intent and SHA-256 match the host Python JSON convention', () => {
  const h = harness()
  const intent = h.request('3'.repeat(32), {
    archive_key: 'pixiv/例😀/image.png',
  }).intent
  const expected = JSON.parse(
    execFileSync(
      'python3',
      [
        '-I',
        '-B',
        '-c',
        'import sys,json,hashlib; v=json.load(sys.stdin); s=json.dumps(v,ensure_ascii=True,sort_keys=True,separators=(",",":"),allow_nan=False)+"\\n"; print(json.dumps(dict(canonical=s,sha256=hashlib.sha256(s.encode()).hexdigest())))',
      ],
      { input: JSON.stringify(intent), encoding: 'utf8' }
    )
  )
  assert.equal(h.protocol.canonical(intent), expected.canonical)
  assert.equal(h.protocol.custodyDigest(intent), expected.sha256)
})

test('canonical protocol has ASCII escaping and fixed identity fields; rejects unsafe targets', () => {
  const h = harness(),
    { canonical, copyIntent } = h.protocol
  assert.equal(
    canonical({ z: '例😀\u007f', a: 7 }),
    '{"a":7,"z":"\\u4f8b\\ud83d\\ude00\\u007f"}\n'
  )
  for (const archive_key of [
    '../file.png',
    '/abs.png',
    'x/./y.png',
    'x\\y.png',
    'a/hidden',
    'x/\u0000.png',
  ])
    assert.throws(
      () => copyIntent('3'.repeat(32), { ...h.identity, archive_key }),
      /archive key/
    )
  assert.throws(
    () => copyIntent('3'.repeat(32), { ...h.identity, position: -1 }),
    /position/
  )
  assert.throws(
    () => copyIntent('3'.repeat(32), { ...h.identity, extra: true }),
    /identity fields/
  )
})

/** 实际 worker 消息和数据库；为独立测试创建全新合成队列。 */
async function outcomeHarness(total = 80, registered = true) {
  const h = harness()
  const protocol = h.load('download/QueueOutcomeProtocol.ts')
  h.queue = protocol.outcomeQueue(101, 'a'.repeat(64), total)
  h.identity.queue = h.queue.queue
  h.position = () => {
    const { queue, position, work, page, version } = h.identity
    return { queue, position, work, page, version }
  }
  if (registered)
    await h.send({
      msg: 'ppbd_custody_queue',
      identity: h.queue,
      document: '123-456:7',
    })
  h.begin = (n = 1, changed = {}) =>
    h.send({
      msg: 'ppbd_custody_begin',
      identity: { ...h.position(), ...changed },
      attempt: n.toString(16).padStart(32, '0'),
      diagnostic: 'task-' + n,
      document: '123-456:7',
    })
  h.finish = (reason, n = 1) =>
    h.send({
      msg: 'ppbd_custody_outcome',
      reason,
      attempt: n.toString(16).padStart(32, '0'),
      document: '123-456:7',
    })
  h.rows = (after) =>
    h.send({ msg: 'ppbd_custody_outcomes', queue: h.queue.queue, after })
  h.seal = async (copy = '3'.repeat(32), changed = {}) => {
    const row = await h.send(h.request(copy, changed))
    h.complete()
    await h.send(h.bound(row, 'reconcile'))
    return h.send(h.bound(row, 'acknowledge', { readyDigest: 'b'.repeat(64) }))
  }
  return h
}

/** Budget tests use the production private worker entry and real IndexedDB. */
async function capacityHarness(bytes, copies) {
  const h = await outcomeHarness()
  h.noCapacityFixture = true
  h.capacityProtocol = h.load('download/CustodyCapacityProtocol.ts')
  h.install = async (change = {}) => {
    const current = await h.context.__PBD_CUSTODY_CAPACITY__.read()
    h.capacityGrant = {
      schema: 1,
      grant: 'd'.repeat(32),
      preparation: h.preparation,
      previous: current?.digest ?? null,
      bytes,
      copies,
      ...change,
    }
    return h.context.__PBD_CUSTODY_CAPACITY__.install()
  }
  h.budget = () => h.context.__PBD_CUSTODY_CAPACITY__.read()
  h.reservation = (n = 1, sender = h.sender) =>
    h.send(
      {
        msg: 'ppbd_custody_attempt_capacity',
        attempt: n.toString(16).padStart(32, '0'),
        document: '123-456:7',
      },
      sender
    )
  return h
}

test('missing storage grant cannot register an attempt or call browser save', async () => {
  const h = await capacityHarness(0, 0)
  assert.equal(await h.budget(), null)
  await assert.rejects(h.begin(), /outcome record/)
  await assert.rejects(h.send(h.request()), /outcome record/)
  assert.equal((await h.rows()).length, 0)
  assert.equal(h.calls.length, 0)
  assert.equal((await h.journal.page()).length, 0)
})

test('native attempts reserve their full bounded writes before GET and persist a denied attempt separately', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity } = h.capacityProtocol
  await h.install(attemptCapacity)
  await h.begin()
  const first = await h.reservation()
  assert.equal(first.granted, true)
  assert.equal(first.heldBytes, attemptCapacity.bytes)
  assert.equal((await h.begin()).state, 'pending')
  assert.equal((await h.budget()).heldBytes, attemptCapacity.bytes)
  await h.begin(2, { position: 8 })
  assert.equal((await h.reservation(2)).granted, false)
  await assert.rejects(
    h.send({
      ...h.request('9'.repeat(32), { position: 8 }),
      diagnostic: 'task-2',
    }),
    /attempt capacity unavailable/
  )
  await assert.rejects(h.finish('duplicate', 2), /unfunded/)
  await assert.rejects(h.finish('storage-deferred'), /not denied/)
  await assert.rejects(
    h.reservation(1, { ...h.sender, documentId: 'f'.repeat(32) }),
    /owner/
  )
  assert.equal((await h.finish('storage-deferred', 2)).state, 'unresolved')
  assert.equal((await h.budget()).heldBytes, attemptCapacity.bytes)
  await h.finish('duplicate')
  assert.equal((await h.budget()).heldBytes, 0)
  assert.equal((await h.budget()).spentBytes, 0)
  assert.equal(h.calls.length, 0)
})

test('saved original, repeated copy and sidecar stay charged after handoff and worker replacement', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity, copyCapacity } = h.capacityProtocol
  await h.install(attemptCapacity)
  await h.begin()
  for (const [copy, kind] of [
    ['3', 'original'],
    ['4', 'original'],
    ['5', 'auxiliary'],
  ]) {
    const row = await h.seal(copy.repeat(32), { kind })
    await h.release(row)
  }
  await h.finish('complete')
  const state = await h.budget()
  assert.equal(state.heldBytes, 0)
  assert.equal(state.spentCopies, 3)
  assert.equal(state.spentBytes, 3 * copyCapacity(3))
  h.items.length = 0 // Independently archived or retained elsewhere; never a refund signal.
  h.restart()
  assert.equal((await h.budget()).digest, state.digest)
  const old = await h.send(h.request())
  assert.equal(old.state, 'released')
  assert.equal(h.calls.length, 3)
  assert.equal((await h.budget()).digest, state.digest)
  assert.equal(
    (await h.context.__PBD_CUSTODY_CAPACITY__.install()).digest,
    state.digest
  )
  await h.begin(2, { position: 8 })
  assert.equal((await h.reservation(2)).granted, false)
  await h.finish('storage-deferred', 2)
  await h.install({ ...attemptCapacity, grant: 'c'.repeat(32) })
  await h.begin(3, { position: 8 })
  assert.equal((await h.reservation(3)).granted, true)
  assert.equal((await h.rows()).length, 3)
  assert.equal((await h.journal.page()).length, 3)
})

for (const limit of ['bytes', 'copies'])
  test(
    'direct auxiliary writes debit the actual persistent ' + limit + ' budget',
    async () => {
      const h = await capacityHarness(0, 0),
        { copyCapacity } = h.capacityProtocol
      await h.install({
        bytes: limit === 'bytes' ? copyCapacity(3) : copyCapacity(3) * 10,
        copies: limit === 'copies' ? 1 : 10,
      })
      // A document export has no native attempt to refund later.
      const exportIdentity = {
        scope: 'document',
        preparation: h.preparation,
        document: '123-456',
        kind: 'auxiliary',
        archive_key: 'exports/results.json',
        bytes: 3,
        sha256: h.identity.sha256,
      }
      const request = {
        ...h.request(),
        intent: h.protocol.copyIntent('3'.repeat(32), exportIdentity),
        noReply: true,
      }
      const row = await h.send(request)
      const spent = await h.budget()
      assert.equal(spent.spentBytes, copyCapacity(3))
      assert.equal((await h.send(request)).copy, row.copy)
      assert.equal((await h.budget()).digest, spent.digest)
      await assert.rejects(
        h.send({
          ...request,
          intent: h.protocol.copyIntent('4'.repeat(32), exportIdentity),
        }),
        /copy capacity unavailable/
      )
      assert.equal(h.calls.length, 1)
      assert.equal((await h.journal.page()).length, 1)
    }
  )

test('grant renewal refuses pending attempts, unsettled copies, stale digests and changed grant IDs', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity } = h.capacityProtocol
  const initial = await h.install(attemptCapacity)
  await h.begin()
  await assert.rejects(
    h.install({ ...attemptCapacity, grant: 'c'.repeat(32) }),
    /predecessor|pending/
  )
  const ack = await h.seal()
  await h.finish('complete')
  await assert.rejects(
    h.install({ ...attemptCapacity, grant: 'c'.repeat(32) }),
    /unsettled copies/
  )
  await h.release(ack)
  await assert.rejects(
    h.install({
      ...attemptCapacity,
      grant: 'c'.repeat(32),
      previous: initial.digest,
    }),
    /predecessor/
  )
  await assert.rejects(
    h.install({
      ...attemptCapacity,
      grant: 'd'.repeat(32),
      previous: null,
      bytes: 1,
    }),
    /collision/
  )
  const current = await h.budget()
  const next = await h.install({ ...attemptCapacity, grant: 'c'.repeat(32) })
  assert.equal(next.grant.previous, current.digest)
  assert.equal(next.spentBytes, 0)
  assert.equal((await h.journal.read(ack.copy)).state, 'released')
})

for (const kind of ['active-save', 'recovery', 'wrong-preparation'])
  test('private storage grant refuses ' + kind, async () => {
    const h = await capacityHarness(0, 0)
    if (kind === 'active-save') h.items.push({ id: 99, state: 'in_progress' })
    if (kind === 'recovery') h.recovery = { schema: 1 }
    await assert.rejects(
      h.install(
        kind === 'wrong-preparation' ? { preparation: 'f'.repeat(64) } : {}
      ),
      /capacity/
    )
    assert.equal(await h.budget(), null)
    assert.equal(h.calls.length, 0)
  })

test('lost grant acknowledgement is resolved by a read without refilling consumed bytes', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity } = h.capacityProtocol
  const get = h.browser.storage.local.get
  let reads = 0
  h.browser.storage.local.get = async (...args) => {
    if (++reads === 2) throw new Error('lost post-commit acknowledgement')
    return get(...args)
  }
  await assert.rejects(h.install(attemptCapacity), /post-commit/)
  const committed = await h.budget()
  assert.equal(committed.grant.grant, 'd'.repeat(32))
  h.browser.storage.local.get = get
  await h.begin()
  assert.equal((await h.budget()).heldBytes, attemptCapacity.bytes)
  // Even an accidental replay of the same immutable intent cannot reset usage.
  assert.equal(
    (await h.context.__PBD_CUSTODY_CAPACITY__.install()).heldBytes,
    attemptCapacity.bytes
  )
})

test('attempt and capacity changes commit atomically, including failed finalization', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity } = h.capacityProtocol
  const initial = await h.install(attemptCapacity)
  h.abortWrite = h.writes + 1
  await assert.rejects(h.begin(), /abort|transaction failed/i)
  assert.equal((await h.budget()).digest, initial.digest)
  assert.equal((await h.rows()).length, 0)
  h.abortWrite = undefined
  await h.begin()
  const reserved = await h.budget()
  h.abortWrite = h.writes + 1
  await assert.rejects(h.finish('duplicate'), /abort|transaction failed/i)
  assert.equal((await h.budget()).digest, reserved.digest)
  assert.equal((await h.rows())[0].state, 'pending')
  h.abortWrite = undefined
  await h.finish('duplicate')
  assert.equal((await h.budget()).heldBytes, 0)
})

test('concurrent native attempts cannot both spend the same last reservation', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity } = h.capacityProtocol
  await h.install(attemptCapacity)
  await Promise.all([h.begin(1, { position: 1 }), h.begin(2, { position: 2 })])
  const results = await Promise.all([h.reservation(1), h.reservation(2)])
  assert.equal(results.filter((r) => r.granted).length, 1)
  assert.equal((await h.budget()).heldBytes, attemptCapacity.bytes)
  assert.equal((await h.rows()).length, 2)
  assert.equal(h.calls.length, 0)
})

test('storage deferral cannot satisfy a completed bitmap position at restart', async () => {
  const h = await capacityHarness(0, 0)
  await h.install()
  await h.begin()
  await h.finish('storage-deferred')
  const request = {
    msg: 'ppbd_custody_boundary_seal',
    boundary: 'f'.repeat(32),
    identity: h.queue,
    preparation: h.preparation,
    document: '123-456:7',
    purpose: 'restart',
  }
  const wrong = Array(h.queue.total).fill('0')
  wrong[h.identity.position] = '1'
  await assert.rejects(
    h.send({ ...request, bits: wrong.join('') }),
    /deferred position/
  )
  assert.equal(
    await h.send({
      msg: 'ppbd_custody_boundary_read',
      boundary: request.boundary,
    }),
    null
  )
  const seal = await h.send({ ...request, bits: '0'.repeat(h.queue.total) })
  assert.equal(seal.bits, '0'.repeat(h.queue.total))
  assert.equal(h.calls.length, 0)
})

test('GET readiness rejects a missing or corrupted grant despite a valid reservation row', async () => {
  for (const corrupt of [false, true]) {
    const h = await capacityHarness(0, 0),
      { attemptCapacity } = h.capacityProtocol
    await h.install(attemptCapacity)
    await h.begin()
    const current = await h.budget(),
      db = await h.journal.open()
    await new Promise((resolve, reject) => {
      const tx = db.transaction('capacity', 'readwrite', {
        durability: 'strict',
      })
      if (corrupt) tx.objectStore('capacity').put({ ...current, heldBytes: 0 })
      else tx.objectStore('capacity').delete('current')
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    await assert.rejects(
      h.reservation(),
      /missing outcome record|digest changed/
    )
    assert.equal(h.calls.length, 0)
    assert.equal((await h.rows())[0].state, 'pending')
  }
})

test('uncertain browser save retains its debit and unused reservation alone is refunded', async () => {
  const h = await capacityHarness(0, 0),
    { attemptCapacity, copyCapacity } = h.capacityProtocol
  await h.install(attemptCapacity)
  await h.begin()
  h.onDownload = async () => {
    throw new Error('browser save acknowledgement unavailable')
  }
  await assert.rejects(h.send(h.request()), /acknowledgement/)
  await h.finish('browser-save-failed')
  const state = await h.budget()
  assert.equal(state.heldBytes, 0)
  assert.equal(state.spentBytes, copyCapacity(3))
  assert.equal(state.spentCopies, 1)
  await assert.rejects(
    h.install({ ...attemptCapacity, grant: 'c'.repeat(32) }),
    /unsettled copies/
  )
  assert.equal((await h.journal.page()).length, 1)
  assert.equal((await h.rows())[0].state, 'unresolved')
})

for (const failures of [2, 3])
  test(`native capacity reads retry within budget without another begin: ${failures}`, async () => {
    const h = await producerHarness()
    await h.attempt.finish('duplicate')
    const send = h.browser.runtime.sendMessage
    let reads = 0,
      writes = 0
    h.browser.runtime.sendMessage = async (request) => {
      if (request.msg === 'ppbd_custody_begin') writes++
      if (
        request.msg === 'ppbd_custody_attempt_capacity' &&
        ++reads <= failures
      )
        throw new Error(
          'The message port closed before a response was received.'
        )
      return send(request)
    }
    const attempt = h.native.capture(0, h.result, () => true)
    const begun = attempt.begin('task-2')
    if (failures === 2) {
      await begun
      await attempt.finish('duplicate')
    } else await assert.rejects(begun, /message port/)
    assert.equal(reads, 3)
    assert.equal(writes, 1)
    assert.equal(h.calls.length, 0)
    assert.equal(
      (
        await h.send({
          msg: 'ppbd_custody_outcomes',
          queue: attempt.identity.queue,
        })
      ).length,
      2
    )
  })

test('actual native client can commit a denied reservation without recording a save or skip', async () => {
  const h = await producerHarness()
  await h.attempt.finish('duplicate')
  const current = await h.journal.capacity()
  await h.journal.installCapacity({
    ...current.grant,
    grant: 'c'.repeat(32),
    previous: current.digest,
    bytes: 0,
    copies: 0,
  })
  const attempt = h.native.capture(0, h.result, () => true)
  await assert.rejects(attempt.begin('task-2'), /storage budget exhausted/)
  const row = await attempt.finish('storage-deferred')
  assert.equal(row.state, 'unresolved')
  assert.equal(Object.keys(row.copies).length, 0)
  assert.equal(h.calls.length, 0)
  assert.equal((await h.journal.capacity()).spentBytes, 0)
})

/** 恢复只切换已封口队列所有者；离线保存仍走真实 worker 与持久事务。 */
async function boundaryHarness(total = 3, registered = true) {
  const h = await outcomeHarness(total, registered)
  h.document = '123-456:7'
  h.boundaryId = 0
  h.boundary = () => (++h.boundaryId).toString(16).padStart(32, '0')
  h.sealQueue = (bits, purpose = 'restart', id = h.boundary()) =>
    h.send({
      msg: 'ppbd_custody_boundary_seal',
      boundary: id,
      identity: h.queue,
      bits,
      purpose,
      preparation: h.preparation,
      document: h.document,
    })
  h.readBoundary = (boundary) =>
    h.send({ msg: 'ppbd_custody_boundary_read', boundary })
  h.adopt = (boundary, changes = {}, sender = h.sender) =>
    h.send(
      {
        msg: 'ppbd_custody_boundary_adopt',
        boundary: boundary.boundary,
        digest: boundary.digest,
        bits: boundary.bits,
        preparation: h.preparation,
        document: h.document,
        ...changes,
      },
      sender
    )
  h.beginAt = (position, n) =>
    h.send({
      msg: 'ppbd_custody_begin',
      identity: { ...h.position(), position },
      attempt: n.toString(16).padStart(32, '0'),
      diagnostic: 'task-' + n,
      document: h.document,
    })
  h.finishAt = (n, reason) =>
    h.send({
      msg: 'ppbd_custody_outcome',
      reason,
      attempt: n.toString(16).padStart(32, '0'),
      document: h.document,
    })
  h.saveAt = async (position, n) => {
    await h.beginAt(position, n)
    const row = await h.send({
      ...h.request((100 + n).toString(16).padStart(32, '0'), { position }),
      diagnostic: 'task-' + n,
      document: h.document,
    })
    h.complete()
    await h.send(h.bound(row, 'reconcile'))
    const acknowledged = await h.send(
      h.bound(row, 'acknowledge', { readyDigest: 'b'.repeat(64) })
    )
    await h.finishAt(n, 'complete')
    return h.release(acknowledged)
  }
  h.replaceDocument = (n) => {
    h.sender = {
      ...h.sender,
      tab: { id: 3 + n },
      documentId: n.toString(16).padStart(32, '0'),
    }
    h.currentDocument = h.sender.documentId
    h.document = `${n}-456:0`
  }
  return h
}

/** 合成主机已经隔离旧进程的授权；测试实际 worker，不模拟其判断。 */
function authorizeRecovery(h, bits, identity = h.queue) {
  const source = {
    tab: h.sender.tab.id,
    browserDocument: h.sender.documentId,
    document: h.document,
  }
  h.replaceDocument(8)
  h.recovery = {
    schema: 1,
    boundary: 'f'.repeat(32),
    preparation: h.preparation,
    hostIntent: 'e'.repeat(64),
    source,
    target: {
      tab: h.sender.tab.id,
      browserDocument: h.sender.documentId,
      document: h.document,
    },
    identity: identity || null,
    bits,
  }
  h.recoveryDigest = h.protocol.custodyDigest(h.recovery)
  h.recover = (operation, fields = {}, sender = h.sender) =>
    h.send(
      {
        ...fields,
        msg: 'ppbd_custody_recover',
        operation,
        recovery: h.recoveryDigest,
        actorDocument: h.document,
      },
      sender
    )
}

test('startup reads an absent registration and arms a fresh queue while retaining the recovery fence', async () => {
  const h = await boundaryHarness(3, false)
  authorizeRecovery(h, '000')
  const writes = h.writes
  assert.equal(await h.recover('queue'), null)
  assert.equal(h.writes, writes)
  await h.send({
    msg: 'ppbd_custody_queue',
    identity: h.queue,
    document: h.document,
  })
  assert.equal((await h.recover('queue')).owner.document, h.document)
  await assert.rejects(h.beginAt(0, 1), /holds/)
  h.recovery = undefined // The host must verify absence of old copies/outcomes and activation first.
  await h.beginAt(0, 1)
  assert.equal(h.calls.length, 0)
})

test('startup fresh registration cannot take an existing queue from its original owner', async () => {
  const h = await boundaryHarness()
  authorizeRecovery(h, '000')
  const before = await h.recover('queue')
  await assert.rejects(
    h.send({
      msg: 'ppbd_custody_queue',
      identity: h.queue,
      document: h.document,
    }),
    /owner changed/
  )
  assert.equal(JSON.stringify(await h.recover('queue')), JSON.stringify(before))
  h.recovery.source.document = '999:0'
  h.recoveryDigest = h.protocol.custodyDigest(h.recovery)
  await assert.rejects(h.recover('queue'), /queue owner changed/)
  assert.equal(h.calls.length, 0)
})

test('startup fresh registration rejects any completed position or changed ordered membership', async () => {
  for (const changed of ['bits', 'identity']) {
    const h = await boundaryHarness(3, false)
    authorizeRecovery(h, changed === 'bits' ? '100' : '000')
    const identity =
      changed === 'identity'
        ? h
            .load('download/QueueOutcomeProtocol.ts')
            .outcomeQueue(101, 'b'.repeat(64), 3)
        : h.queue
    await assert.rejects(
      h.send({ msg: 'ppbd_custody_queue', identity, document: h.document }),
      /holds/
    )
    assert.equal(await h.recover('queue'), null)
    assert.equal(h.calls.length, 0)
  }
})

test('startup closes a pending pre-GET attempt, preserves exact bits and requires separate adoption', async () => {
  const h = await boundaryHarness()
  const pending = await h.beginAt(0, 1)
  assert.ok((await h.journal.capacity()).heldBytes > 0)
  const oldSender = h.sender
  authorizeRecovery(h, '000')
  h.restart()
  const row = await h.recover('outcome', { attempt: pending.attempt })
  assert.equal(row.state, 'unresolved')
  assert.equal(row.reason, 'recovered-interruption')
  assert.equal((await h.journal.capacity()).heldBytes, 0)
  assert.equal((await h.journal.capacity()).spentBytes, 0)
  assert.equal(JSON.stringify(row.owner), JSON.stringify(pending.owner))
  assert.deepEqual(Object.keys(row.copies), [])
  const writes = h.writes
  assert.equal(
    (await h.recover('outcome', { attempt: pending.attempt })).digest,
    row.digest
  )
  assert.equal(h.writes, writes, 'lost outcome reply is reconciled by a read')
  await assert.rejects(h.recover('seal', {}, oldSender), /authority/)
  const seal = await h.recover('seal')
  assert.equal(seal.bits, '000')
  await assert.rejects(h.adopt(seal, { bits: '100' }), /holds/)
  await h.adopt(seal)
  await assert.rejects(h.beginAt(0, 2), /holds/)
  h.recovery = undefined // Only the owning host clears its verified intent.
  await h.beginAt(0, 2)
  assert.equal(h.calls.length, 0)
  assert.equal((await h.rows()).length, 2)
})

test('startup hands off a completed copy without a producer callback or another browser save', async () => {
  const h = await boundaryHarness()
  const pending = await h.beginAt(0, 1)
  const copy = await h.send(h.request('3'.repeat(32), { position: 0 }))
  h.complete()
  authorizeRecovery(h, '000')
  h.restart()
  await h.recover('reconcile', h.bound(copy, 'read'))
  await assert.rejects(
    h.recover('outcome', { attempt: pending.attempt }),
    /unsettled copies/
  )
  const ready = await h.recover(
    'acknowledge',
    h.bound(copy, 'read', { readyDigest: 'b'.repeat(64) })
  )
  assert.equal(h.messages.length, 0)
  const handoffDigest = h.protocol.custodyDigest(
    h.load('serviceWorker/CustodyJournal.ts').handoffRecord(ready)
  )
  await h.recover('release', h.bound(copy, 'read', { handoffDigest }))
  h.restart()
  const released = await h.recover('read', h.bound(copy, 'read'))
  assert.equal(released.state, 'released')
  assert.equal(JSON.stringify(released.owner), JSON.stringify(copy.owner))
  const row = await h.recover('outcome', { attempt: pending.attempt })
  assert.equal(
    row.state,
    'unresolved',
    'a closed copy cannot infer native completion'
  )
  assert.equal(row.copies[copy.copy].state, 'released')
  assert.equal((await h.recover('seal')).bits, '000')
  assert.equal(h.calls.length, 1)
})

for (const state of [
  'missing',
  'interrupted',
  'in_progress',
  'ambiguous',
  'wrong-file',
]) {
  test(`startup ${state} copy requires proven isolation and never repeats a save`, async () => {
    const h = await boundaryHarness()
    const pending = await h.beginAt(0, 1)
    const copy = await h.send(h.request('3'.repeat(32), { position: 0 }))
    if (state === 'missing') h.items = []
    if (state === 'interrupted') h.items[0].state = state
    if (state === 'ambiguous') h.items.push({ ...h.items[0] })
    if (state === 'wrong-file') h.items[0].filename += '.wrong'
    authorizeRecovery(h, '000')
    const request = h.bound(copy, 'read', {
      reason: state,
      recoveryDigest: 'c'.repeat(64),
    })
    if (['missing', 'interrupted'].includes(state)) {
      const retained = await h.recover('retain_retry', request)
      assert.equal(retained.state, 'retry')
      const row = await h.recover('outcome', { attempt: pending.attempt })
      assert.equal(row.copies[copy.copy].recovery, 'c'.repeat(64))
      assert.equal(row.state, 'unresolved')
      const budget = await h.journal.capacity()
      assert.equal(budget.heldBytes, 0)
      assert.equal(budget.spentCopies, 1)
      assert.equal(
        budget.spentBytes,
        h.load('download/CustodyCapacityProtocol.ts').copyCapacity(3)
      )
      await h.recover('seal')
    } else {
      await assert.rejects(
        h.recover('retain_retry', request),
        /safely isolated/
      )
      await assert.rejects(
        h.recover('outcome', { attempt: pending.attempt }),
        /unsettled copies/
      )
      await assert.rejects(h.recover('seal'), /handoff still pending/)
    }
    assert.equal(h.calls.length, 1)
  })
}

test('startup outcome persistence failure keeps the pending obligation across worker replacement', async () => {
  const h = await boundaryHarness()
  const pending = await h.beginAt(0, 1)
  authorizeRecovery(h, '000')
  h.abortWrite = h.writes + 1
  await assert.rejects(
    h.recover('outcome', { attempt: pending.attempt }),
    /transaction (aborted|failed)/i
  )
  h.restart()
  assert.equal(
    (await h.recover('attempt', { attempt: pending.attempt })).digest,
    pending.digest
  )
  await assert.rejects(h.recover('seal'), /pending/)
  assert.equal(h.calls.length, 0)
})

for (const change of [
  'absent',
  'digest',
  'preparation',
  'missing-preparation',
  'source',
  'target',
  'queue',
  'bits',
  'extra',
  'storage',
]) {
  test(`startup rejects ${change} authority drift before mutating the attempt`, async () => {
    const h = await boundaryHarness()
    const pending = await h.beginAt(0, 1)
    authorizeRecovery(h, '000')
    if (change === 'absent') h.recovery = undefined
    if (change === 'digest') h.recoveryDigest = '0'.repeat(64)
    if (change === 'preparation') h.preparation = 'b'.repeat(64)
    if (change === 'missing-preparation') h.preparation = undefined
    if (change === 'source') h.recovery.source.document = '999-456:7'
    if (change === 'target') h.recovery.target.browserDocument = '7'.repeat(32)
    if (change === 'queue')
      h.recovery.identity = h
        .load('download/QueueOutcomeProtocol.ts')
        .outcomeQueue(102, 'b'.repeat(64), 3)
    if (change === 'bits') h.recovery.bits = '001'
    if (change === 'extra') h.recovery.extra = true
    if (change === 'storage') h.storageError = true
    if (['source', 'target', 'queue'].includes(change))
      h.recoveryDigest = h.protocol.custodyDigest(h.recovery)
    const writes = h.writes
    await assert.rejects(h.recover('outcome', { attempt: pending.attempt }))
    assert.equal(h.writes, writes)
    assert.equal((await h.rows())[0].digest, pending.digest)
    assert.equal(h.calls.length, 0)
  })
}

test('startup fences both documents, refuses unsupported actions and cannot rewrite committed outcomes', async () => {
  const h = await boundaryHarness()
  await h.saveAt(0, 1)
  const original = (await h.rows())[0]
  const oldSender = h.sender
  const oldDocument = h.document
  authorizeRecovery(h, '100')
  const writes = h.writes
  for (const operation of [
    'save',
    'begin',
    'download',
    'navigate',
    'start',
    'unknown',
  ])
    await assert.rejects(h.recover(operation), /unsupported/)
  await assert.rejects(
    h.send({ ...h.request(), document: oldDocument }, oldSender),
    /holds/
  )
  await assert.rejects(h.beginAt(1, 2), /holds/)
  const recovered = await h.recover('outcome', { attempt: original.attempt })
  assert.equal(recovered.digest, original.digest)
  assert.equal(recovered.state, 'saved')
  assert.equal(h.writes, writes)
  assert.equal(h.calls.length, 1)
  const seal = await h.recover('seal')
  await assert.rejects(h.adopt(seal, { bits: '010' }), /holds/)
  assert.equal((await h.readBoundary(seal.boundary)).adopted, undefined)
})

test('startup authority has exact bounded fields and never treats missing queue data as empty', async () => {
  const h = await boundaryHarness()
  authorizeRecovery(h, '000')
  const { validateCustodyRecovery } = h.load(
    'download/CustodyRecoveryProtocol.ts'
  )
  for (const changed of [
    { bits: null },
    { identity: null },
    { bits: '00x' },
    { source: h.recovery.target },
    { hostIntent: 'invalid' },
  ])
    assert.throws(() => validateCustodyRecovery({ ...h.recovery, ...changed }))
  const protocol = h.load('download/QueueOutcomeProtocol.ts')
  const largest = {
    ...h.recovery,
    identity: protocol.outcomeQueue(101, 'a'.repeat(64), 10000),
    bits: '0'.repeat(10000),
  }
  assert.equal(validateCustodyRecovery(largest).bits.length, 10000)
  assert.throws(() =>
    validateCustodyRecovery({
      ...largest,
      identity: protocol.outcomeQueue(101, 'a'.repeat(64), 10001),
      bits: '0'.repeat(10001),
    })
  )
})

test('authority change during browser reconciliation holds while retaining the committed evidence', async () => {
  const h = await boundaryHarness()
  await h.beginAt(0, 1)
  const copy = await h.send(h.request('3'.repeat(32), { position: 0 }))
  h.complete()
  authorizeRecovery(h, '000')
  const search = h.browser.downloads.search
  h.browser.downloads.search = async (query) => {
    const value = await search(query)
    h.recovery.hostIntent = '0'.repeat(64)
    return value
  }
  await assert.rejects(
    h.recover('reconcile', h.bound(copy, 'read')),
    /during reconciliation/
  )
  assert.equal((await h.journal.read(copy.copy)).state, 'complete')
  await assert.rejects(
    h.recover(
      'acknowledge',
      h.bound(copy, 'read', { readyDigest: 'b'.repeat(64) })
    ),
    /authority/
  )
  assert.equal(h.calls.length, 1)
})

test('document export recovery binds the original document and preparation without inventing a native queue', async () => {
  const h = await boundaryHarness()
  const copy = await h.send({
    ...h.request(),
    noReply: true,
    intent: h.protocol.copyIntent('4'.repeat(32), {
      scope: 'document',
      preparation: h.preparation,
      document: '123-456',
      kind: 'auxiliary',
      archive_key: 'export.json',
      bytes: 3,
      sha256: h.identity.sha256,
    }),
    document: '123-456:0',
  })
  h.complete()
  authorizeRecovery(h, null, null)
  await h.recover('reconcile', h.bound(copy, 'read'))
  const ready = await h.recover(
    'acknowledge',
    h.bound(copy, 'read', { readyDigest: 'b'.repeat(64) })
  )
  assert.equal(ready.owner.document, '123-456:0')
  await assert.rejects(h.recover('seal'), /no recovery queue/)
  assert.equal(h.messages.length, 0)
  assert.equal(h.calls.length, 1)
})

test('two queue adoptions retain exact bits, historic outcomes and released copies while archive work remains', async () => {
  const h = await boundaryHarness()
  const digests = []
  for (let position = 0; position < 3; position++) {
    await h.saveAt(position, position + 1)
    const rows = await h.rows()
    assert.deepEqual(
      rows.slice(0, position).map((r) => r.digest),
      digests
    )
    digests.push(rows[position].digest)
    const bits = '1'.repeat(position + 1) + '0'.repeat(2 - position)
    const boundary = await h.sealQueue(
      bits,
      position < 2 ? 'restart' : 'retire'
    )
    assert.equal(boundary.bits, bits)
    await assert.rejects(h.beginAt(0, 20 + position), /open queue/)
    if (position < 2) {
      const oldSender = h.sender,
        oldDocument = h.document
      h.restart()
      assert.equal(
        (await h.readBoundary(boundary.boundary)).digest,
        boundary.digest
      )
      h.replaceDocument(position + 1)
      const adopted = await h.adopt(boundary)
      assert.equal(adopted.adopted.document, h.document)
      assert.equal(adopted.owner.document, oldDocument)
      assert.equal((await h.adopt(boundary)).digest, boundary.digest)
      await assert.rejects(
        h.adopt(boundary, {}, oldSender),
        /boundary changed|elsewhere/
      )
    } else {
      h.replaceDocument(3)
      const adopted = await h.adopt(boundary)
      assert.equal(adopted.purpose, 'retire')
      await assert.rejects(h.beginAt(0, 99), /open queue/)
    }
  }
  assert.deepEqual(
    (await h.rows()).map((r) => r.digest),
    digests
  )
  assert.equal(h.calls.length, 3)
  assert.equal(
    h.items.length,
    3,
    'no archive deletion or upload is part of adoption'
  )
  assert.ok((await h.journal.page()).every((r) => r.state === 'released'))
})

test('retained interrupted bytes remain unresolved across adoption and a separate successful retry', async () => {
  const h = await boundaryHarness(2)
  await h.beginAt(0, 1)
  const copy = await h.send(h.request('3'.repeat(32), { position: 0 }))
  const request = h.bound(copy, 'retain_retry', {
    reason: 'interrupted',
    recoveryDigest: 'd'.repeat(64),
  })
  await assert.rejects(h.send(request), /not safely isolated/)
  h.items[0].state = 'interrupted'
  await assert.rejects(
    h.send({ ...request, reason: 'missing' }),
    /not safely isolated/
  )
  await assert.rejects(
    h.send(request, { ...h.sender, tab: { id: 9 } }),
    /owner changed/
  )
  const retained = await h.send(request)
  assert.equal(retained.state, 'retry')
  assert.equal(
    h.load('serviceWorker/CustodyJournal.ts').hasLocalHandoff(retained.state),
    false
  )
  assert.equal((await h.send({ msg: 'ppbd_custody_pending' })).length, 0)
  await assert.rejects(h.finishAt(1, 'complete'), /lacks custody/)
  const failed = await h.finishAt(1, 'browser-save-failed')
  assert.equal(failed.state, 'unresolved')
  assert.equal(failed.copies[copy.copy].recovery, request.recoveryDigest)
  const boundary = await h.sealQueue('00')
  h.restart()
  h.replaceDocument(1)
  await h.adopt(boundary)
  await h.saveAt(0, 2)
  assert.equal(h.items.length, 2)
  assert.equal(
    h.items[0].filename,
    '/downloads/' + h.protocol.copyPath(copy.intent)
  )
  assert.notEqual(h.items[0].filename, h.items[1].filename)
  assert.equal((await h.journal.read(copy.copy)).state, 'retry')
  assert.equal(
    (await h.rows()).find((x) => x.attempt === failed.attempt).digest,
    failed.digest
  )
  await h.sealQueue('10')
})

test('recovery acknowledgement is single-use, survives worker restart and never reissues a save', async () => {
  const h = harness()
  const row = await h.send(h.request())
  h.items[0].state = 'interrupted'
  await h.send(h.bound(row, 'reconcile'))
  const request = h.bound(row, 'retain_retry', {
    reason: 'interrupted',
    recoveryDigest: 'e'.repeat(64),
  })
  // Reconcile writes once, then the strict acknowledgement transaction aborts.
  h.abortWrite = h.writes + 2
  await assert.rejects(h.send(request), /abort|transaction failed/i)
  assert.equal((await h.journal.read(row.copy)).state, 'unresolved')
  h.abortWrite = undefined
  const committed = await h.send(request)
  h.restart()
  assert.deepEqual(
    structuredClone(await h.send(h.bound(row, 'read'))),
    structuredClone(committed)
  )
  assert.equal((await h.send(request)).recoveryDigest, request.recoveryDigest)
  await assert.rejects(
    h.send({ ...request, recoveryDigest: 'f'.repeat(64) }),
    /obligation changed/
  )
  await h.send(h.request())
  assert.equal(h.calls.length, 1)
  assert.equal((await h.send(h.bound(row, 'reconcile'))).state, 'retry')
  assert.equal((await h.send({ msg: 'ppbd_custody_pending' })).length, 0)
})

test('a full 10000-position boundary uses bounded records and preserves exact bits and outcomes', async () => {
  const h = await boundaryHarness(10000)
  const db = await h.journal.open()
  const owner = {
    tab: h.sender.tab.id,
    browserDocument: h.sender.documentId,
    document: h.document,
  }
  // Seed valid prior terminal records in one transaction; sealing, validation,
  // hashing and adoption below use the actual production implementation.
  const outcomes = []
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['attempts', 'positions'], 'readwrite', {
      durability: 'strict',
    })
    tx.oncomplete = resolve
    tx.onabort = tx.onerror = () => reject(tx.error)
    for (let position = 0; position < 9999; position++) {
      const identity = { ...h.position(), position }
      const attempt = (position + 1).toString(16).padStart(32, '0')
      const row = {
        schema: 1,
        attempt,
        identity,
        owner,
        diagnostic: 'seed-' + position,
        state: 'history-only',
        reason: 'duplicate',
        copies: {},
      }
      row.digest = h.protocol.custodyDigest(row)
      tx.objectStore('attempts').add(row)
      tx.objectStore('positions').add({
        key: `${h.queue.queue}:${position}`,
        identity,
        latest: attempt,
        attempts: 1,
      })
      outcomes.push([position, row.digest])
    }
  })
  const bits = '1'.repeat(9999) + '0'
  const boundary = await h.sealQueue(bits)
  let digest = h.protocol.custodyDigest({
    schema: 1,
    queue: h.queue.queue,
    positions: outcomes.length,
  })
  for (const [position, outcome] of outcomes)
    digest = h.protocol.custodyDigest({ previous: digest, position, outcome })
  assert.equal(boundary.outcomes, digest)
  assert.equal(boundary.bits, bits)
  assert.ok(Buffer.byteLength(JSON.stringify(boundary)) < 16384)
  h.replaceDocument(1)
  await assert.rejects(
    h.adopt(boundary, { bits: '0' + '1'.repeat(9999) }),
    /changed/
  )
  assert.equal((await h.adopt(boundary)).bits, bits)
})

test('same-count bitmap corruption, preparation drift, competing successor and stale boundaries cannot reopen a queue', async () => {
  const h = await boundaryHarness(2)
  await h.saveAt(0, 1)
  const boundary = await h.sealQueue('10')
  h.replaceDocument(1)
  for (const change of [
    { bits: '01' },
    { digest: 'f'.repeat(64) },
    { preparation: 'c'.repeat(64) },
  ])
    await assert.rejects(h.adopt(boundary, change), /changed/)
  assert.equal((await h.readBoundary(boundary.boundary)).adopted, undefined)
  await h.adopt(boundary)
  const successor = h.sender
  await h.sealQueue('10')
  await assert.rejects(h.adopt(boundary), /resealed/)
  h.replaceDocument(2)
  await assert.rejects(h.adopt(boundary), /elsewhere|resealed/)
  assert.equal(
    (await h.readBoundary(boundary.boundary)).adopted.browserDocument,
    successor.documentId
  )
  assert.equal(h.calls.length, 1)
})

test('pending attempts, missing outcomes and unhanded copies prevent boundary publication', async () => {
  for (const condition of [
    'attempt',
    'missing-outcome',
    'saving',
    'acknowledged',
  ]) {
    const h = await boundaryHarness(2)
    const id = h.boundary()
    if (condition !== 'missing-outcome') await h.beginAt(0, 1)
    if (condition === 'saving' || condition === 'acknowledged') {
      const row = await h.send(h.request('3'.repeat(32), { position: 0 }))
      if (condition === 'acknowledged') {
        h.complete()
        await h.send(h.bound(row, 'reconcile'))
        await h.send(
          h.bound(row, 'acknowledge', { readyDigest: 'b'.repeat(64) })
        )
        await h.finishAt(1, 'complete')
      }
    }
    await assert.rejects(
      h.sealQueue(condition === 'missing-outcome' ? '10' : '00', 'restart', id),
      /pending|lacks outcome/
    )
    assert.equal(await h.readBoundary(id), null)
    assert.equal(
      (await h.rows()).length,
      condition === 'missing-outcome' ? 0 : 1
    )
  }
})

test('lost boundary reply is recovered by its exact read and failed commit leaves the queue open', async () => {
  const h = await boundaryHarness(2)
  await h.beginAt(0, 1)
  await h.finishAt(1, 'duplicate')
  const failed = h.boundary()
  h.abortFrom = h.writes + 1
  await assert.rejects(
    h.sealQueue('10', 'restart', failed),
    /abort|transaction failed/i
  )
  h.abortFrom = undefined
  assert.equal(await h.readBoundary(failed), null)
  const id = h.boundary()
  await assert.rejects(
    (async () => {
      await h.sealQueue('10', 'restart', id)
      throw new Error('lost reply')
    })(),
    /lost reply/
  )
  const retained = await h.readBoundary(id)
  assert.equal(retained.bits, '10')
  assert.equal((await h.sealQueue('10', 'restart', id)).digest, retained.digest)
  await assert.rejects(h.sealQueue('01', 'restart', id), /collision/)
})

test('sealed queues reject a new copy and boundary retention has an explicit budget', async () => {
  const h = await boundaryHarness(1)
  const limit = h.load('download/QueueOutcomeProtocol.ts').boundaryLimits
    .records
  for (let n = 1; n <= limit; n++) {
    const boundary = await h.sealQueue('0')
    if (n === 1)
      await assert.rejects(
        h.send(h.request('3'.repeat(32), { position: 0 })),
        /sealed queue/
      )
    h.replaceDocument(n)
    await h.adopt(boundary)
  }
  await assert.rejects(h.sealQueue('0'), /budget exhausted/)
  assert.equal(h.calls.length, 0)
})

test('custody database upgrade preserves existing v2 copies and queue ownership', async () => {
  const h = harness()
  const identity = h
    .load('download/QueueOutcomeProtocol.ts')
    .outcomeQueue(101, 'a'.repeat(64), 80)
  const owner = {
    tab: h.sender.tab.id,
    browserDocument: h.sender.documentId,
    document: '123-456:7',
  }
  const request = h.request()
  const row = {
    copy: request.intent.copy,
    intent: request.intent,
    intentDigest: h.protocol.custodyDigest(request.intent),
    owner: {
      ...owner,
      id: '100_p2',
      diagnostic: request.diagnostic,
      noReply: false,
      blobURL: request.blobURL,
    },
    state: 'reserved',
  }
  const queue = { queue: identity.queue, identity, owner, closed: false }
  await new Promise((resolve, reject) => {
    const opened = h.factory.open('PPBDLocalCustody', 2)
    opened.onupgradeneeded = () => {
      const db = opened.result
      const copies = db.createObjectStore('copies', { keyPath: 'copy' })
      copies.createIndex('state', 'state')
      copies.createIndex('attempt', [
        'owner.browserDocument',
        'owner.document',
        'owner.diagnostic',
      ])
      db.createObjectStore('queues', { keyPath: 'queue' })
      db.createObjectStore('positions', { keyPath: 'key' })
      const attempts = db.createObjectStore('attempts', { keyPath: 'attempt' })
      attempts.createIndex('queue', ['identity.queue', 'attempt'], {
        unique: true,
      })
      attempts.createIndex(
        'owner',
        ['owner.browserDocument', 'owner.document', 'diagnostic'],
        { unique: true }
      )
    }
    opened.onerror = () => reject(opened.error)
    opened.onsuccess = () => {
      const db = opened.result,
        tx = db.transaction(['copies', 'queues'], 'readwrite', {
          durability: 'strict',
        })
      tx.objectStore('copies').add(row)
      tx.objectStore('queues').add(queue)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onabort = () => reject(tx.error)
    }
  })
  assert.deepEqual(
    structuredClone(await h.journal.read(row.copy)),
    structuredClone(row)
  )
  assert.deepEqual(
    structuredClone(
      await h.send({
        msg: 'ppbd_custody_queue',
        identity,
        document: owner.document,
      })
    ),
    structuredClone(queue)
  )
  assert.equal(
    await h.send({
      msg: 'ppbd_custody_boundary_read',
      boundary: 'f'.repeat(32),
    }),
    null
  )
  assert.equal(h.calls.length, 0)
})

test('pending native attempt survives worker replacement before any GET or save', async () => {
  const h = await outcomeHarness()
  const before = await h.begin()
  assert.equal(before.state, 'pending')
  assert.equal(h.calls.length, 0)
  h.restart()
  const rows = await h.rows()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].digest, before.digest)
  assert.equal((await h.begin()).digest, before.digest)
  await assert.rejects(h.begin(2), /requires reconciliation/)
  assert.equal(h.calls.length, 0)
  assert.ok(h.strict.every((value) => value === 'strict'))
})

test('saved outcome needs host custody, retains repeated originals and sidecars, and is immutable', async () => {
  const h = await outcomeHarness()
  await h.begin()
  await assert.rejects(h.finish('complete'), /lacks custody/)
  const first = await h.send(h.request())
  h.complete()
  await h.send(h.bound(first, 'reconcile'))
  await assert.rejects(h.finish('complete'), /lacks custody/)
  await h.send(h.bound(first, 'acknowledge', { readyDigest: 'b'.repeat(64) }))
  await h.seal('4'.repeat(32))
  await h.seal('5'.repeat(32), {
    kind: 'auxiliary',
    archive_key: 'pixiv/work-meta.json',
  })
  const saved = await h.finish('complete')
  assert.equal(saved.state, 'saved')
  assert.equal(Object.keys(saved.copies).length, 3)
  assert.equal(
    Object.values(saved.copies).filter((copy) => copy.kind === 'original')
      .length,
    2
  )
  assert.equal((await h.finish('complete')).digest, saved.digest)
  await assert.rejects(h.finish('duplicate'), /already committed/)
  await assert.rejects(
    h.send(h.request('6'.repeat(32))),
    /attempt changed or completed/
  )
  assert.equal(h.calls.length, 3)
  h.restart()
  assert.equal((await h.rows())[0].digest, saved.digest)
  assert.equal((await h.send(h.request())).state, 'acknowledged')
  assert.equal(h.calls.length, 3)
})

for (const [reason, expected] of [
  ['duplicate', 'history-only'],
  ['404', 'unresolved'],
  ['cached404', 'unresolved'],
  ['500', 'unresolved'],
  ['size', 'filtered'],
  ['color', 'filtered'],
  ['widthHeight', 'filtered'],
  ['excludedType', 'filtered'],
  ['user-cancelled', 'cancelled'],
  ['download-failed', 'unresolved'],
  ['browser-save-failed', 'unresolved'],
])
  test('native outcome preserves distinct meaning: ' + reason, async () => {
    const h = await outcomeHarness()
    await h.begin()
    const row = await h.finish(reason)
    assert.equal(row.state, expected)
    assert.equal(row.reason, reason)
    assert.equal(Object.keys(row.copies).length, 0)
    assert.equal(h.calls.length, 0)
  })

test('wrong position, page or version cannot receive a copy or rebind an existing position', async () => {
  for (const change of [
    { position: 8 },
    { page: 3 },
    { version: 'f'.repeat(64) },
  ]) {
    const h = await outcomeHarness()
    await h.begin()
    await assert.rejects(
      h.send(h.request('3'.repeat(32), change)),
      /attempt changed/
    )
    assert.equal(h.calls.length, 0)
    assert.equal((await h.rows())[0].state, 'pending')
  }
  const h = await outcomeHarness()
  await h.begin()
  await h.finish('download-failed')
  await assert.rejects(
    h.begin(2, { version: 'f'.repeat(64) }),
    /position changed/
  )
  await assert.rejects(h.begin(2, { work: '101' }), /position changed/)
  await assert.rejects(
    h.begin(2, { position: h.queue.total }),
    /outside open queue/
  )
})

test('new document cannot adopt an outcome queue or commit old results', async () => {
  const h = await outcomeHarness()
  await h.begin()
  const replacement = { ...h.sender, documentId: 'F'.repeat(32) }
  await assert.rejects(
    h.send(
      { msg: 'ppbd_custody_queue', identity: h.queue, document: '123-456:7' },
      replacement
    ),
    /owner changed/
  )
  await assert.rejects(
    h.send(
      {
        msg: 'ppbd_custody_outcome',
        attempt: '1'.padStart(32, '0'),
        reason: 'duplicate',
        document: '123-456:7',
      },
      replacement
    ),
    /owner changed/
  )
  assert.equal((await h.rows())[0].state, 'pending')
})

test('failed outcome commit keeps the durable pending obligation and all acknowledged bytes', async () => {
  const h = await outcomeHarness()
  await h.begin()
  const copy = await h.seal()
  h.abortWrite = h.writes + 1
  await assert.rejects(h.finish('complete'), /transaction (?:aborted|failed)/)
  assert.equal((await h.rows())[0].state, 'pending')
  assert.equal((await h.journal.read(copy.copy)).readyDigest, copy.readyDigest)
  assert.equal(h.calls.length, 1)
})

test('uncertain save is retained separately before a bounded controlled retry', async () => {
  const h = await outcomeHarness()
  await h.begin()
  const copy = await h.send(h.request())
  await assert.rejects(h.finish('duplicate'), /outstanding copies/)
  const unresolved = await h.finish('browser-save-failed')
  assert.equal(unresolved.state, 'unresolved')
  assert.equal(unresolved.copies[copy.copy].state, 'saving')
  for (let n = 2; n <= 8; n++) {
    await h.begin(n)
    await h.finish('download-failed', n)
  }
  await assert.rejects(h.begin(9), /retry budget exhausted/)
  assert.equal((await h.rows()).length, 8)
  assert.equal((await h.journal.read(copy.copy)).state, 'saving')
})

test('outcome pages are bounded and resume without losing the last pending record', async () => {
  const h = await outcomeHarness()
  for (let n = 1; n <= 65; n++) {
    await h.begin(n, { position: n - 1 })
    if (n < 65) await h.finish('duplicate', n)
  }
  const first = await h.rows()
  assert.equal(first.length, 64)
  const next = await h.rows(first.at(-1).attempt)
  assert.equal(next.length, 1)
  assert.equal(next[0].identity.position, 64)
  assert.equal(next[0].state, 'pending')
  assert.equal((await h.rows(next[0].attempt)).length, 0)
})

test('more than one block of retained handoffs does not exhaust the unsettled-copy budget', async () => {
  const h = harness()
  const template = await h.send(h.request())
  h.complete()
  await h.send(h.bound(template, 'reconcile'))
  await h.send(
    h.bound(template, 'acknowledge', { readyDigest: 'a'.repeat(64) })
  )
  for (let n = 1; n <= 501; n++) {
    const intent = h.protocol.copyIntent(
      n.toString(16).padStart(32, '0'),
      h.identity
    )
    await h.journal.reserve({
      copy: intent.copy,
      intent,
      intentDigest: h.protocol.custodyDigest(intent),
      owner: template.owner,
      state: 'reserved',
    })
    const acknowledged = await h.journal.update(intent.copy, (row) => ({
      ...row,
      state: 'acknowledged',
      downloadId: n + 1,
      readyDigest: 'a'.repeat(64),
    }))
    await h.release(acknowledged)
  }
  assert.equal((await h.send(h.request('f'.repeat(32)))).state, 'saving')
  assert.equal(h.calls.length, 2)
  assert.equal((await h.journal.read(template.copy)).state, 'acknowledged')
  const pending = await h.send({ msg: 'ppbd_custody_pending' })
  assert.deepEqual(structuredClone(pending.map((row) => row.copy)), [
    template.copy,
    'f'.repeat(32),
  ])
})

test('actual native outcome client binds a version before work and observes committed worker results', async () => {
  const h = harness()
  const result = {
    id: '100_p2',
    idNum: 100,
    type: 0,
    original: 'synthetic-original',
    ext: 'png',
    uploadDate: 'synthetic-date',
  }
  const store = { result: [result] }
  h.addDependency('../store/Store', { store })
  h.addDependency('../setting/Settings', {
    settings: { imageSize: 'original' },
  })
  h.addDependency('./AutomationCommandBindings', {
    getAutomationQueueIdentity: () => '123-456:7',
  })
  h.browser.runtime.sendMessage = (message) => h.send(message)
  const native = h.load('download/NativeOutcomes.ts').nativeOutcomes
  assert.throws(() => native.capture(0, result, () => true), /not bound/)
  await native.arm(
    {
      taskId: 101,
      digest: 'a'.repeat(64),
      total: 1,
      completed: 0,
      queueIdentity: '123-456:7',
    },
    () => true
  )
  const attempt = native.capture(0, result, () => true)
  await attempt.begin('task-1')
  assert.equal(native.snapshot().pendingWrites, 0)
  const copy = await h.send(h.request('3'.repeat(32), attempt.identity))
  h.complete()
  await h.send(h.bound(copy, 'reconcile'))
  await h.send(h.bound(copy, 'acknowledge', { readyDigest: 'b'.repeat(64) }))
  const saved = await attempt.finish('complete')
  assert.equal(saved.state, 'saved')
  assert.equal((await attempt.finish('complete')).digest, saved.digest)
  assert.equal(h.calls.length, 1)
  const page = await h.send({
    msg: 'ppbd_custody_outcomes',
    queue: native.snapshot().queue,
  })
  assert.equal(page[0].identity.version, attempt.identity.version)
})

/** 实际生产者、worker 和严格事务相连；主机确认是显式的离线替身，不宣称文件封存。 */
async function producerHarness() {
  const h = harness()
  h.created = []
  h.revoked = []
  h.reads = 0
  h.now = 0
  h.context.performance = { now: () => h.now }
  h.context.URL = {
    createObjectURL(blob) {
      h.created.push(blob)
      return 'blob:https://www.pixiv.net/copy-' + h.created.length
    },
    revokeObjectURL: (value) => h.revoked.push(value),
  }
  h.context.window.setTimeout = (fn, ms) => {
    if (ms === 1000)
      return setTimeout(() => {
        h.now += ms
        fn()
      }, 0)
    if (h.timeOutReads && ms === 5000)
      return setTimeout(() => {
        h.now += ms
        fn()
      }, 0)
    return setTimeout(fn, ms)
  }
  h.result = {
    id: '100_p2',
    idNum: 100,
    type: 0,
    original: 'synthetic-original',
    ext: 'png',
    uploadDate: 'synthetic-date',
  }
  h.addDependency('../store/Store', { store: { result: [h.result] } })
  h.addDependency('../setting/Settings', {
    settings: { imageSize: 'original' },
  })
  h.addDependency('./AutomationCommandBindings', {
    getAutomationQueueIdentity: () => '123-456:7',
  })
  h.browser.runtime.sendMessage = async (message) => {
    if (message.msg === 'ppbd_custody_read') {
      h.reads++
      await h.beforeRead?.(message)
    }
    const row = await h.send(message)
    if (message.msg === 'ppbd_custody_save') await h.afterSave?.(row)
    return row
  }
  h.native = h.load('download/NativeOutcomes.ts').nativeOutcomes
  await h.native.arm(
    {
      taskId: 101,
      digest: 'a'.repeat(64),
      total: 1,
      completed: 0,
      queueIdentity: '123-456:7',
    },
    () => true
  )
  h.current = true
  h.attempt = h.native.capture(0, h.result, () => h.current)
  await h.attempt.begin('task-1')
  h.ack = async (copy) => {
    const row = await h.journal.read(copy)
    const item = h.items.find((value) => value.id === row.downloadId)
    Object.assign(item, {
      state: 'complete',
      bytesReceived: row.intent.identity.bytes,
      totalBytes: row.intent.identity.bytes,
    })
    await h.send(h.bound(row, 'reconcile'))
    return h.send(h.bound(row, 'acknowledge', { readyDigest: 'b'.repeat(64) }))
  }
  h.beforeRead = (message) => h.ack(message.copy)
  h.save = (text = 'abc', kind = 'original') =>
    h.attempt.save(new Blob([text]), 'pixiv/synthetic/shared.png', kind)
  return h
}

test('actual producers retain identical, different and sidecar copies under one intended archive key', async () => {
  const h = await producerHarness()
  const rows = []
  for (const [text, kind] of [
    ['abc', 'original'],
    ['abc', 'original'],
    ['different', 'original'],
    ['meta', 'auxiliary'],
  ])
    rows.push(await h.save(text, kind))
  assert.equal(new Set(rows.map((row) => row.copy)).size, 4)
  assert.equal(new Set(h.calls.map((call) => call.filename)).size, 4)
  assert.ok(
    h.calls.every((call) => call.conflictAction === 'uniquify' && !call.saveAs)
  )
  assert.equal(rows[0].intent.identity.sha256, rows[1].intent.identity.sha256)
  assert.notEqual(
    rows[0].intent.identity.sha256,
    rows[2].intent.identity.sha256
  )
  assert.equal(rows[3].intent.identity.kind, 'auxiliary')
  const outcome = await h.attempt.finish('complete')
  assert.equal(outcome.state, 'saved')
  assert.equal(Object.keys(outcome.copies).length, 4)
  assert.equal(h.revoked.length, 4)
  assert.equal(h.native.snapshot().pendingWrites, 0)
  assert.equal(h.native.snapshot().failed, false)
})

test('a lost notification is recovered by reading the committed handoff without a second save', async () => {
  const h = await producerHarness()
  h.deliveryError = true
  h.beforeRead = async (message) => {
    await assert.rejects(h.ack(message.copy), /lost delivery/)
  }
  assert.equal((await h.save()).state, 'acknowledged')
  assert.equal(h.calls.length, 1)
  assert.equal(h.messages.length, 0)
  assert.equal(h.reads, 1)
})

test('host release requires committed acknowledgement, exact digest and owner without changing native success', async () => {
  const h = await outcomeHarness()
  await h.begin()
  const saving = await h.send(h.request())
  await assert.rejects(
    h.send(h.bound(saving, 'release', { handoffDigest: 'a'.repeat(64) })),
    /missing committed handoff/
  )
  h.complete()
  await h.send(h.bound(saving, 'reconcile'))
  await assert.rejects(
    h.send(h.bound(saving, 'release', { handoffDigest: 'a'.repeat(64) })),
    /missing committed handoff/
  )
  const ack = await h.send(
    h.bound(saving, 'acknowledge', { readyDigest: 'b'.repeat(64) })
  )
  await assert.rejects(
    h.send(h.bound(ack, 'release', { handoffDigest: 'a'.repeat(64) })),
    /release changed/
  )
  const record = h.load('serviceWorker/CustodyJournal.ts').handoffRecord(ack)
  assert.deepEqual(structuredClone(record), {
    schema: 1,
    copy: ack.copy,
    intent_sha256: ack.intentDigest,
    ready_sha256: ack.readyDigest,
    download_id: ack.downloadId,
    owner: {
      tab: 3,
      browserDocument: h.sender.documentId,
      document: ack.owner.document,
    },
  })
  const request = h.bound(ack, 'release', {
    handoffDigest: h.protocol.custodyDigest(record),
  })
  await assert.rejects(
    h.send(request, { ...h.sender, documentId: 'e'.repeat(32) }),
    /owner changed/
  )
  const released = await h.send(request)
  assert.equal(released.state, 'released')
  assert.equal(
    (
      await h.send(
        h.bound(released, 'acknowledge', { readyDigest: ack.readyDigest })
      )
    ).state,
    'released'
  )
  const saved = await h.finish('complete')
  assert.equal(saved.state, 'saved')
  assert.equal(saved.copies[released.copy].state, 'released')
  h.items.length = 0 // The archive may now hold the bytes outside browser history.
  h.restart()
  assert.equal((await h.send(request)).handoffDigest, released.handoffDigest)
  assert.equal((await h.send(h.bound(released, 'reconcile'))).state, 'released')
  assert.equal((await h.send({ msg: 'ppbd_custody_pending' })).length, 0)
  assert.equal((await h.journal.page()).length, 1)
  assert.equal(h.calls.length, 1)
})

test('failed release commit retains acknowledgement and lost successful reply is recovered by a read', async () => {
  const h = await outcomeHarness()
  await h.begin()
  const ack = await h.seal()
  h.abortWrite = h.writes + 1
  await assert.rejects(h.release(ack), /aborted/)
  assert.equal((await h.journal.read(ack.copy)).state, 'acknowledged')
  assert.equal((await h.send({ msg: 'ppbd_custody_pending' })).length, 1)
  const released = await h.release(ack)
  h.restart()
  assert.equal(
    (await h.send(h.bound(ack, 'read'))).handoffDigest,
    released.handoffDigest
  )
  assert.equal((await h.finish('complete')).state, 'saved')
  assert.equal(h.calls.length, 1)
})

test('producer may observe archive eligibility before its next read without waiting on archive completion', async () => {
  const h = await producerHarness()
  h.beforeRead = async (message) => h.release(await h.ack(message.copy))
  const row = await h.save()
  assert.equal(row.state, 'released')
  assert.equal(h.calls.length, 1)
  assert.equal(h.revoked.length, 1)
  assert.equal((await h.attempt.finish('complete')).state, 'saved')
  assert.equal(h.native.snapshot().pendingWrites, 0)
})

test('pending cursor returns bounded sorted states and skips retained history without losing later or earlier copies', async () => {
  const h = harness()
  const template = await h.send(h.request())
  for (let n = 1; n <= 130; n++) {
    const intent = h.protocol.copyIntent(
      n.toString(16).padStart(32, '0'),
      h.identity
    )
    await h.journal.reserve({
      copy: intent.copy,
      intent,
      intentDigest: h.protocol.custodyDigest(intent),
      owner: template.owner,
      state: 'reserved',
    })
    if (n % 3 === 0)
      await h.journal.update(intent.copy, (row) => ({
        ...row,
        state: 'complete',
        downloadId: n + 1,
      }))
  }
  const first = await h.send({ msg: 'ppbd_custody_pending' })
  const second = await h.send({
    msg: 'ppbd_custody_pending',
    after: first.at(-1).copy,
  })
  const third = await h.send({
    msg: 'ppbd_custody_pending',
    after: second.at(-1).copy,
  })
  assert.deepEqual([first.length, second.length, third.length], [64, 64, 3])
  const all = [...first, ...second, ...third].map((row) => row.copy)
  assert.equal(new Set(all).size, 131)
  assert.deepEqual([...all].sort(), all)
  const between = '00000000000000000000000000000000'
  assert.equal(
    (await h.send({ msg: 'ppbd_custody_pending', after: between }))[0].copy,
    all[0]
  )
  assert.equal(
    (await h.send({ msg: 'ppbd_custody_pending', after: 'f'.repeat(32) }))
      .length,
    0
  )
  await assert.rejects(
    h.send({ msg: 'ppbd_custody_pending', after: 'invalid' }),
    /cursor/
  )
})

test('browser completion alone leaves the producer and native writes pending until host acknowledgement', async () => {
  const h = await producerHarness()
  let reached
  const observed = new Promise((resolve) => {
    reached = resolve
  })
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  h.beforeRead = async (message) => {
    h.complete()
    const row = await h.journal.read(message.copy)
    await h.send(h.bound(row, 'reconcile'))
    reached()
    await gate
    return h.ack(message.copy)
  }
  let finished = false
  const pending = h.save().then((row) => {
    finished = true
    return row
  })
  await observed
  assert.equal(finished, false)
  assert.equal(h.native.snapshot().pendingWrites, 1)
  assert.throws(() => h.attempt.finish('complete'), /handoff still pending/)
  assert.equal(h.revoked.length, 0)
  release()
  await pending
  assert.equal(h.native.snapshot().pendingWrites, 0)
})

for (const failure of [
  'lost-save-reply',
  'wrong-version',
  'owner-replaced',
  'wrong-receipt',
]) {
  test(
    'uncertain producer preserves bytes and pending obligation without replay: ' +
      failure,
    async () => {
      const h = await producerHarness()
      if (failure === 'lost-save-reply')
        h.afterSave = () => {
          throw new Error('lost acknowledgement')
        }
      if (failure === 'wrong-version')
        h.afterSave = () => {
          h.result.original = 'changed'
        }
      if (failure === 'owner-replaced')
        h.afterSave = () => {
          h.current = false
        }
      if (failure === 'wrong-receipt')
        h.beforeRead = async (message) => {
          const row = await h.journal.read(message.copy)
          h.items[0].filename += '.unexpected'
          await h.send(h.bound(row, 'reconcile'))
        }
      await assert.rejects(h.save())
      assert.equal(h.calls.length, 1)
      assert.equal(h.revoked.length, 0)
      assert.equal(h.native.snapshot().failed, true)
      const outcomes = await h.send({
        msg: 'ppbd_custody_outcomes',
        queue: h.attempt.identity.queue,
      })
      assert.equal(outcomes[0].state, 'pending')
      assert.equal((await h.journal.page()).length, 1)
    }
  )
}

for (const failures of [2, 3]) {
  test(
    'transient producer reads have one explicit budget: ' + failures,
    async () => {
      const h = await producerHarness()
      h.beforeRead = async (message) => {
        if (h.reads <= failures)
          throw new Error(
            'Could not establish connection. Receiving end does not exist.'
          )
        return h.ack(message.copy)
      }
      if (failures === 2) assert.equal((await h.save()).state, 'acknowledged')
      else await assert.rejects(h.save(), /Receiving end/)
      assert.equal(h.calls.length, 1)
      assert.equal(h.reads, 3)
    }
  )
}

test('lost ownership read errors fail immediately and never borrow transient retries', async () => {
  const h = await producerHarness()
  h.beforeRead = () => {
    throw new Error('Local custody: copy owner changed')
  }
  await assert.rejects(h.save(), /copy owner changed/)
  assert.equal(h.reads, 1)
  assert.equal(h.calls.length, 1)
})

test('never-ending reads exhaust the bounded timeout budget without resending a save', async () => {
  const h = await producerHarness()
  h.timeOutReads = true
  h.beforeRead = () => new Promise(() => {})
  await assert.rejects(h.save(), /read timed out/)
  assert.equal(h.reads, 3)
  assert.equal(h.calls.length, 1)
  assert.equal(h.revoked.length, 0)
})

test('continued readable but unacknowledged handoff exhausts its own budget and preserves the copy', async () => {
  const h = await producerHarness()
  h.beforeRead = undefined
  await assert.rejects(h.save(), /handoff budget exhausted/)
  assert.equal(h.reads, 180)
  assert.equal(h.calls.length, 1)
  assert.equal(h.revoked.length, 0)
  assert.equal((await h.journal.page())[0].state, 'saving')
})

test('per-attempt producer copy bound survives completed handoffs and refuses an extra browser command', async () => {
  const h = await producerHarness()
  for (let n = 0; n < 32; n++) await h.save()
  await assert.rejects(h.save(), /copy budget exhausted/)
  assert.equal(h.calls.length, 32)
  assert.equal(h.created.length, 32)
})

test('the full payload hash is included in native readiness before any browser command', async () => {
  const h = await producerHarness()
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const blob = { size: 3, slice: () => ({ arrayBuffer: () => gate }) }
  const pending = h.attempt.save(blob, 'pixiv/synthetic/hash.png', 'original')
  await Promise.resolve()
  assert.equal(h.native.snapshot().pendingWrites, 1)
  assert.equal(h.calls.length, 0)
  assert.throws(() => h.attempt.finish('complete'), /handoff still pending/)
  h.current = false
  release(new Uint8Array([1, 2, 3]).buffer)
  await assert.rejects(pending, /ownership changed/)
  assert.equal(h.calls.length, 0)
  assert.equal(h.created.length, 0)
})

test('failed copy intent persistence leaves the native obligation and issues no browser save', async () => {
  const h = await producerHarness()
  h.abortFrom = h.writes + 1
  await assert.rejects(h.save())
  assert.equal(h.calls.length, 0)
  const rows = await h.send({
    msg: 'ppbd_custody_outcomes',
    queue: h.attempt.identity.queue,
  })
  assert.equal(rows[0].state, 'pending')
  assert.equal(h.native.snapshot().failed, true)
})

test('import commitment invalidates pending restoration and rejects retained native task', async () => {
  const h = lifecycleHarness({ nativeStorage: true })
  const f = h.newDocument(1)
  await f.initialize()
  const r = f.resume
  r.restorePending = true
  const generation = r.restoreGeneration
  assert.equal(r.prepareImportReplacement(), true)
  assert.equal(r.restoreGeneration, generation + 1)
  assert.equal(r.restorePending, false)
  await f.initialize(true)
  assert.ok(await r.getSavedTaskStatus())
  assert.equal(r.prepareImportReplacement(), false)
  f.db.db.close()
})

test('import commitment refuses pending persistence operations', async () => {
  const h = lifecycleHarness({ nativeStorage: true })
  const f = h.newDocument(1)
  await f.initialize()
  const r = f.resume
  r.pendingPersistenceOperations++
  assert.equal(r.writesSettled, false)
  assert.equal(r.prepareImportReplacement(), false)
  r.pendingPersistenceOperations--
  assert.equal(r.prepareImportReplacement(), true)
  f.db.db.close()
})

test('import waits for actual delayed ordinary checkpoint cleanup', async () => {
  const h = lifecycleHarness({ nativeStorage: true })
  const f = h.newDocument(1)
  await f.initialize(true)
  const r = f.resume
  r.legacyCleanupAllowed = () => true
  const original = f.db.deleteMany.bind(f.db)
  let release, entered
  const started = new Promise(resolve => { entered = resolve })
  f.db.deleteMany = async (...args) => {
    entered()
    await new Promise(resolve => { release = resolve })
    return original(...args)
  }
  const cleanup = f.listeners.get('downloadComplete').map(fn => fn())
  await started
  assert.equal(r.writesSettled, false)
  assert.equal(r.prepareImportReplacement(), false)
  assert.ok(await r.getSavedTaskStatus())
  release()
  await Promise.all(cleanup)
  assert.equal(await r.getSavedTaskStatus(), null)
  assert.equal(r.prepareImportReplacement(), true)
  f.db.db.close()
})

test('import waits for actual save before shared generation read completes', async () => {
  const h = lifecycleHarness({ nativeStorage: true })
  const f = h.newDocument(1)
  await f.initialize()
  const r = f.resume
  r.legacyCleanupAllowed = () => true
  h.store.URLWhenCrawlStart = 'https://www.pixiv.net/en/users/1'
  h.store.crawlCompleteTime = new Date()
  f.downloadStates.replace([-1,-1,-1])
  const original = f.db.get.bind(f.db)
  let release, entered
  const started = new Promise(resolve => { entered = resolve })
  f.db.get = async (...args) => {
    if (args[0] === 'resumeControl' && !release) {
      entered()
      await new Promise(resolve => { release = resolve })
    }
    return original(...args)
  }
  const saving = r.saveData()
  await started
  assert.equal(r.writesSettled, false)
  assert.equal(r.prepareImportReplacement(), false)
  release()
  await saving
  assert.ok(await r.getSavedTaskStatus())
  assert.equal(r.prepareImportReplacement(), false)
  f.db.db.close()
})
