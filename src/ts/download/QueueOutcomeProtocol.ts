import { custodyDigest, isHex, requireCustody } from './CustodyProtocol'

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
  | 'user-cancelled'

/** 每个位置最多开始八次受控尝试；未解决记录永不因预算耗尽而被删除。 */
export const outcomeLimits = Object.freeze({ attempts: 8, copies: 32 })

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
    ].includes(reason),
    'unknown outcome reason'
  )
  return 'unresolved'
}
