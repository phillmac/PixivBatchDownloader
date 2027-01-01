import {
  CopyIdentity,
  ExportAssociation,
  canonical,
  copyIntent,
  custodyDigest,
  hex,
  payloadDigest,
  requireCustody,
} from './CustodyProtocol'
import {
  hasLocalHandoff,
  validateCustodyRow,
} from '../serviceWorker/CustodyJournal'
import type { OutcomePosition } from './QueueOutcomeProtocol'

/** 每份载荷只发一次保存；有限只读查询允许恢复丢失的主机确认通知。 */
export const custodyProducerBudget = Object.freeze({
  handoffMs: 180000,
  readMs: 5000,
  polls: 180,
  transientReads: 2,
  intervalMs: 1000,
})

/** 每个生产者复用原生尝试的身份和写入屏障，不创建另一个下载控制器。 */
export interface CustodyProducerBinding {
  identity: OutcomePosition | ExportAssociation
  document: string
  diagnostic: string
  current: () => boolean
  write: (request: Record<string, unknown>) => Promise<unknown>
  read: (request: Record<string, unknown>) => Promise<unknown>
}

/** 副产物使用同一个受保护保存函数，成功返回必须表示主机已经接管。 */
export type AuxiliaryHandoff = (blob: Blob, archiveKey: string) => Promise<void>

/** 只重试明确的临时消息读取故障，所有权、记录损坏和未知错误立即停止。 */
export function transientRead(error: unknown) {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? error.message
      : String(error)
  return (
    message === 'Local custody read timed out' ||
    message ===
      'Could not establish connection. Receiving end does not exist.' ||
    message === 'The message port closed before a response was received.' ||
    message ===
      'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received'
  )
}

/** 保存一个全新副本；失败后保留持久意图和可能仍在读取的 Blob URL。 */
export async function saveCustodyCopy(
  binding: CustodyProducerBinding,
  blob: Blob,
  archiveKey: string,
  kind: CopyIdentity['kind']
) {
  const check = () =>
    requireCustody(binding.current(), 'producer ownership changed')
  check()
  const sha256 = await payloadDigest(blob, binding.current)
  const intent = copyIntent(hex(crypto.getRandomValues(new Uint8Array(16))), {
    ...binding.identity,
    kind,
    archive_key: archiveKey,
    bytes: blob.size,
    sha256,
  })
  check()
  const blobURL = URL.createObjectURL(blob)
  const intentDigest = custodyDigest(intent)
  const bound = {
    document: binding.document,
    copy: intent.copy,
    intentDigest,
  }
  let downloadId: number | undefined
  const validate = (value: unknown) => {
    check()
    const row = validateCustodyRow(value)
    requireCustody(
      row.copy === intent.copy &&
        canonical(row.intent) === canonical(intent) &&
        row.intentDigest === intentDigest &&
        row.owner.document === binding.document &&
        row.owner.diagnostic === binding.diagnostic &&
        row.owner.blobURL === blobURL &&
        row.owner.noReply === (kind === 'auxiliary') &&
        (downloadId === undefined || row.downloadId === downloadId),
      'producer acknowledgement changed'
    )
    downloadId = row.downloadId
    requireCustody(
      !['unresolved', 'retry'].includes(row.state),
      'copy requires recovery'
    )
    return row
  }

  // 写调用的预算由原生结果屏障提供；丢失回复不重新执行保存命令。
  let row = validate(
    await binding.write({
      msg: 'ppbd_custody_save',
      intent,
      document: binding.document,
      diagnostic: binding.diagnostic,
      noReply: kind === 'auxiliary',
      blobURL,
    })
  )
  const deadline = performance.now() + custodyProducerBudget.handoffMs
  let transientReads = 0
  for (let poll = 0; ; poll++) {
    check()
    if (hasLocalHandoff(row.state)) {
      URL.revokeObjectURL(blobURL)
      return row
    }
    requireCustody(
      poll < custodyProducerBudget.polls && performance.now() < deadline,
      'local handoff budget exhausted'
    )
    let timer: number | undefined
    let value: unknown
    let received = false
    try {
      value = await Promise.race([
        binding.read({ msg: 'ppbd_custody_read', ...bound }),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(
            () => reject(new Error('Local custody read timed out')),
            Math.min(custodyProducerBudget.readMs, deadline - performance.now())
          )
        }),
      ])
      received = true
    } catch (error) {
      check()
      if (
        !transientRead(error) ||
        ++transientReads > custodyProducerBudget.transientReads
      )
        throw error
    } finally {
      window.clearTimeout(timer)
    }
    check()
    // 内容、身份或完整性错误不能借用瞬时读取重试预算。
    if (received) row = validate(value)
    requireCustody(
      performance.now() < deadline,
      'local handoff budget exhausted'
    )
    if (!hasLocalHandoff(row.state))
      await new Promise<void>((resolve) =>
        window.setTimeout(resolve, custodyProducerBudget.intervalMs)
      )
  }
}
