import {
  custodyDigest,
  custodyLimits,
  isHex,
  requireCustody,
} from './CustodyProtocol'
import { outcomeFields, outcomeLimits } from './QueueOutcomeProtocol'

/** 主机在已经核对的空闲边界提交预算；不是归档完成或磁盘空间的自证。 */
export const custodyCapacityKey = 'ppbdCustodyCapacityGrantV1'

/** 为载荷、临时/最终文件和有界目录元数据预留；主机另留 profile 等空间。 */
export const capacityLimits = Object.freeze({
  copies: 1000000,
  bytes: 2 ** 50,
  overhead: 256 * 1024,
  payloadCopies: 2,
})

/** 每次预算只接受前一持久状态的精确摘要，旧消息不能补充已消费额度。 */
export interface CapacityGrant {
  schema: 1
  grant: string
  preparation: string
  previous: string | null
  bytes: number
  copies: number
}

/** 单个持久行覆盖全部文档；已交接或重试副本也不退回实际写入额度。 */
export interface CapacityState {
  id: 'current'
  schema: 1
  grant: CapacityGrant
  heldBytes: number
  heldCopies: number
  spentBytes: number
  spentCopies: number
  digest: string
}

/** 原生尝试先预留最坏情况；拒绝也持久化，才能在 GET 前安全暂停。 */
export interface CapacityReservation {
  schema: 1
  attempt: string
  grant: string
  granted: boolean
  ended: boolean
  heldBytes: number
  heldCopies: number
  spentBytes: number
  spentCopies: number
  digest: string
}

/** 预算拒绝是已证明没有开始该次请求的控制结果，不是不确定的保存回执。 */
export class CapacityUnavailable extends Error {
  /** 错误正文固定，不泄露作品、文件名或主机路径。 */
  constructor() {
    super('Local custody: storage budget exhausted')
    this.name = 'CapacityUnavailable'
  }
}

/** 拒绝非整数、负值、溢出或多余字段。 */
export function capacityGrant(value: unknown): CapacityGrant {
  const row = outcomeFields(
    value,
    'bytes,copies,grant,preparation,previous,schema'
  )
  requireCustody(
    row.schema === 1 &&
      isHex(row.grant, 32) &&
      isHex(row.preparation) &&
      (row.previous === null || isHex(row.previous)) &&
      Number.isSafeInteger(row.bytes) &&
      Number(row.bytes) >= 0 &&
      Number(row.bytes) <= capacityLimits.bytes &&
      Number.isSafeInteger(row.copies) &&
      Number(row.copies) >= 0 &&
      Number(row.copies) <= capacityLimits.copies,
    'invalid capacity grant'
  )
  return {
    schema: 1,
    grant: row.grant,
    preparation: row.preparation,
    previous: row.previous,
    bytes: Number(row.bytes),
    copies: Number(row.copies),
  }
}

/** 一份副本的确定性上界，空辅助文件仍需要目录和元数据预算。 */
export function copyCapacity(bytes: number) {
  requireCustody(
    Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= custodyLimits.file,
    'invalid capacity payload length'
  )
  return bytes * capacityLimits.payloadCopies + capacityLimits.overhead
}

/** 新尝试的所有支持副本均先占预算，不依赖历史平均文件大小。 */
export const attemptCapacity = Object.freeze({
  bytes: outcomeLimits.copies * copyCapacity(custodyLimits.file),
  copies: outcomeLimits.copies,
})

/** 核对持久计数及摘要；损坏行不能被解释成一个空预算。 */
export function capacityState(value: unknown): CapacityState {
  const row = outcomeFields(
    value,
    'digest,grant,heldBytes,heldCopies,id,schema,spentBytes,spentCopies'
  )
  const grant = capacityGrant(row.grant)
  requireCustody(
    row.id === 'current' &&
      row.schema === 1 &&
      ['heldBytes', 'heldCopies', 'spentBytes', 'spentCopies'].every(
        (k) => Number.isSafeInteger(row[k]) && Number(row[k]) >= 0
      ) &&
      Number(row.heldBytes) + Number(row.spentBytes) <= grant.bytes &&
      Number(row.heldCopies) + Number(row.spentCopies) <= grant.copies,
    'invalid capacity state'
  )
  const { digest, ...payload } = row
  requireCustody(
    digest === custodyDigest(payload),
    'capacity state digest changed'
  )
  return {
    id: 'current',
    schema: 1,
    grant,
    heldBytes: Number(row.heldBytes),
    heldCopies: Number(row.heldCopies),
    spentBytes: Number(row.spentBytes),
    spentCopies: Number(row.spentCopies),
    digest: String(digest),
  }
}

/** 尝试预算的原身份不可变；结束后不得仍持有可用写额度。 */
export function capacityReservation(value: unknown): CapacityReservation {
  const row = outcomeFields(
    value,
    'attempt,digest,ended,grant,granted,heldBytes,heldCopies,schema,spentBytes,spentCopies'
  )
  requireCustody(
    row.schema === 1 &&
      isHex(row.attempt, 32) &&
      isHex(row.grant, 32) &&
      typeof row.granted === 'boolean' &&
      typeof row.ended === 'boolean' &&
      ['heldBytes', 'heldCopies', 'spentBytes', 'spentCopies'].every(
        (k) => Number.isSafeInteger(row[k]) && Number(row[k]) >= 0
      ) &&
      Number(row.heldBytes) + Number(row.spentBytes) <= attemptCapacity.bytes &&
      Number(row.heldCopies) + Number(row.spentCopies) <=
        attemptCapacity.copies &&
      (row.granted ||
        !(
          row.heldBytes ||
          row.heldCopies ||
          row.spentBytes ||
          row.spentCopies
        )) &&
      (!row.ended || !(row.heldBytes || row.heldCopies)),
    'invalid capacity reservation'
  )
  const { digest, ...payload } = row
  requireCustody(
    digest === custodyDigest(payload),
    'capacity reservation digest changed'
  )
  return {
    schema: 1,
    attempt: row.attempt,
    grant: row.grant,
    granted: row.granted,
    ended: row.ended,
    heldBytes: Number(row.heldBytes),
    heldCopies: Number(row.heldCopies),
    spentBytes: Number(row.spentBytes),
    spentCopies: Number(row.spentCopies),
    digest: String(digest),
  }
}

/** 只更新同一事务中的计数，调用方必须等待严格事务提交。 */
export function capacityDigest<T extends { digest: string }>(value: T): T {
  const { digest: _digest, ...payload } = value
  return { ...value, digest: custodyDigest(payload) }
}

/** 预留完整尝试预算，拒绝行与原生 pending 尝试必须在同一事务提交。 */
export function reserveCapacity(state: CapacityState, attempt: string) {
  capacityState(state)
  requireCustody(isHex(attempt, 32), 'invalid capacity attempt')
  const granted =
    state.grant.bytes - state.heldBytes - state.spentBytes >=
      attemptCapacity.bytes &&
    state.grant.copies - state.heldCopies - state.spentCopies >=
      attemptCapacity.copies
  const reservation = capacityReservation(
    capacityDigest({
      schema: 1 as const,
      attempt,
      grant: state.grant.grant,
      granted,
      ended: false,
      heldBytes: granted ? attemptCapacity.bytes : 0,
      heldCopies: granted ? attemptCapacity.copies : 0,
      spentBytes: 0,
      spentCopies: 0,
      digest: '',
    })
  )
  return {
    reservation,
    state: capacityState(
      capacityDigest({
        ...state,
        heldBytes: state.heldBytes + reservation.heldBytes,
        heldCopies: state.heldCopies + reservation.heldCopies,
      })
    ),
  }
}

/** 实际副本从预留转为已消费；交接/上传/重试不会自动退还已消费的额度。 */
export function spendCapacity(
  state: CapacityState,
  reservation: CapacityReservation | null,
  bytes: number
) {
  capacityState(state)
  const cost = copyCapacity(bytes)
  if (reservation) {
    capacityReservation(reservation)
    requireCustody(
      reservation.granted &&
        !reservation.ended &&
        reservation.grant === state.grant.grant &&
        reservation.heldBytes >= cost &&
        reservation.heldCopies >= 1,
      'attempt capacity unavailable'
    )
    return {
      state: capacityState(
        capacityDigest({
          ...state,
          heldBytes: state.heldBytes - cost,
          heldCopies: state.heldCopies - 1,
          spentBytes: state.spentBytes + cost,
          spentCopies: state.spentCopies + 1,
        })
      ),
      reservation: capacityReservation(
        capacityDigest({
          ...reservation,
          heldBytes: reservation.heldBytes - cost,
          heldCopies: reservation.heldCopies - 1,
          spentBytes: reservation.spentBytes + cost,
          spentCopies: reservation.spentCopies + 1,
        })
      ),
    }
  }
  requireCustody(
    state.grant.bytes - state.heldBytes - state.spentBytes >= cost &&
      state.grant.copies - state.heldCopies - state.spentCopies >= 1,
    'copy capacity unavailable'
  )
  return {
    state: capacityState(
      capacityDigest({
        ...state,
        spentBytes: state.spentBytes + cost,
        spentCopies: state.spentCopies + 1,
      })
    ),
    reservation: null,
  }
}

/** 终止尝试只退还没有发出保存意图的部分；已经保留的 bytes 永不隐式释放。 */
export function finishCapacity(
  state: CapacityState,
  reservation: CapacityReservation
) {
  capacityState(state)
  capacityReservation(reservation)
  requireCustody(
    !reservation.ended && reservation.grant === state.grant.grant,
    'capacity finalization changed'
  )
  return {
    state: capacityState(
      capacityDigest({
        ...state,
        heldBytes: state.heldBytes - reservation.heldBytes,
        heldCopies: state.heldCopies - reservation.heldCopies,
      })
    ),
    reservation: capacityReservation(
      capacityDigest({
        ...reservation,
        ended: true,
        heldBytes: 0,
        heldCopies: 0,
      })
    ),
  }
}
