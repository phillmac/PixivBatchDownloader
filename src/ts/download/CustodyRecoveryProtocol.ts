import {
  canonical,
  custodyDigest,
  isHex,
  requireCustody,
} from './CustodyProtocol'
import {
  OutcomeOwner,
  OutcomeQueue,
  outcomeFields,
  validateBoundaryBits,
  validateOutcomeOwner,
  validateOutcomeQueue,
} from './QueueOutcomeProtocol'

/** 仅由现有主机监督器在证明旧进程不可再行动后写入；不是自动认领许可。 */
export const custodyRecoveryKey = 'ppbdCustodyRecoveryV1'

/** 私有授权绑定主机持久意图、原始所有者、已验证的新文档与精确断点。 */
export interface CustodyRecovery {
  schema: 1
  boundary: string
  preparation: string
  hostIntent: string
  source: OutcomeOwner
  target: OutcomeOwner
  identity: OutcomeQueue | null
  bits: string | null
}

/** 不从缺失字段推断空队列；无原生任务时只允许文档副产物核对。 */
export function validateCustodyRecovery(value: unknown): CustodyRecovery {
  const row = outcomeFields(
    value,
    'bits,boundary,hostIntent,identity,preparation,schema,source,target'
  )
  const source = validateOutcomeOwner(row.source),
    target = validateOutcomeOwner(row.target)
  requireCustody(
    row.schema === 1 &&
      isHex(row.boundary, 32) &&
      isHex(row.preparation) &&
      isHex(row.hostIntent) &&
      source.browserDocument !== target.browserDocument &&
      source.document !== target.document,
    'invalid startup recovery authority'
  )
  let identity: OutcomeQueue | null = null,
    bits: string | null = null
  if (row.identity === null) {
    requireCustody(row.bits === null, 'export recovery cannot bind native bits')
  } else {
    identity = validateOutcomeQueue(row.identity)
    validateBoundaryBits(
      identity,
      row.bits,
      typeof row.bits === 'string' && row.bits.includes('0')
        ? 'restart'
        : 'retire'
    )
    bits = row.bits
  }
  const result: CustodyRecovery = {
    schema: 1,
    boundary: row.boundary,
    preparation: row.preparation,
    hostIntent: row.hostIntent,
    source,
    target,
    identity,
    bits,
  }
  requireCustody(
    canonical(result) === canonical(row),
    'recovery fields changed'
  )
  custodyDigest(result)
  return result
}
