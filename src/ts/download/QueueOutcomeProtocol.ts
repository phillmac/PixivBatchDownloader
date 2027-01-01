import {
  custodyDigest,
  isHex,
  isBrowserDocument,
  requireCustody,
} from './CustodyProtocol'

/** 浏览器提供的文档身份与原生队列代次共同标识当前所有者。 */
export interface OutcomeOwner {
  tab: number
  browserDocument: string
  document: string
}

/** 原生任务和有序版本摘要共同标识一个队列，不复用已排空队列的身份。 */
export interface OutcomeQueue {
  schema: 1
  queue: string
  task: number
  ordered: string
  total: number
}

/** 私有位置身份；不能用同一作品的另一个页面或版本抵偿本位置。 */
export interface OutcomePosition {
  queue: string
  position: number
  work: string
  page: number
  version: string
}

/** 本次原生尝试的结果。历史命中和签出状态下的 404 不声称已有安全副本。 */
export type OutcomeStatus =
  'saved' | 'history-only' | 'filtered' | 'unresolved' | 'cancelled'

/** 固定原因枚举，禁止把 URL、文件名或错误正文写入结果摘要。 */
export type OutcomeReason =
  | 'complete'
  | 'duplicate'
  | 'size'
  | 'color'
  | 'widthHeight'
  | 'excludedType'
  | '404'
  | 'cached404'
  | '500'
  | 'browser-save-failed'
  | 'download-failed'
  | 'storage-deferred'
  | 'recovered-interruption'
  | 'user-cancelled'

/** 每个位置最多开始八次受控尝试；未解决记录永不因预算耗尽而被删除。 */
export const outcomeLimits = Object.freeze({ attempts: 8, copies: 32 })

/** 每队列限制恢复边界数；只保留位图和摘要，不复制作品元数据。 */
export const boundaryLimits = Object.freeze({ positions: 10000, records: 32 })

/** 封口保留原始所有者，认领回执另外记录；历史尝试和副本不改写。 */
export interface QueueBoundary {
  schema: 1
  boundary: string
  identity: OutcomeQueue
  owner: OutcomeOwner
  preparation: string
  bits: string
  purpose: 'restart' | 'retire'
  outcomes: string
  digest: string
  adopted?: OutcomeOwner
}

/** 与 worker 单份副本使用相同的精确文档检查。 */
export function validateOutcomeOwner(value: unknown): OutcomeOwner {
  const row = outcomeFields(value, 'browserDocument,document,tab')
  requireCustody(
    Number.isSafeInteger(row.tab) &&
      Number(row.tab) >= 0 &&
      isBrowserDocument(row.browserDocument) &&
      typeof row.document === 'string' &&
      /^[0-9:-]{1,200}$/.test(row.document),
    'invalid outcome owner'
  )
  return {
    tab: Number(row.tab),
    browserDocument: row.browserDocument,
    document: row.document,
  }
}

/** 仅接受完整的二进制已提交位图，重启仍须有待处理项。 */
export function validateBoundaryBits(
  identity: OutcomeQueue,
  bits: unknown,
  purpose: unknown
): asserts bits is string {
  requireCustody(
    identity.total <= boundaryLimits.positions &&
      typeof bits === 'string' &&
      bits.length === identity.total &&
      /^[01]+$/.test(bits) &&
      ((purpose === 'restart' && bits.includes('0')) ||
        (purpose === 'retire' && !bits.includes('0'))),
    'invalid native boundary bitmap or purpose'
  )
}

/** 摘要绑定原封口；认领不改变它，不能换位图或重新解释旧结果。 */
export function validateQueueBoundary(value: unknown): QueueBoundary {
  const fields =
    value && typeof value === 'object' && 'adopted' in value
      ? 'adopted,bits,boundary,digest,identity,outcomes,owner,preparation,purpose,schema'
      : 'bits,boundary,digest,identity,outcomes,owner,preparation,purpose,schema'
  const row = outcomeFields(value, fields)
  const identity = validateOutcomeQueue(row.identity),
    owner = validateOutcomeOwner(row.owner)
  validateBoundaryBits(identity, row.bits, row.purpose)
  requireCustody(
    row.schema === 1 &&
      isHex(row.boundary, 32) &&
      isHex(row.preparation) &&
      isHex(row.outcomes) &&
      isHex(row.digest),
    'invalid boundary record'
  )
  const result = {
    schema: 1 as const,
    boundary: row.boundary,
    identity,
    owner,
    preparation: row.preparation,
    bits: row.bits,
    purpose: row.purpose as QueueBoundary['purpose'],
    outcomes: row.outcomes,
  }
  requireCustody(
    custodyDigest(result) === row.digest,
    'boundary digest changed'
  )
  if (row.adopted !== undefined) {
    const adopted = validateOutcomeOwner(row.adopted)
    requireCustody(
      adopted.browserDocument !== owner.browserDocument &&
        adopted.document !== owner.document,
      'invalid successor document'
    )
    return { ...result, digest: row.digest, adopted }
  }
  return { ...result, digest: row.digest }
}

/** 只接受精确字段，防止调用方把多余的敏感内容混入私有持久协议。 */
export function outcomeFields(value: unknown, fields: string) {
  requireCustody(
    value && typeof value === 'object' && !Array.isArray(value),
    'missing outcome record'
  )
  requireCustody(
    Object.keys(value).sort().join(',') === fields,
    'outcome record fields'
  )
  return value as Record<string, unknown>
}

/** 使用既有 checkpoint 的有序摘要，避免再次复制整份作品元数据。 */
export function outcomeQueue(task: number, ordered: string, total: number) {
  requireCustody(
    Number.isSafeInteger(task) &&
      task > 0 &&
      isHex(ordered) &&
      Number.isSafeInteger(total) &&
      total > 0,
    'invalid outcome queue'
  )
  const identity = { schema: 1 as const, task, ordered, total }
  return { ...identity, queue: custodyDigest(identity) }
}

/** 恢复或消息处理时重新验证队列的不可变绑定。 */
export function validateOutcomeQueue(value: unknown): OutcomeQueue {
  const row = outcomeFields(value, 'ordered,queue,schema,task,total')
  requireCustody(
    row.schema === 1 &&
      typeof row.task === 'number' &&
      typeof row.ordered === 'string' &&
      typeof row.total === 'number',
    'invalid outcome queue fields'
  )
  const result = outcomeQueue(row.task, row.ordered, row.total)
  requireCustody(row.queue === result.queue, 'changed outcome queue')
  return result
}

/** 位置必须显式携带作品、页码和版本，不从文件名猜测身份。 */
export function validateOutcomePosition(value: unknown): OutcomePosition {
  const row = outcomeFields(value, 'page,position,queue,version,work')
  requireCustody(isHex(row.queue) && isHex(row.version), 'outcome digest')
  requireCustody(
    Number.isSafeInteger(row.position) &&
      Number(row.position) >= 0 &&
      Number.isSafeInteger(row.page) &&
      Number(row.page) >= 0,
    'outcome position or page'
  )
  requireCustody(
    typeof row.work === 'string' && /^[1-9][0-9]{0,19}$/.test(row.work),
    'outcome work'
  )
  return {
    queue: row.queue,
    position: Number(row.position),
    work: row.work,
    page: Number(row.page),
    version: row.version,
  }
}

/** 一个原因只有一个含义；未知原因不得被正规化成成功。 */
export function outcomeStatus(reason: OutcomeReason): OutcomeStatus {
  if (reason === 'complete') return 'saved'
  if (reason === 'duplicate') return 'history-only'
  if (['size', 'color', 'widthHeight', 'excludedType'].includes(reason))
    return 'filtered'
  if (reason === 'user-cancelled') return 'cancelled'
  requireCustody(
    [
      '404',
      'cached404',
      '500',
      'browser-save-failed',
      'download-failed',
      'storage-deferred',
      'recovered-interruption',
    ].includes(reason),
    'unknown outcome reason'
  )
  return 'unresolved'
}
