import { getCrawlRateTelemetry } from '../crawl/CrawlRateClient'
import { getAutomationQueueIdentity } from './AutomationCommandBindings'
import { nativeOutcomes } from './NativeOutcomes'
import {
  configureKnownOverlap,
  getKnownOverlapSnapshot,
  startKnownOverlap,
} from '../crawl/KnownOverlap'
import {
  getProfileAssetMetadata,
  getProfileAssetPayload,
  ProfileAssetKind,
} from '../ProfileAssets'
import {
  skipManagedCrawl,
  armManagedCrawl,
  abortManagedCrawl,
  getManagedCrawl,
  getManagedCrawlArm,
  managedCrawlBlocksDownload,
  managedCrawlRequiresReload,
} from './ManagedCrawlAutomation'
import { downloadDiagnostics } from './DownloadDiagnostics'
import { resume } from './Resume'
import { EVT } from '../EVT'
import { store } from '../store/Store'
import { states } from '../store/States'
import { IDTypeString } from '../store/StoreType'
import { settings } from '../setting/Settings'
import { pageType } from '../PageType'

/** 自动化客户端可观察的下载器生命周期阶段。 */
export type AutomationPhase =
  | 'CRAWLING'
  | 'DOWNLOADING'
  | 'BOOKMARKING'
  | 'BUSY_OTHER'
  | 'PAUSED_RESUMABLE'
  | 'READY'
  | 'RESTORING'
  | 'STOPPED'
  | 'IDLE'

/** 单个真实下载器事件的观察记录。 */
type LifecycleObservation = { at: string; url: string }
/** 暂停生命周期及控制器提供的明确原因。 */
type DownloadPauseObservation = LifecycleObservation & { reason: string | null }
/** Resume 实际恢复的队列代次，区别于恢复之后再次修改结果。 */
type ResumeObservation = LifecycleObservation & { queueIdentity: string }

/** 自动化客户端读取的精简作品 ID 条目。 */
type AutomationIdEntry = { id: string; type: IDTypeString }

/** 自动化 ID 数量门限的同步判定结果。 */
type CrawlIdGateDecision = 'accepted' | 'rejected'
type CrawlIdGateRejectReason = 'count-exceeded' | 'novel-series-size-unknown'

/** 自动化客户端在抓取开始前预设的一次性 ID 数量门限。 */
type CrawlIdGate = { maxCount: number }

/** 在详细作品数据抓取开始前捕获的作品 ID 列表。 */
type CrawlControlSnapshot = {
  crawlNumber: { value: number; unit: 'pages' | 'works' | 'none' }
  onlyUndownloaded: boolean
  downloadDeduplication: boolean
}

/** 页面 ID 枚举结束、公共过滤器运行前的发现快照。 */
type CrawlDiscoverySnapshot = LifecycleObservation & {
  queueIdentity: string | null
  count: number
  items: AutomationIdEntry[]
  controls: CrawlControlSnapshot
  knownOverlap: ReturnType<typeof getKnownOverlapSnapshot>
}

/** 公共过滤器运行后、详细元数据抓取前的作品 ID 列表。 */
type CrawlIdListSnapshot = LifecycleObservation & {
  count: number
  items: AutomationIdEntry[]
  gate: {
    maxCount: number
    decision: CrawlIdGateDecision
    reason: CrawlIdGateRejectReason | null
  } | null
}

/** 当前内容脚本生命周期内观察到的真实下载器事件。 */
const lifecycle = {
  crawlStarted: null as LifecycleObservation | null,
  crawlCompleted: null as LifecycleObservation | null,
  crawlStopped: null as LifecycleObservation | null,
  crawlEmpty: null as LifecycleObservation | null,
  downloadStarted: null as LifecycleObservation | null,
  downloadCompleted: null as LifecycleObservation | null,
  downloadPaused: null as DownloadPauseObservation | null,
  downloadStopped: null as LifecycleObservation | null,
  resumed: null as ResumeObservation | null,
}

/** 当前内容脚本生命周期内最近一次抓取到的预元数据作品 ID 列表。 */
let crawlIdListSnapshot: CrawlIdListSnapshot | null = null

/** 当前内容脚本生命周期内最近一次公共过滤前的发现列表。 */
let crawlDiscoverySnapshot: CrawlDiscoverySnapshot | null = null

/** 仅应用于下一次正常抓取的自动化 ID 数量门限。 */
let crawlIdGate: CrawlIdGate | null = null

/** 记录 transient exportIDList 是否由自动化门限设置，避免复位其他功能的状态。 */
let ownsTransientExportIdList = false

/** 生成带 URL 的事件观察，避免 Pixiv SPA 切页后串用旧状态。 */
function normalizeUrl(url: string) {
  return url.split('#')[0]
}

/** 生成带 URL 的事件观察，避免 Pixiv SPA 切页后串用旧状态。 */
function observe(url = window.location.href): LifecycleObservation {
  return {
    at: new Date().toISOString(),
    url: normalizeUrl(url),
  }
}

/** 当前活动下载所绑定的任务 URL；跨 SPA 导航时保持不变。 */
let activeDownloadUrl: string | null = null

/** 下载生命周期属于任务启动时绑定的 URL，而不是事件触发时的 SPA 路由。 */
function downloadTaskUrl() {
  return (
    activeDownloadUrl ||
    normalizeUrl(store.URLWhenCrawlStart || window.location.href)
  )
}

/** 清除上一下载队列的终止状态，并释放当前下载 URL 所有权。 */
function resetDownloadLifecycle() {
  lifecycle.downloadStarted = null
  lifecycle.downloadCompleted = null
  lifecycle.downloadPaused = null
  lifecycle.downloadStopped = null
  activeDownloadUrl = null
}

/** 返回抓取队列绑定的原始 URL，而不是事件触发时的 SPA 路由。 */
function crawlTaskUrl() {
  return normalizeUrl(store.URLWhenCrawlStart || window.location.href)
}

/** 捕获公共过滤器运行前的 ID 列表和三个独立抓取控制。 */
function captureCrawlDiscovery() {
  const taskUrl = lifecycle.crawlStarted?.url
  if (states.bookmarkMode || states.stopCrawl || !taskUrl) {
    return
  }

  const cfg = settings.crawlNumber[pageType.type]
  const unit: CrawlControlSnapshot['crawlNumber']['unit'] = cfg?.page
    ? 'pages'
    : cfg?.work
      ? 'works'
      : 'none'
  crawlDiscoverySnapshot = {
    ...observe(taskUrl),
    queueIdentity: null,
    count: store.idList.length,
    items: store.idList.map((item) => ({ id: item.id, type: item.type })),
    controls: {
      crawlNumber: { value: cfg?.value ?? 0, unit },
      onlyUndownloaded: settings.DonotCrawlAlreadyDownloadedWorks,
      downloadDeduplication: settings.deduplication,
    },
    knownOverlap: getKnownOverlapSnapshot(taskUrl),
  }
}

/** 在 ID 列表过滤完成、详细作品数据抓取开始前保存快照并同步执行自动化门限。 */
function captureCrawlIdList() {
  // 批量收藏也会触发 getIdListFinished，但它不是抓取任务，不能消费自动化门限或污染抓取快照。
  const taskUrl = lifecycle.crawlStarted?.url
  if (states.bookmarkMode || !taskUrl) {
    return
  }

  // 用户可能在 ID 过滤仍在等待时停止抓取。stopCrawl 事件先于 states.stopCrawl=true，
  // 所以迟到的 getIdListFinished 必须在这里丢弃门限，不能重新武装临时 exportIDList。
  if (states.stopCrawl) {
    crawlIdGate = null
    if (ownsTransientExportIdList) {
      states.exportIDList = false
      ownsTransientExportIdList = false
    }
    return
  }

  const items = store.idList.map((item) => ({
    id: item.id,
    type: item.type,
  }))
  const gate = crawlIdGate
  crawlIdGate = null
  const containsNovelSeries = items.some((item) => item.type === 'novelSeries')
  const rejectReason: CrawlIdGateRejectReason | null = gate
    ? containsNovelSeries
      ? 'novel-series-size-unknown'
      : items.length > gate.maxCount
        ? 'count-exceeded'
        : null
    : null
  const decision: CrawlIdGateDecision | null = gate
    ? rejectReason
      ? 'rejected'
      : 'accepted'
    : null

  // 复用下载器现有的生产级“获取 ID 列表后停止”路径；不启用持久设置，因此不会导出 JSON 文件。
  if (decision === 'rejected') {
    states.exportIDList = true
    ownsTransientExportIdList = true
  }

  crawlIdListSnapshot = {
    ...observe(taskUrl),
    count: items.length,
    items,
    gate: gate
      ? { maxCount: gate.maxCount, decision: decision!, reason: rejectReason }
      : null,
  }
  if (decision === 'rejected' && skipManagedCrawl('skipped-work-count')) {
    states.stopCrawl = true
    EVT.fire('stopCrawl')
  }
}

export function setAutomationKnownOverlap(
  url: string,
  ids: string[] | null,
  requiredConsecutive = 3
) {
  if (states.busy) {
    throw new Error('cannot configure known overlap while downloader is busy')
  }
  const currentUrl = normalizeUrl(window.location.href)
  if (normalizeUrl(url) !== currentUrl) {
    throw new Error('known overlap URL must match the current page')
  }
  return configureKnownOverlap(currentUrl, ids, requiredConsecutive)
}

/** 预设下一次正常抓取的作品 ID 数量门限；超过门限时会在元数据请求前停止。 */
export function setAutomationCrawlIdGate(maxCount: number | null) {
  if (states.busy) {
    throw new Error('cannot configure crawl ID gate while downloader is busy')
  }
  if (maxCount === null) {
    crawlIdGate = null
    return { armed: false, maxCount: null }
  }
  if (!Number.isSafeInteger(maxCount) || maxCount < 0) {
    throw new RangeError('maxCount must be a non-negative safe integer or null')
  }
  crawlIdGate = { maxCount }
  return { armed: true, maxCount }
}

/** 记录真实下载器事件，避免从页面标题反推状态。 */
window.addEventListener(EVT.list.crawlStart, () => {
  lifecycle.crawlStarted = observe(window.location.href)
  startKnownOverlap(lifecycle.crawlStarted.url)
  crawlDiscoverySnapshot = null
  crawlIdListSnapshot = null
  lifecycle.crawlCompleted = null
  lifecycle.crawlStopped = null
  lifecycle.crawlEmpty = null
  resetDownloadLifecycle()
  lifecycle.resumed = null
})
window.addEventListener(EVT.list.crawlComplete, () => {
  lifecycle.crawlCompleted = observe(crawlTaskUrl())
  if (
    crawlDiscoverySnapshot?.url === lifecycle.crawlCompleted.url &&
    crawlDiscoverySnapshot.queueIdentity === null
  ) {
    // 一个发现快照只能绑定其首次完成的队列，不能为后续替换队列重新背书。
    crawlDiscoverySnapshot.queueIdentity = getAutomationQueueIdentity()
  }
  resetDownloadLifecycle()
})
// 导入随后也会触发 crawlComplete；先清除旧抓取证明，避免同 URL/同数量误认。
window.addEventListener(EVT.list.importResultLoaded, () => {
  crawlDiscoverySnapshot = null
  crawlIdListSnapshot = null
  lifecycle.crawlStarted = null
  lifecycle.crawlEmpty = null
})
window.addEventListener(EVT.list.resultChange, () => {
  if (states.busy) return
  lifecycle.crawlCompleted = observe(crawlTaskUrl())
  resetDownloadLifecycle()
})
window.addEventListener(EVT.list.crawlEmpty, () => {
  lifecycle.crawlEmpty = observe(crawlTaskUrl())
})
window.addEventListener(EVT.list.getIdListReadyForFilter, captureCrawlDiscovery)
window.addEventListener(EVT.list.getIdListFinished, captureCrawlIdList)
window.addEventListener(EVT.list.bookmarkModeStart, () => {
  // Batch-bookmark operations do not emit crawlStart and must never inherit a
  // managed crawl's active/armed overlap boundary.
  configureKnownOverlap(window.location.href, null)
})
window.addEventListener(EVT.list.stopCrawl, () => {
  lifecycle.crawlStopped = observe(crawlTaskUrl())
  // A canceled crawl must not leak its active overlap set into later actions.
  configureKnownOverlap(crawlTaskUrl(), null)
  // 只复位由自动化门限持有的临时状态，避免干扰其他功能。
  if (ownsTransientExportIdList) {
    states.exportIDList = false
    ownsTransientExportIdList = false
  }
})
window.addEventListener(EVT.list.downloadStart, () => {
  activeDownloadUrl = normalizeUrl(
    store.URLWhenCrawlStart || window.location.href
  )
  lifecycle.downloadStarted = observe(activeDownloadUrl)
  lifecycle.downloadCompleted = null
  lifecycle.downloadStopped = null
})
window.addEventListener(EVT.list.downloadComplete, () => {
  lifecycle.downloadCompleted = observe(downloadTaskUrl())
  activeDownloadUrl = null
})
for (const event of [
  EVT.list.downloadPause,
  EVT.list.downloadPauseReasonChange,
]) {
  window.addEventListener(event, () => {
    const controller = downloadDiagnostics.automationSnapshot()
    lifecycle.downloadPaused = {
      ...observe(downloadTaskUrl()),
      reason:
        typeof controller.pauseReason === 'string'
          ? controller.pauseReason
          : null,
    }
  })
}
window.addEventListener(EVT.list.downloadStop, () => {
  lifecycle.downloadStopped = observe(downloadTaskUrl())
  activeDownloadUrl = null
})
window.addEventListener(EVT.list.resume, () => {
  lifecycle.resumed = {
    ...observe(),
    queueIdentity: getAutomationQueueIdentity(),
  }
})

/** Synchronous final import guard; durable state is checked by the importer. */
export function canReplaceCurrentQueue() {
  const c = downloadDiagnostics.automationSnapshot()
  if (
    states.busy || c.busy || c.downloading || c.pause || c.stop ||
    c.bookmarkMode || c.taskCount !== 0 || c.waitingCount !== 0 ||
    c.remainingDownload !== 0 || getManagedCrawlArm() ||
    managedCrawlBlocksDownload() || managedCrawlRequiresReload()
  ) return false
  if (store.result.length === 0) return true
  const url = normalizeUrl(window.location.href)
  const start = lifecycle.downloadStarted
  const end = lifecycle.downloadCompleted
  return !!start && !!end && start.url === url && end.url === url &&
    start.at < end.at &&
    (!lifecycle.downloadStopped || lifecycle.downloadStopped.at < end.at) &&
    (!lifecycle.downloadPaused || lifecycle.downloadPaused.at < end.at)
}

/** 返回供外部自动化读取的稳定下载器状态。 */
export async function getAutomationStatus() {
  const requestedUrl = normalizeUrl(window.location.href)
  const durable = await resume.getSavedTaskStatus(requestedUrl)
  const crawlRate = await Promise.resolve()
    .then(() => getCrawlRateTelemetry(getManagedCrawl()?.operationId))
    .catch(() => null)
  const currentUrl = normalizeUrl(window.location.href)
  if (currentUrl !== requestedUrl) {
    return getAutomationStatus()
  }
  const controller = downloadDiagnostics.automationSnapshot()
  const resultLength = Number(controller.resultLength ?? 0)
  const busy = controller.busy === true
  const downloading = controller.downloading === true
  const bookmarkMode = controller.bookmarkMode === true
  const pause = controller.pause === true
  const stop = controller.stop === true
  const crawlObservedForCurrent =
    lifecycle.crawlStarted?.url === currentUrl ||
    lifecycle.crawlCompleted?.url === currentUrl ||
    lifecycle.crawlEmpty?.url === currentUrl
  const crawlingForCurrent =
    busy &&
    lifecycle.crawlStarted?.url === currentUrl &&
    lifecycle.crawlCompleted?.url !== currentUrl &&
    lifecycle.crawlEmpty?.url !== currentUrl
  const resumedForCurrent = lifecycle.resumed?.url === currentUrl
  const liveResultsBoundToCurrent = crawlObservedForCurrent || resumedForCurrent
  const stoppedForCurrent =
    stop && lifecycle.downloadStopped?.url === currentUrl
  const crawlDiscovery =
    crawlDiscoverySnapshot?.url === currentUrl
      ? {
          capturedAt: crawlDiscoverySnapshot.at,
          url: crawlDiscoverySnapshot.url,
          count: crawlDiscoverySnapshot.count,
          queueIdentity: crawlDiscoverySnapshot.queueIdentity,
          controls: {
            crawlNumber: { ...crawlDiscoverySnapshot.controls.crawlNumber },
            onlyUndownloaded: crawlDiscoverySnapshot.controls.onlyUndownloaded,
            downloadDeduplication:
              crawlDiscoverySnapshot.controls.downloadDeduplication,
          },
          knownOverlap: crawlDiscoverySnapshot.knownOverlap
            ? {
                ...crawlDiscoverySnapshot.knownOverlap,
                boundaryIds: [
                  ...crawlDiscoverySnapshot.knownOverlap.boundaryIds,
                ],
              }
            : null,
        }
      : null
  const crawlIdList =
    crawlIdListSnapshot?.url === currentUrl
      ? {
          capturedAt: crawlIdListSnapshot.at,
          url: crawlIdListSnapshot.url,
          count: crawlIdListSnapshot.count,
          gate: crawlIdListSnapshot.gate
            ? { ...crawlIdListSnapshot.gate }
            : null,
        }
      : null

  let phase: AutomationPhase = 'IDLE'
  if (downloading) phase = 'DOWNLOADING'
  else if (bookmarkMode) phase = 'BOOKMARKING'
  else if (crawlingForCurrent) phase = 'CRAWLING'
  else if (busy) phase = 'BUSY_OTHER'
  else if (
    stoppedForCurrent ||
    (managedCrawlBlocksDownload() && getManagedCrawl()?.url === currentUrl)
  )
    phase = 'STOPPED'
  else if (durable && !liveResultsBoundToCurrent) phase = 'RESTORING'
  else if (pause && durable && liveResultsBoundToCurrent)
    phase = 'PAUSED_RESUMABLE'
  else if (
    resultLength > 0 &&
    (resumedForCurrent || lifecycle.crawlCompleted?.url === currentUrl) &&
    lifecycle.downloadCompleted?.url !== currentUrl
  )
    phase = 'READY'

  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    phase,
    queueIdentity: getAutomationQueueIdentity(),
    page: { url: currentUrl },
    controller,
    managedOperation: getManagedCrawl(),
    managedArm: getManagedCrawlArm(),
    requiresReload: managedCrawlRequiresReload(),
    crawlDiscovery,
    crawlIdList,
    knownOverlap: getKnownOverlapSnapshot(currentUrl),
    crawlRate,
    lifecycle: Object.fromEntries(
      Object.entries(lifecycle).map(([key, value]) => [
        key,
        value ? { ...value } : null,
      ])
    ),
    durable,
    custody: nativeOutcomes.snapshot(),
  }
}

/** 从当前用户主页 URL 读取自动化资源查询所绑定的用户 ID。 */
function automationProfileUserId() {
  const match = window.location.pathname.match(/\/users\/(\d+)(?:\/|$)/)
  if (!match?.[1]) {
    throw new Error(
      'automation profile assets require a Pixiv user-profile page'
    )
  }
  return match[1]
}

/** 返回当前用户主页的头像和背景资源元数据；不会下载文件。 */
export async function getAutomationProfileAssets() {
  const requestedUserId = automationProfileUserId()
  const metadata = await getProfileAssetMetadata(requestedUserId)
  const currentUserId = automationProfileUserId()
  if (currentUserId !== requestedUserId) {
    return getAutomationProfileAssets()
  }

  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    page: { url: normalizeUrl(window.location.href) },
    ...metadata,
  }
}

/** 获取一个用户资源的编码内容；调用方可用版本键防止把旧元数据和新资源混用。 */
export async function getAutomationProfileAssetData(
  kind: ProfileAssetKind,
  expectedVersionKey?: string
) {
  if (kind !== 'avatar' && kind !== 'background') {
    throw new TypeError('profile asset kind must be avatar or background')
  }
  const requestedUserId = automationProfileUserId()
  const asset = await getProfileAssetPayload(
    requestedUserId,
    kind,
    expectedVersionKey
  )
  const currentUserId = automationProfileUserId()
  if (currentUserId !== requestedUserId) {
    return getAutomationProfileAssetData(kind, expectedVersionKey)
  }

  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    page: { url: normalizeUrl(window.location.href) },
    userId: requestedUserId,
    kind,
    asset,
  }
}

/** 返回当前页面完整下载诊断快照；仅在显式诊断请求时构造。 */
export function getAutomationDownloadDiagnostics() {
  return downloadDiagnostics.pageSnapshot()
}

/** 返回当前页面最近一次公共过滤前 ID 发现列表的独立只读快照。 */
export function getAutomationCrawlDiscovery() {
  const currentUrl = normalizeUrl(window.location.href)
  if (!crawlDiscoverySnapshot || crawlDiscoverySnapshot.url !== currentUrl) {
    return null
  }
  return {
    schemaVersion: 1,
    capturedAt: crawlDiscoverySnapshot.at,
    url: crawlDiscoverySnapshot.url,
    count: crawlDiscoverySnapshot.count,
    queueIdentity: crawlDiscoverySnapshot.queueIdentity,
    controls: {
      crawlNumber: { ...crawlDiscoverySnapshot.controls.crawlNumber },
      onlyUndownloaded: crawlDiscoverySnapshot.controls.onlyUndownloaded,
      downloadDeduplication:
        crawlDiscoverySnapshot.controls.downloadDeduplication,
    },
    knownOverlap: crawlDiscoverySnapshot.knownOverlap
      ? {
          ...crawlDiscoverySnapshot.knownOverlap,
          boundaryIds: [...crawlDiscoverySnapshot.knownOverlap.boundaryIds],
        }
      : null,
    items: crawlDiscoverySnapshot.items.map((item) => ({ ...item })),
  }
}

/** 返回当前页面最近一次预元数据作品 ID 列表的独立只读快照。 */
export function getAutomationCrawlIdList() {
  const currentUrl = normalizeUrl(window.location.href)
  if (!crawlIdListSnapshot || crawlIdListSnapshot.url !== currentUrl) {
    return null
  }
  return {
    schemaVersion: 1,
    capturedAt: crawlIdListSnapshot.at,
    url: crawlIdListSnapshot.url,
    count: crawlIdListSnapshot.count,
    gate: crawlIdListSnapshot.gate ? { ...crawlIdListSnapshot.gate } : null,
    items: crawlIdListSnapshot.items.map((item) => ({ ...item })),
  }
}

/** 在隔离世界暴露只读自动化查询函数。 */
const automationGlobal = globalThis as typeof globalThis & {
  __PBD_NATIVE_IMPORT_COMPLETION_GUARD__?: true
  __PBD_AUTOMATION_STATUS__?: typeof getAutomationStatus
  __PBD_AUTOMATION_PROFILE_ASSETS__?: typeof getAutomationProfileAssets
  __PBD_AUTOMATION_PROFILE_ASSET_DATA__?: typeof getAutomationProfileAssetData
  __PBD_AUTOMATION_DOWNLOAD_DIAGNOSTICS__?: typeof getAutomationDownloadDiagnostics
  __PBD_AUTOMATION_CRAWL_DISCOVERY__?: typeof getAutomationCrawlDiscovery
  __PBD_AUTOMATION_CRAWL_ID_LIST__?: typeof getAutomationCrawlIdList
  __PBD_AUTOMATION_SET_CRAWL_ID_GATE__?: typeof setAutomationCrawlIdGate
  __PBD_AUTOMATION_SET_KNOWN_OVERLAP__?: typeof setAutomationKnownOverlap
  __PBD_AUTOMATION_ARM_CRAWL__?: typeof armManagedCrawl
  __PBD_AUTOMATION_ABORT_CRAWL__?: typeof abortManagedCrawl
}
automationGlobal.__PBD_NATIVE_IMPORT_COMPLETION_GUARD__ = true
automationGlobal.__PBD_AUTOMATION_STATUS__ = getAutomationStatus
automationGlobal.__PBD_AUTOMATION_PROFILE_ASSETS__ = getAutomationProfileAssets
automationGlobal.__PBD_AUTOMATION_PROFILE_ASSET_DATA__ =
  getAutomationProfileAssetData
automationGlobal.__PBD_AUTOMATION_DOWNLOAD_DIAGNOSTICS__ =
  getAutomationDownloadDiagnostics
automationGlobal.__PBD_AUTOMATION_CRAWL_DISCOVERY__ =
  getAutomationCrawlDiscovery
automationGlobal.__PBD_AUTOMATION_CRAWL_ID_LIST__ = getAutomationCrawlIdList
automationGlobal.__PBD_AUTOMATION_SET_CRAWL_ID_GATE__ = setAutomationCrawlIdGate
automationGlobal.__PBD_AUTOMATION_SET_KNOWN_OVERLAP__ =
  setAutomationKnownOverlap
automationGlobal.__PBD_AUTOMATION_ARM_CRAWL__ = armManagedCrawl
automationGlobal.__PBD_AUTOMATION_ABORT_CRAWL__ = abortManagedCrawl
