import { getAutomationCommands } from './AutomationCommands'
import { getAutomationCommandBindings } from './AutomationCommandBindings'
import { assetScope } from './MissingAssets'
import { downloadRecord } from './DownloadRecord'
import { resume } from './Resume'
import { store } from '../store/Store'
import { settings } from '../setting/Settings'
import { assetVersionFields } from './AssetVersion'
import { nativeOutcomes } from './NativeOutcomes'

/** 用固定大小分块生成有序文件、账号及版本指纹，避免创建整份结果的 JSON 副本。 */
async function batchDigest(account: string) {
  const hash = async (s: string) => {
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(s)
    )
    return Array.from(new Uint8Array(bytes), (x) =>
      x.toString(16).padStart(2, '0')
    ).join('')
  }
  const rows = store.result
  const parts: string[] = []
  for (let i = 0; i < rows.length; i += 1000) {
    parts.push(
      await hash(
        JSON.stringify(rows.slice(i, i + 1000).map(assetVersionFields))
      )
    )
  }
  return hash(
    JSON.stringify([
      account,
      settings.imageSize,
      settings.deduplication,
      settings.DonotCrawlAlreadyDownloadedWorks,
      settings.downloadUgoiraFirst,
      parts,
    ])
  )
}

/** 无写操作；只向隔离上下文提供已提交的、没有活动下载的断点。 */
export async function batchCheckpoint() {
  const custody = nativeOutcomes.snapshot()
  const {
    status: s,
    ready,
    downloadReady,
    token,
    url,
  } = await getAutomationCommands()
  const account = assetScope(store.loggedUserID)
  const d = s.durable
  const c = s.controller
  if (
    !ready ||
    !downloadReady ||
    !d ||
    !['READY', 'PAUSED_RESUMABLE'].includes(s.phase) ||
    s.requiresReload ||
    s.managedArm ||
    s.managedOperation?.state === 'crawling' ||
    settings.autoStartDownload ||
    settings.bmkAfterDL ||
    !account ||
    !downloadRecord.writesSettled ||
    custody.pendingWrites !== 0 ||
    custody.failed ||
    c.busy ||
    c.downloading ||
    c.taskCount !== 0 ||
    c.waitingCount !== 0 ||
    d.inProgress !== 0 ||
    d.pending < 1 ||
    d.pending !== c.remainingDownload ||
    d.total !== c.resultLength ||
    d.url !== url ||
    d.URLWhenCrawlStart !== url ||
    d.completed + d.pending !== d.total ||
    (s.phase === 'READY' && d.completed !== 0)
  )
    return null
  const bits = await resume.committedStates(d.id)
  if (!bits || bits.length !== d.total) return null
  let completed = 0
  for (const bit of bits) if (bit === '1') completed++
  if (completed !== d.completed) return null
  const digest = await batchDigest(account)
  if (
    !downloadRecord.writesSettled ||
    JSON.stringify(custody) !== JSON.stringify(nativeOutcomes.snapshot()) ||
    account !== assetScope(store.loggedUserID) ||
    token !== getAutomationCommandBindings().token ||
    url !== location.href.split('#')[0]
  )
    return null
  return {
    schema: 1,
    taskId: d.id,
    total: d.total,
    completed: d.completed,
    queueIdentity: s.queueIdentity,
    digest,
    bits,
    token,
    url,
    phase: s.phase,
    reason: c.pauseReason,
    batchEnd: c.batchEnd,
    custody,
  }
}

/** 旧扩展缺少此入口，编排器必须拒绝启动。 */
const scope = globalThis as typeof globalThis & {
  __PBD_AUTOMATION_BATCH_CHECKPOINT__?: typeof batchCheckpoint
}
scope.__PBD_AUTOMATION_BATCH_CHECKPOINT__ = batchCheckpoint
