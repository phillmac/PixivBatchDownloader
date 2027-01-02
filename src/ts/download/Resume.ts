import { EVT } from '../EVT'
import { log } from '../Log'
import { lang } from '../Language'
import { store } from '../store/Store'
import { states } from '../store/States'
import { downloadStates, DLStatesI, DLStateSummary } from './DownloadStates'
import { Result } from '../store/StoreType'
import { IndexedDB } from '../utils/IndexedDB'
import { Utils } from '../utils/Utils'
import { toast } from '../Toast'
import { nativeOutcomes, NativeLifecycleCheckpoint } from './NativeOutcomes'
import { exportCustody } from './ExportCustody'
import { boundaryLimits, QueueBoundary } from './QueueOutcomeProtocol'
import { requireCustody } from './CustodyProtocol'
import { nativeTaskRetirement } from './NativeTaskRetirement'

interface TaskMeta {
  id: number
  url: string
  URLWhenCrawlStart: string
  part: number
  date: Date
  stateSummary?: DLStateSummary
}

interface TaskData {
  id: number
  data: Result[]
}

interface TaskStates {
  id: number
  states: DLStatesI
}

interface SaveSnapshot {
  url: string
  URLWhenCrawlStart: string
  results: Result[]
  states: DLStatesI
  stateSummary: DLStateSummary
  date: Date
  generation: number
  sharedGeneration: number
  writeRevision: number
}

interface PendingSaveRequest {
  url: string
  generation: number
  sharedGeneration: number
  waiters: Array<{ resolve: () => void; reject: (reason?: unknown) => void }>
}

// 断点续传。恢复未完成的下载
class Resume {
  /** 初始化失败保留给显式读取方，同时避免事件入口产生未处理拒绝。 */
  constructor() {
    this.IDB = new IndexedDB()
    this.ready = this.init()
    void this.ready.catch((error: unknown) =>
      console.error('原生恢复初始化失败，保留现有断点', error)
    )
  }

  private IDB: IndexedDB
  /** 初始化断点续传数据库和事件绑定的 Promise。 */
  private readonly ready: Promise<void>
  private readonly DBName = 'PBD'
  private readonly DBVer = 4
  private metaName = 'taskMeta' // 下载任务元数据的表名
  private dataName = 'taskData' // 下载任务数据的表名
  private statesName = 'taskStates' // 下载状态列表的表名
  /** 跨标签页共享的断点续传控制记录表。 */
  private readonly controlName = 'resumeControl'
  /** 共享控制记录的固定主键。 */
  private readonly controlKey = 'shared'
  // 本模块所操作的下载数据的 id
  private taskId!: number

  // 尝试存储抓取结果时，单次存储的数量不能超过这个数字。因为超过这个数字可能会碰到单次存储的上限
  // 由于每个结果的体积可能不同，所以这只是一个预估值
  // 这有助于减少尝试次数。因为存储的思路是存储失败时改为上次数量的 1/2。例如有 100 w 个结果，存储算法会依次尝试存入 100 w、50 w、25 w、12.5 w 以此类推，直到最后有一次能成功存储一批数据。这样的话就进行了 4 次尝试才成功存入一批数据。但通过直接指定一批数据的大小为 onceMax，理想情况下可以只尝试一次就成功存入一批数据。
  // 非理想情况下，即这个数量的结果已经超过了单次存储上限（目前推测这可能会在大量抓取小说、动图时出现；如果抓取的作品大部分是插画、漫画，这个数量的结果应该不可能超出存储上限），那么这不会减少尝试数量，但因为每次尝试存储的数量不会超过这个数字，这依然有助于减少每次尝试时的资源占用、耗费时间。
  private readonly onceMax = 150000

  private readonly putStatesTime = 1000 // 每隔指定时间存储一次最新的下载状态

  private needPutStates = false // 指示是否需要更新存储的下载状态
  /** 当前活动持久化任务的元数据；清除/切换所有权时必须同步失效。 */
  private currentMeta: TaskMeta | null = null
  /** 托管结果发生替换时同步封锁位图写入，直到精确快照重新取得所有权。 */
  private managedStateWritesBlocked = false
  /** 异步精确核对不能为后来替换的队列重新开放旧任务的位图写入。 */
  private managedWriteRevision = 0
  /** 完整事务结束之前，定时位图写入仍属于未提交工作。 */
  private pendingStateWrites = 0
  /** 写入失败不自动清除；保存最后可靠状态，等待明确恢复。 */
  private stateWriteFailed = false
  /** 生命周期已冻结的原生任务；恢复、编辑和周期写入不能穿过此屏障。 */
  private lifecycleTask?: number
  /** 每次恢复尝试递增；用于阻止旧 SPA 路由的异步恢复落地。 */
  private restoreGeneration = 0
  /** Tombstones deleted task ids so async reads issued before deletion cannot reclaim ownership. */
  private readonly invalidatedRestoreTaskIds = new Set<number>()
  /** 表示恢复因 busy 被跳过或中途打断，下一次 idle 时必须重试。 */
  private restorePending = false
  private pendingPersistenceOperations = 0
  /** 清除持久化数据时递增；使已排队/进行中的保存请求失效。 */
  private persistenceGeneration = 0
  /** 旧版无摘要任务的进程内标量缓存，避免状态轮询反复读取大数组。 */
  private readonly legacySummaryCache = new Map<number, DLStateSummary>()

  private async init() {
    if (!Utils.isPixiv()) {
      return
    }

    // 新文档尚未绑定队列时，也不能按普通模式过期清理已有托管断点。
    await exportCustody.resolveMode()

    await this.initDB()
    await this.ensureControlRecord()
    this.bindEvents()

    if (states.settingInitialized) {
      this.restoreData()
    }

    this.regularPutStates()
    this.clearExired()
  }

  /** 返回当前 URL 对应的持久化未完成任务摘要。 */
  public async getSavedTaskStatus(url = this.getURL()) {
    await this.ready
    if (!Utils.isPixiv()) {
      return null
    }
    const normalizedUrl = this.normalizeURL(url)
    const meta = (await this.IDB.get(
      this.metaName,
      normalizedUrl,
      'url'
    )) as TaskMeta | null
    if (!meta) {
      return null
    }

    let summary = meta.stateSummary || this.legacySummaryCache.get(meta.id)
    // 兼容旧版保存数据：只在内存里缓存一次标量摘要，避免轮询重写/复活已删除元数据。
    if (!summary) {
      const taskStates = (await this.IDB.get(
        this.statesName,
        meta.id
      )) as TaskStates | null
      const currentMeta = (await this.IDB.get(
        this.metaName,
        meta.id
      )) as TaskMeta | null
      if (!currentMeta || currentMeta.url !== meta.url) {
        return null
      }
      summary =
        currentMeta.stateSummary ||
        this.summarizeStates(taskStates?.states ?? [])
      if (!currentMeta.stateSummary) {
        this.legacySummaryCache.set(meta.id, summary)
      }
    }

    return {
      id: meta.id,
      url: meta.url,
      URLWhenCrawlStart: meta.URLWhenCrawlStart,
      date:
        meta.date instanceof Date
          ? meta.date.toISOString()
          : new Date(meta.date).toISOString(),
      ...summary,
    }
  }

  /** 只在批次边界读取整份状态。事务提交后逐项比对，不能只相信完成数。 */
  public async committedStates(id: number) {
    await this.ready
    if (!this.writesSettled) return null
    const [meta, saved] = (await this.IDB.getMany([
      { storeName: this.metaName, key: id },
      { storeName: this.statesName, key: id },
    ])) as [TaskMeta | null, TaskStates | null]
    if (
      !this.writesSettled ||
      !this.currentMeta ||
      this.currentMeta.id !== id ||
      this.taskId !== id ||
      !meta ||
      meta.id !== id ||
      meta.url !== this.getURL() ||
      !saved ||
      saved.id !== id ||
      saved.states.length !== store.result.length ||
      saved.states.length !== downloadStates.states.length ||
      saved.states.some(
        (state, index) =>
          (state !== 1 && state !== -1) ||
          state !== downloadStates.states[index]
      )
    )
      return null
    return saved.states.map((state) => (state === 1 ? '1' : '0')).join('')
  }

  /** 不只检查位图相等；待保存请求、事务和失败都阻止生命周期边界。 */
  public get writesSettled() {
    return (
      this.pendingPersistenceOperations === 0 &&
      !this.needPutStates &&
      !this.managedStateWritesBlocked &&
      !this.stateWriteFailed &&
      this.pendingStateWrites === 0 &&
      !this.saveDataDraining &&
      this.pendingSaveRequests.length === 0
    )
  }

  /** Commit an import only after the caller has checked durable absence. */
  public prepareImportReplacement() {
    if (!this.writesSettled || this.lifecycleTask !== undefined ||
        this.taskId || this.currentMeta) return false
    this.restoreGeneration++
    this.restorePending = false
    return true
  }

  /** 在任何生命周期 await 前冻结已确认空闲的任务；同一冻结可只读核对。 */
  public holdCheckpoint(id: number) {
    requireCustody(
      this.writesSettled &&
        this.currentMeta?.id === id &&
        this.taskId === id &&
        (this.lifecycleTask === undefined || this.lifecycleTask === id) &&
        exportCustody.snapshot().mode === 'managed',
      'native checkpoint writes or ownership unsettled'
    )
    this.lifecycleTask = id
    this.restoreGeneration++
    this.restorePending = false
  }

  /** 完整认领并再次核对后才允许原生进度继续写入。 */
  public releaseCheckpoint(id: number) {
    requireCustody(
      this.lifecycleTask === id &&
        this.currentMeta?.id === id &&
        this.writesSettled,
      'native checkpoint boundary changed'
    )
    this.lifecycleTask = undefined
  }

  /** 已封口完成任务只退役活动索引；保持文档冻结，下一波使用新的已验证文档。 */
  public async retireCheckpoint(
    checkpoint: NativeLifecycleCheckpoint,
    boundary: QueueBoundary,
    current: () => boolean
  ) {
    await this.ready
    const meta = this.currentMeta,
      results = store.result
    const stable = () =>
      current() &&
      this.writesSettled &&
      this.lifecycleTask === checkpoint.taskId &&
      this.currentMeta === meta &&
      this.taskId === checkpoint.taskId &&
      store.result === results &&
      results.length === checkpoint.total &&
      downloadStates.states.length === checkpoint.total &&
      downloadStates.states.every((bit) => bit === 1)
    requireCustody(
      meta && this.IDB.db && stable(),
      'native retirement not frozen or settled'
    )
    const receipt = await nativeTaskRetirement(
      this.IDB.db,
      checkpoint.taskId,
      boundary.boundary,
      {
        checkpoint: { ...checkpoint, url: this.getURL() },
        boundary: boundary.boundary,
        boundaryDigest: boundary.digest,
        preparation: boundary.preparation,
        metadata: JSON.stringify(meta),
        results,
        current: stable,
      }
    )
    requireCustody(receipt, 'native retirement receipt unavailable')
    this.persistenceGeneration++
    this.invalidateTaskOwnership(checkpoint.taskId)
    return receipt
  }

  /** 主机或浏览器回执丢失后只读恢复；逐项核对仍保留的原生数据。 */
  public async retiredCheckpoint(taskId: number, boundary: string) {
    await this.ready
    requireCustody(this.IDB.db, 'native retirement database unavailable')
    return nativeTaskRetirement(this.IDB.db, taskId, boundary)
  }

  // 初始化数据库，获取数据库对象
  private async initDB() {
    // 在升级事件里创建表和索引
    const onUpdate = (db: IDBDatabase) => {
      if (!db.objectStoreNames.contains(this.metaName)) {
        const metaStore = db.createObjectStore(this.metaName, {
          keyPath: 'id',
        })
        metaStore.createIndex('id', 'id', { unique: true })
        metaStore.createIndex('url', 'url', { unique: true })
      }

      if (!db.objectStoreNames.contains(this.dataName)) {
        const dataStore = db.createObjectStore(this.dataName, {
          keyPath: 'id',
        })
        dataStore.createIndex('id', 'id', { unique: true })
      }

      if (!db.objectStoreNames.contains(this.statesName)) {
        const statesStore = db.createObjectStore(this.statesName, {
          keyPath: 'id',
        })
        statesStore.createIndex('id', 'id', { unique: true })
      }

      if (!db.objectStoreNames.contains(this.controlName)) {
        db.createObjectStore(this.controlName, { keyPath: 'id' })
      }
    }

    // 打开数据库
    return this.IDB.open(this.DBName, this.DBVer, onUpdate)
  }

  /** 确保跨标签页共享的清除代数记录存在。 */
  private async ensureControlRecord() {
    const current = await this.IDB.get(this.controlName, this.controlKey)
    if (current) return
    try {
      await this.IDB.add(this.controlName, {
        id: this.controlKey,
        generation: 0,
      })
    } catch {
      // 另一个标签页可能已经同时创建了相同记录。
      if (!(await this.IDB.get(this.controlName, this.controlKey)))
        throw new Error('failed to initialize Resume control record')
    }
  }

  /** 读取跨标签页共享的清除代数。 */
  private async getSharedGeneration() {
    const current = (await this.IDB.get(this.controlName, this.controlKey)) as {
      generation?: number
    } | null
    return Number(current?.generation ?? 0)
  }

  private bindEvents() {
    // 切换页面时，重新检查恢复数据
    const restoreEvt = [EVT.list.pageSwitch, EVT.list.settingInitialized]
    restoreEvt.forEach((evt) => {
      window.addEventListener(evt, () => {
        this.restoreData()
      })
    })

    const restoreRetryEvt = [
      EVT.list.stopCrawl,
      EVT.list.crawlComplete,
      EVT.list.downloadPause,
      EVT.list.downloadStop,
      EVT.list.downloadComplete,
      EVT.list.bookmarkModeEnd,
    ]
    restoreRetryEvt.forEach((evt) => {
      window.addEventListener(evt, () => {
        window.setTimeout(() => {
          if (this.restorePending && !states.busy) {
            this.restoreData()
          }
        }, 0)
      })
    })

    // 抓取完成时，保存这次任务的数据
    const evs = [EVT.list.crawlComplete, EVT.list.resultChange]
    for (const ev of evs) {
      window.addEventListener(ev, async () => {
        // 抓取中不保存部分队列；完成后和导入后的空闲编辑仍可续传。
        if (ev === EVT.list.resultChange && states.busy) {
          if (this.fenceManagedStateWrites()) EVT.fire('requestPauseDownload')
          return
        }
        void this.saveData(store.URLWhenCrawlStart || this.getURL()).catch(
          (error: unknown) => {
            console.error('原生断点保存失败，保留现有任务', error)
            EVT.fire('requestPauseDownload')
          }
        )
      })
    }

    // 当有文件下载完成或者跳过下载时，更新下载状态
    const saveEv = [
      EVT.list.downloadSuccess,
      EVT.list.skipDownload,
      EVT.list.downloadPause,
      EVT.list.downloadPositionSettled,
    ]
    saveEv.forEach((val) => {
      window.addEventListener(val, () => {
        this.needPutStates = true
      })
    })

    // 任务下载完毕时，以及停止任务时，清除这次任务的数据
    const clearDataEv = [EVT.list.downloadComplete, EVT.list.downloadStop]
    for (const ev of clearDataEv) {
      window.addEventListener(ev, async () => {
        this.pendingPersistenceOperations++
        try {
          await this.clearData(ev)
        } finally {
          this.pendingPersistenceOperations--
        }
      })
    }

    // 清空已保存的抓取结果
    window.addEventListener(EVT.list.clearSavedCrawl, () => {
      this.pendingPersistenceOperations++
      void this.clearSavedCrawl().finally(() => {
        this.pendingPersistenceOperations--
      })
    })
  }

  /** 只在未冻结的文档中恢复现有任务，不穿过生命周期边界。 */
  private async restoreData() {
    if (this.lifecycleTask !== undefined) return
    const generation = ++this.restoreGeneration
    const restoreUrl = this.getURL()

    // 如果下载器在抓取或者在下载，则记住待恢复状态，在下一次 idle 事件后重试。
    if (states.busy) {
      this.restorePending = true
      return
    }
    this.restorePending = false

    // 1 获取任务的元数据
    const meta = (await this.IDB.get(
      this.metaName,
      restoreUrl,
      'url'
    )) as TaskMeta | null
    if (!meta || this.invalidatedRestoreTaskIds.has(meta.id)) {
      return
    }

    log.log(lang.transl('_正在恢复抓取结果'))

    await states.waitSettingInitialized()
    const dataIdList: number[] = this.createIdList(meta.id, meta.part)
    const snapshot = await this.IDB.getMany([
      { storeName: this.metaName, key: meta.id },
      { storeName: this.statesName, key: meta.id },
      ...dataIdList.map((id) => ({ storeName: this.dataName, key: id })),
    ])
    const sharedMeta = snapshot[0] as TaskMeta | null
    const taskStates = snapshot[1] as TaskStates | null
    const chunks = snapshot.slice(2) as Array<TaskData | null>
    if (
      generation !== this.restoreGeneration ||
      this.getURL() !== restoreUrl ||
      this.invalidatedRestoreTaskIds.has(meta.id) ||
      !sharedMeta ||
      sharedMeta.url !== meta.url ||
      !taskStates ||
      chunks.some((chunk) => !chunk)
    ) {
      return
    }
    if (states.busy) {
      this.restorePending = true
      return
    }

    const restored: Result[] = []
    for (const taskData of chunks) {
      // 单个持久化分块最多可有 150000 项，不能通过 spread 作为函数参数一次性追加。
      for (const data of taskData!.data) {
        restored.push(data)
      }
    }
    store.result = restored
    store.resetDownloadCount()
    if (taskStates) {
      downloadStates.replace(taskStates.states)
    }

    this.taskId = meta.id
    this.currentMeta = meta
    this.managedStateWritesBlocked = false
    store.crawlCompleteTime = meta.date
    store.URLWhenCrawlStart = this.normalizeURL(
      meta.URLWhenCrawlStart || restoreUrl
    )

    log.success(lang.transl('_已恢复抓取结果'), 'restoreCrawlResult')
    EVT.fire('resume')
  }

  /** 等待持久化的轻量请求；同一 URL 的重复 resultChange 会在这里合并。 */
  private readonly pendingSaveRequests: PendingSaveRequest[] = []
  /** 指示保存队列当前是否有一个快照正在写入 IndexedDB。 */
  private saveDataDraining = false

  /** 在首次异步读取之前撤回托管位图写许可；拒绝替换不会恢复这个许可。 */
  private fenceManagedStateWrites() {
    if (this.legacyCleanupAllowed()) return false
    this.managedStateWritesBlocked = true
    this.managedWriteRevision++
    this.restoreGeneration++
    this.restorePending = false
    return true
  }

  /** 替换核对期间不能让定时器把新队列的位图写入旧任务。 */
  private async saveData(url = this.getURL()) {
    requireCustody(
      this.lifecycleTask === undefined,
      'native checkpoint lifecycle held'
    )
    this.fenceManagedStateWrites()
    const normalizedUrl = this.normalizeURL(url)
    const generation = this.persistenceGeneration
    this.pendingPersistenceOperations++
    try {
      const sharedGeneration = await this.getSharedGeneration()
      return await new Promise<void>((resolve, reject) => {
      const pending = this.pendingSaveRequests.find(
        (request) => request.url === normalizedUrl
      )
      if (pending) {
        pending.generation = generation
        pending.sharedGeneration = sharedGeneration
        pending.waiters.push({ resolve, reject })
      } else {
        this.pendingSaveRequests.push({
          url: normalizedUrl,
          generation,
          sharedGeneration,
          waiters: [{ resolve, reject }],
        })
      }
      void this.drainSaveDataQueue()
      })
    } finally {
      this.pendingPersistenceOperations--
    }
  }

  /** 串行处理保存请求，并只在真正开始写入时复制大型结果/状态数组。 */
  private async drainSaveDataQueue() {
    if (this.saveDataDraining) return
    this.saveDataDraining = true
    try {
      while (this.pendingSaveRequests.length > 0) {
        const request = this.pendingSaveRequests.shift()!
        try {
          if (request.generation !== this.persistenceGeneration) {
            request.waiters.forEach(({ resolve }) => resolve())
            continue
          }
          const liveTaskUrl = this.normalizeURL(
            store.URLWhenCrawlStart || this.getURL()
          )
          if (liveTaskUrl !== request.url) {
            request.waiters.forEach(({ resolve }) => resolve())
            continue
          }
          const snapshot: SaveSnapshot = {
            url: request.url,
            URLWhenCrawlStart: liveTaskUrl,
            results: [...store.result],
            states: [...downloadStates.states] as DLStatesI,
            stateSummary: { ...downloadStates.summary() },
            date: new Date(store.crawlCompleteTime),
            generation: request.generation,
            sharedGeneration: request.sharedGeneration,
            writeRevision: this.managedWriteRevision,
          }
          await this.saveDataInner(snapshot)
          request.waiters.forEach(({ resolve }) => resolve())
        } catch (error) {
          request.waiters.forEach(({ reject }) => reject(error))
        }
      }
    } finally {
      this.saveDataDraining = false
      if (this.pendingSaveRequests.length > 0) {
        void this.drainSaveDataQueue()
      }
    }
  }

  /** 托管队列不替换现有断点；完全相同的重复保存只读取原记录。 */
  private async saveDataInner(snapshot: SaveSnapshot) {
    if (snapshot.generation !== this.persistenceGeneration) return
    const taskData = (await this.IDB.get(
      this.metaName,
      snapshot.url,
      'url'
    )) as TaskMeta | null

    if (taskData) {
      if (!this.legacyCleanupAllowed()) {
        requireCustody(
          await this.sameSavedSnapshot(taskData, snapshot),
          'managed native checkpoint requires explicit retirement'
        )
        if (
          snapshot.generation === this.persistenceGeneration &&
          snapshot.writeRevision === this.managedWriteRevision &&
          this.getURL() === snapshot.url
        ) {
          this.taskId = taskData.id
          this.currentMeta = taskData
          this.managedStateWritesBlocked = false
        }
        return
      }
      this.invalidateTaskOwnership(taskData.id)
      await this.deleteTaskRecords(taskData)
    }
    if (snapshot.generation !== this.persistenceGeneration) return
    if (snapshot.stateSummary.completed === snapshot.results.length) return

    const taskId = Date.now()
    const parts: number[] = []
    await this.saveTaskData(
      snapshot.results,
      taskId,
      parts,
      snapshot.generation
    )
    if (snapshot.generation !== this.persistenceGeneration) {
      await this.deleteTaskDataChunks(taskId, parts.length)
      return
    }

    const metaData: TaskMeta = {
      id: taskId,
      url: snapshot.url,
      URLWhenCrawlStart: snapshot.URLWhenCrawlStart,
      part: parts.length,
      date: snapshot.date,
      stateSummary: snapshot.stateSummary,
    }
    const statesData: TaskStates = {
      id: taskId,
      states: snapshot.states,
    }
    const persisted = await this.IDB.putManyIfFieldEquals(
      [
        { storeName: this.metaName, data: metaData },
        { storeName: this.statesName, data: statesData },
      ],
      this.controlName,
      this.controlKey,
      'generation',
      snapshot.sharedGeneration
    )
    if (!persisted) {
      await this.deleteTaskDataChunks(taskId, parts.length)
      return
    }

    // 仅当页面仍属于这份队列时，把后续下载进度 checkpoint 的所有权交给它。
    if (
      this.normalizeURL(store.URLWhenCrawlStart || this.getURL()) ===
        snapshot.URLWhenCrawlStart &&
      snapshot.writeRevision === this.managedWriteRevision
    ) {
      this.taskId = taskId
      this.currentMeta = metaData
      this.managedStateWritesBlocked = false
    }

    log.success(lang.transl('_已保存抓取结果'), 'saveCrawlResult')
  }

  /** 只在实际替换事件中读取本队列；相同数量不足以证明幂等。 */
  private async sameSavedSnapshot(meta: TaskMeta, snapshot: SaveSnapshot) {
    requireCustody(
      Number.isSafeInteger(meta.part) &&
        meta.part > 0 &&
        meta.part <= boundaryLimits.positions &&
        snapshot.results.length <= boundaryLimits.positions,
      'managed native snapshot budget'
    )
    const ids = this.createIdList(meta.id, meta.part)
    const values = await this.IDB.getMany([
      { storeName: this.metaName, key: meta.id },
      { storeName: this.statesName, key: meta.id },
      ...ids.map((id) => ({ storeName: this.dataName, key: id })),
    ])
    const current = values[0] as TaskMeta | null,
      saved = values[1] as TaskStates | null
    if (
      !current ||
      JSON.stringify(current) !== JSON.stringify(meta) ||
      !saved ||
      saved.id !== meta.id ||
      saved.states.length !== snapshot.states.length ||
      saved.states.some((bit, i) => bit !== snapshot.states[i])
    )
      return false
    let offset = 0
    for (let part = 0; part < ids.length; part++) {
      const chunk = values[part + 2] as TaskData | null
      if (!chunk || chunk.id !== ids[part] || !Array.isArray(chunk.data))
        return false
      for (const item of chunk.data) {
        if (
          offset >= snapshot.results.length ||
          JSON.stringify(item) !== JSON.stringify(snapshot.results[offset++])
        )
          return false
      }
    }
    return offset === snapshot.results.length
  }

  /** 未知模式和恢复前的托管文档都不能调用普通删除路径。 */
  private legacyCleanupAllowed() {
    const mode = exportCustody.snapshot()
    return (
      mode.mode === 'manual' &&
      !mode.failed &&
      !nativeOutcomes.snapshot().enabled
    )
  }

  /** 分块保存完整结果；未知写错误立即传播，最小分块仍过大时不会无界重试。 */
  private async saveTaskData(
    results: Result[],
    taskId: number,
    parts: number[],
    generation: number,
    attempt = 0
  ): Promise<void> {
    if (generation !== this.persistenceGeneration) return
    let tryNum = Math.floor(results.length * Math.pow(0.5, attempt))
    tryNum > this.onceMax && (tryNum = this.onceMax)
    const offset = parts.reduce((total, count) => total + count, 0)
    const data = {
      id: this.numAppendNum(taskId, parts.length),
      data: results.slice(offset, offset + tryNum),
    }

    try {
      await this.IDB.add(this.dataName, data)
      parts.push(data.data.length)
      if (offset + data.data.length < results.length) {
        return this.saveTaskData(results, taskId, parts, generation, 0)
      }
    } catch (error: unknown) {
      console.error(error)
      const target =
        error && typeof error === 'object' && 'target' in error
          ? error.target
          : null
      const failure =
        target && typeof target === 'object' && 'error' in target
          ? target.error
          : error
      const msg =
        failure &&
        typeof failure === 'object' &&
        'message' in failure &&
        typeof failure.message === 'string'
          ? failure.message
          : ''
      if (msg) {
        if (msg.includes('too large') && tryNum > 1) {
          return this.saveTaskData(
            results,
            taskId,
            parts,
            generation,
            attempt + 1
          )
        }
        log.error('IndexedDB: ' + msg)
      }
      throw error
    }
  }

  /** 删除尚未提交元数据的任务分块，避免取消保存留下孤儿数据。 */
  private async deleteTaskDataChunks(taskId: number, part: number) {
    const entries = this.createIdList(taskId, part).map((id) => ({
      storeName: this.dataName,
      key: id,
    }))
    if (entries.length > 0) await this.IDB.deleteMany(entries)
  }

  /** 原子删除一个完整的持久化任务。 */
  private async deleteTaskRecords(meta: TaskMeta) {
    await this.IDB.deleteMany([
      { storeName: this.metaName, key: meta.id },
      { storeName: this.statesName, key: meta.id },
      ...this.createIdList(meta.id, meta.part).map((id) => ({
        storeName: this.dataName,
        key: id,
      })),
    ])
  }

  /** 串行提交周期位图写入；未提交事务或错误都阻止重启边界。 */
  private async regularPutStates() {
    window.setInterval(() => {
      if (this.restorePending && !states.busy) {
        void this.restoreData()
      }
      if (this.needPutStates) {
        // 初次保存尚未提交时没有有效所有权；保留标记，等 currentMeta 建立后再写最新状态。
        if (
          this.managedStateWritesBlocked ||
          this.lifecycleTask !== undefined ||
          this.stateWriteFailed ||
          this.pendingStateWrites !== 0 ||
          !this.currentMeta ||
          this.currentMeta.id !== this.taskId
        ) {
          return
        }
        const statesData = {
          id: this.taskId,
          states: [...downloadStates.states] as DLStatesI,
        }
        // 如果此时本次任务已经完成，就不进行保存了
        if (
          downloadStates.downloadedCount() === store.result.length &&
          this.legacyCleanupAllowed()
        ) {
          this.needPutStates = false
          return
        }
        const updatedMeta = {
          ...this.currentMeta,
          stateSummary: downloadStates.summary(),
        }
        this.needPutStates = false
        this.pendingStateWrites++
        void this.IDB.putManyIfPresent(
          [
            { storeName: this.statesName, data: statesData },
            { storeName: this.metaName, data: updatedMeta },
          ],
          this.metaName,
          updatedMeta.id
        )
          .then((persisted) => {
            if (!persisted) {
              this.invalidateTaskOwnership(updatedMeta.id)
            } else if (this.currentMeta?.id === updatedMeta.id) {
              this.currentMeta = updatedMeta
            }
          })
          .catch((error: unknown) => {
            this.stateWriteFailed = true
            console.error('原生位图提交失败，保留最后可靠断点', error)
            EVT.fire('requestPauseDownload')
          })
          .finally(() => {
            this.pendingStateWrites--
          })
      }
    }, this.putStatesTime)
  }

  /** 清除指定持久化任务在内存中的 checkpoint 所有权和旧版摘要缓存。 */
  private invalidateTaskOwnership(taskId: number) {
    this.invalidatedRestoreTaskIds.add(taskId)
    this.legacySummaryCache.delete(taskId)
    if (this.currentMeta?.id === taskId) {
      this.currentMeta = null
    }
    if (this.taskId === taskId) {
      this.taskId = 0
      this.needPutStates = false
    }
  }

  /** 受监督队列在完成和停止时都保留原生任务，等待监督器显式核对并退役。 */
  private async clearData(ev: string) {
    // 完成事件可能先于自动日志交接；不删除最后一份原生恢复数据。
    if (!this.legacyCleanupAllowed()) {
      this.needPutStates = true
      return
    }
    // 即使初次保存尚未取得 taskId，也必须先取消本标签页所有排队/进行中的保存。
    this.persistenceGeneration++
    if (!this.taskId) {
      return
    }
    const meta = (await this.IDB.get(this.metaName, this.taskId)) as TaskMeta
    if (!meta) {
      this.invalidateTaskOwnership(this.taskId)
      return
    }

    const taskId = this.taskId
    this.invalidateTaskOwnership(taskId)
    await this.deleteTaskRecords(meta)

    // 当因为停止下载而清除保存的抓取结果时，显示提示，让用户知道这个机制
    if (ev === EVT.list.downloadStop) {
      log.warning(lang.transl('_已清除这个URL里保存的抓取结果'))
    }
  }

  /** 过期清理只用于已确认的普通配置，不移除等待恢复或退役的托管任务。 */
  private async clearExired() {
    if (!this.legacyCleanupAllowed()) return
    // 数据的过期时间，设置为 30 天。30*24*60*60*1000
    const expiryTime = 2592000000

    // 每隔一天检查一次数据是否过期
    const nowTime = Date.now()
    let lastCheckTime = 0
    const storeName = 'lastCheckExired'
    const data = localStorage.getItem(storeName)
    if (data === null) {
      localStorage.setItem(storeName, lastCheckTime.toString())
    } else {
      lastCheckTime = Number.parseInt(data)
    }
    if (nowTime - lastCheckTime < 86400000) {
      return
    }
    localStorage.setItem(storeName, nowTime.toString())

    // 检查数据是否过期
    const callback = (item: IDBCursorWithValue | null) => {
      if (item) {
        const data = item.value as TaskMeta
        if (nowTime - data.id > expiryTime && this.legacyCleanupAllowed()) {
          // 先释放内存 ownership，再以一个跨表事务删除完整任务。
          this.invalidateTaskOwnership(data.id)
          void this.deleteTaskRecords(data)
        }
        item.continue()
      }
    }

    this.IDB.openCursor(this.metaName, callback)
  }

  private summarizeStates(values: DLStatesI): DLStateSummary {
    const summary: DLStateSummary = {
      total: values.length,
      pending: 0,
      inProgress: 0,
      completed: 0,
    }
    for (const value of values) {
      if (value === -1) summary.pending++
      else if (value === 0) summary.inProgress++
      else if (value === 1) summary.completed++
    }
    return summary
  }

  // 统一去掉 hash，保证持久化 key 与恢复/状态查询使用相同 URL。
  private normalizeURL(url: string) {
    return url.split('#')[0]
  }

  // 处理本页面的 url
  private getURL() {
    return this.normalizeURL(window.location.href)
  }

  // 在数字后面追加数字
  // 用于在 task id  后面追加序号数字(part)
  private numAppendNum(id: number, num: number) {
    return parseInt(id.toString() + num)
  }

  // 根据 taskMeta 里的 id 和 part 数量，生成 taskData 里对应的数据的 id 列表
  private createIdList(taskid: number, part: number) {
    // part 记录数据分成了几部分，所以是从 1 开始的，而不是从 0 开始
    // 生成的 id 的结尾是从 0 开始增加的
    const arr = []
    let start = 0
    while (start < part) {
      arr.push(this.numAppendNum(taskid, start))
      start++
    }
    return arr
  }

  /** 普通批量清除不能替代托管队列的逐队列退役核对。 */
  private async clearSavedCrawl() {
    if (!this.legacyCleanupAllowed()) {
      log.warning('受监督任务需先完成恢复与退役核对，断点已保留')
      return
    }
    this.restoreGeneration++
    this.persistenceGeneration++
    this.restorePending = false
    this.currentMeta = null
    this.needPutStates = false
    this.taskId = 0
    this.legacySummaryCache.clear()
    await this.IDB.incrementFieldAndClear(
      this.controlName,
      this.controlKey,
      'generation',
      [this.metaName, this.dataName, this.statesName]
    )
    toast.success(lang.transl('_数据清除完毕'))
  }
}

/** 断点续传模块单例。 */
const resume = new Resume()
export { resume }
