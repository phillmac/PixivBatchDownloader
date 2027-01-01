import { getAutomationCommands } from './AutomationCommands'
import {
  consumeAutomationCommandToken,
  getAutomationCommandBindings,
} from './AutomationCommandBindings'
import { assetScope } from './MissingAssets'
import { downloadRecord } from './DownloadRecord'
import { resume } from './Resume'
import { store } from '../store/Store'
import { settings } from '../setting/Settings'
import { assetVersionFields } from './AssetVersion'
import {
  NativeLifecycleCheckpoint,
  NativeLifecycleRequest,
  nativeOutcomes,
} from './NativeOutcomes'
import { canonical, requireCustody } from './CustodyProtocol'
import { outcomeFields } from './QueueOutcomeProtocol'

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
async function readNativeCheckpoint(terminal = false) {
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
    !(
      terminal
        ? ['READY', 'PAUSED_RESUMABLE', 'IDLE']
        : ['READY', 'PAUSED_RESUMABLE']
    ).includes(s.phase) ||
    s.requiresReload ||
    s.managedArm ||
    s.managedOperation?.state === 'crawling' ||
    settings.autoStartDownload ||
    settings.bmkAfterDL ||
    !account ||
    !downloadRecord.writesSettled ||
    !resume.writesSettled ||
    custody.pendingWrites !== 0 ||
    custody.failed ||
    c.busy ||
    c.downloading ||
    c.taskCount !== 0 ||
    c.waitingCount !== 0 ||
    d.inProgress !== 0 ||
    (terminal ? d.pending !== 0 : d.pending < 1) ||
    d.pending !== c.remainingDownload ||
    d.total !== c.resultLength ||
    d.url !== url ||
    d.URLWhenCrawlStart !== url ||
    d.completed + d.pending !== d.total ||
    (!terminal && s.phase === 'READY' && d.completed !== 0)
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
    !resume.writesSettled ||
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

/** 保持既有批次查询契约：只返回仍有待处理项的可恢复断点。 */
export function batchCheckpoint() {
  return readNativeCheckpoint()
}

/** 完成队列可生成退役封口，但此读取不会删除或重导入任何任务。 */
export function custodyCheckpoint(purpose: 'restart' | 'retire' = 'restart') {
  requireCustody(
    ['restart', 'retire'].includes(purpose),
    'invalid checkpoint purpose'
  )
  return readNativeCheckpoint(purpose === 'retire')
}

/** 生命周期许可绑定原生断点、文档、URL 和既有一次性命令号。 */
interface NativeLifecyclePermit extends NativeLifecycleCheckpoint {
  token: string
  url: string
}

/** 不允许两个异步命令在同一次读取之后同时冻结或认领队列。 */
let nativeLifecycleRunning = false

/** 从完整检查结果提取固定字段，避免把诊断或 UI 状态当作所有权。 */
function lifecycleIdentity(
  checkpoint: NativeLifecycleCheckpoint
): NativeLifecycleCheckpoint {
  return {
    taskId: checkpoint.taskId,
    digest: checkpoint.digest,
    total: checkpoint.total,
    completed: checkpoint.completed,
    queueIdentity: checkpoint.queueIdentity,
    bits: checkpoint.bits,
  }
}

/** 单次命令只操作既有任务的 custody；任何丢失回执只能选择只读 reconcile。 */
export async function runNativeLifecycle(command: {
  operation:
    | NativeLifecycleRequest
    | { command: 'reconcile' }
    | { command: 'retire'; boundary: string; digest: string }
  checkpoint: NativeLifecyclePermit
}) {
  outcomeFields(command, 'checkpoint,operation')
  const { operation, checkpoint } = command
  outcomeFields(
    checkpoint,
    'bits,completed,digest,queueIdentity,taskId,token,total,url'
  )
  requireCustody(
    operation &&
      ['arm', 'seal', 'adopt', 'reconcile', 'retire'].includes(
        operation.command
      ),
    'invalid native lifecycle command'
  )
  outcomeFields(
    operation,
    operation.command === 'seal'
      ? 'boundary,command,purpose'
      : operation.command === 'adopt' || operation.command === 'retire'
        ? 'boundary,command,digest'
        : 'command'
  )
  requireCustody(
    !nativeLifecycleRunning &&
      typeof checkpoint.token === 'string' &&
      typeof checkpoint.url === 'string',
    'native lifecycle busy or invalid permit'
  )
  nativeLifecycleRunning = true
  let frozen = false
  try {
    const terminal = checkpoint.completed === checkpoint.total
    const before = await readNativeCheckpoint(terminal)
    requireCustody(
      before &&
        before.token === checkpoint.token &&
        before.url === checkpoint.url &&
        canonical(lifecycleIdentity(before)) ===
          canonical(lifecycleIdentity(checkpoint)) &&
        checkpoint.token === getAutomationCommandBindings().token,
      'native lifecycle checkpoint mismatch'
    )
    resume.holdCheckpoint(checkpoint.taskId)
    frozen = true
    consumeAutomationCommandToken()
    const token = getAutomationCommandBindings().token
    const current = async () => {
      const after = await readNativeCheckpoint(terminal)
      return (
        !!after &&
        after.token === token &&
        after.url === checkpoint.url &&
        canonical(lifecycleIdentity(after)) ===
          canonical(lifecycleIdentity(checkpoint))
      )
    }
    if (operation.command === 'retire') {
      const custody = JSON.stringify(nativeOutcomes.snapshot()),
        configuration = JSON.stringify([store.loggedUserID, settings])
      const boundary = await nativeOutcomes.retirementBoundary(
        lifecycleIdentity(checkpoint),
        operation.boundary,
        operation.digest,
        current
      )
      const receipt = await resume.retireCheckpoint(
        lifecycleIdentity(checkpoint),
        boundary,
        () =>
          token === getAutomationCommandBindings().token &&
          checkpoint.url === location.href.split('#')[0] &&
          downloadRecord.writesSettled &&
          JSON.stringify(nativeOutcomes.snapshot()) === custody &&
          JSON.stringify([store.loggedUserID, settings]) === configuration
      )
      return { schema: 1, state: 'retired' as const, receipt }
    }
    const result =
      operation.command === 'reconcile'
        ? await nativeOutcomes.reconcileLifecycle(
            lifecycleIdentity(checkpoint),
            current
          )
        : await nativeOutcomes.transition(
            operation,
            lifecycleIdentity(checkpoint),
            current
          )
    if (result.state === 'active') resume.releaseCheckpoint(checkpoint.taskId)
    return { schema: 1, ...result }
  } catch (error) {
    if (frozen) nativeOutcomes.holdLifecycleFailure()
    throw error
  } finally {
    nativeLifecycleRunning = false
  }
}

/** 不需要旧文档或旧命令号；恢复方核对主机意图和不可变 worker 封口。 */
export function custodyRetirement(taskId: number, boundary: string) {
  return resume.retiredCheckpoint(taskId, boundary)
}

/** 旧扩展缺少此入口，编排器必须拒绝启动。 */
const scope = globalThis as typeof globalThis & {
  __PBD_AUTOMATION_BATCH_CHECKPOINT__?: typeof batchCheckpoint
  __PBD_AUTOMATION_CUSTODY_CHECKPOINT__?: typeof custodyCheckpoint
  __PBD_AUTOMATION_CUSTODY_COMMAND__?: typeof runNativeLifecycle
  __PBD_AUTOMATION_CUSTODY_RETIREMENT__?: typeof custodyRetirement
}
scope.__PBD_AUTOMATION_BATCH_CHECKPOINT__ = batchCheckpoint
scope.__PBD_AUTOMATION_CUSTODY_CHECKPOINT__ = custodyCheckpoint
scope.__PBD_AUTOMATION_CUSTODY_COMMAND__ = runNativeLifecycle
scope.__PBD_AUTOMATION_CUSTODY_RETIREMENT__ = custodyRetirement
