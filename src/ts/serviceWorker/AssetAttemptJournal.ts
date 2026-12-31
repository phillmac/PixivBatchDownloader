import browser from 'webextension-polyfill'
import {
  AssetAttempt,
  attemptReasons,
  attemptStages,
  cleanAttempt,
  mergeAttempt,
} from '../download/AssetAttemptEvidence'

/** 固定容量的私有存储键；普通完成记录不能淘汰稀有失败记录。 */
const STORAGE_KEY = 'ppbdAssetAttemptEvidenceV1'
/** 与实际保存任务绑定的快照，最多 256 项。 */
const attached = new Map<string, AssetAttempt>()
/** 序列化存储写入，避免 MV3 消息并发覆盖证据。 */
let writing: Promise<unknown> = Promise.resolve()
/** 等待中的记录数和诊断丢失计数。 */
let pending = 0,
  queueDrops = 0,
  failures = 0,
  conflicts = 0

/** 持久化字段也使用固定数值白名单，不向聚合报告透传任意存储值。 */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0
}

/** 已存记录必须精确有效；消息白名单的默认值不能静默修复损坏证据。 */
function storedAttempt(value: unknown): AssetAttempt | undefined {
  const record = cleanAttempt(value)
  if (!record || !value || typeof value !== 'object' || Array.isArray(value))
    return
  const raw = value as Record<string, unknown>
  if (
    Object.keys(raw).some(
      (key) => !Object.prototype.hasOwnProperty.call(record, key)
    )
  )
    return
  for (const key of Object.keys(record) as (keyof AssetAttempt)[]) {
    if (key !== 'stages' && raw[key] !== record[key]) return
  }
  const stages = raw.stages
  if (!stages || typeof stages !== 'object' || Array.isArray(stages)) return
  if (
    Object.keys(stages).length !== Object.keys(record.stages).length ||
    Object.entries(stages).some(
      ([key, at]) => record.stages[key as keyof AssetAttempt['stages']] !== at
    )
  )
    return
  return record
}

/** 读取未知存储封装；后续仍逐字段校验，避免类型断言接受任意记录。 */
async function readStored(): Promise<Record<string, unknown>> {
  const value = (await browser.storage.local.get(STORAGE_KEY))[STORAGE_KEY]
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid attempt journal')
  const stored = value as Record<string, unknown>
  if (
    stored.schema !== 1 ||
    !Array.isArray(stored.records) ||
    stored.records.length > 192 ||
    ['evictions', 'queueDrops', 'failures', 'conflicts'].some(
      (key) => stored[key] !== count(stored[key])
    )
  )
    throw new Error('Invalid attempt journal')
  const ids = new Set<string>()
  for (const row of stored.records) {
    const record = storedAttempt(row)
    if (!record || ids.has(record.id))
      throw new Error('Invalid attempt journal')
    ids.add(record.id)
  }
  return stored
}

/** 有界持久化；诊断异常永远不拒绝保存消息。 */
export function persistAssetAttempt(value: unknown) {
  let record: AssetAttempt | undefined
  try {
    record = cleanAttempt(value)
  } catch {
    /* 不读取异常属性。 */
  }
  if (!record) return Promise.resolve({ stored: false })
  if (pending >= 32) {
    queueDrops++
    return Promise.resolve({ stored: false })
  }
  pending++
  const write = async () => {
    try {
      const stored = await readStored()
      const rows: AssetAttempt[] = []
      const input: unknown[] = Array.isArray(stored?.records)
        ? stored.records.slice(-192)
        : []
      for (const row of input) {
        const clean = cleanAttempt(row)
        if (clean) rows.push(clean)
      }
      const index = rows.findIndex((r) => r.id === record!.id)
      let merged: AssetAttempt
      try {
        merged = mergeAttempt(index < 0 ? undefined : rows[index], record!)
      } catch {
        conflicts++
        return { stored: false }
      }
      if (index >= 0) rows.splice(index, 1)
      rows.push(merged)
      const rare = rows.filter((r) => r.rare),
        recent = rows.filter((r) => !r.rare)
      const previousEvictions = count(stored?.evictions)
      const evictions =
        previousEvictions +
        Math.max(0, rare.length - 128) +
        Math.max(0, recent.length - 64)
      const dropped = queueDrops,
        failed = failures,
        conflicting = conflicts
      await browser.storage.local.set({
        [STORAGE_KEY]: {
          schema: 1,
          records: [...rare.slice(-128), ...recent.slice(-64)],
          evictions,
          queueDrops: count(stored?.queueDrops) + dropped,
          failures: count(stored?.failures) + failed,
          conflicts: count(stored?.conflicts) + conflicting,
        },
      })
      queueDrops -= dropped
      failures -= failed
      conflicts -= conflicting
      return { stored: true }
    } catch {
      failures++
      return { stored: false }
    } finally {
      pending--
    }
  }
  const result = writing.then(write, write)
  writing = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

/** 只绑定来自当前保存消息的记录，不按作品标识猜测关联。 */
export function attachAssetAttempt(
  tab: number,
  diagnosticId: string | undefined,
  value: unknown
) {
  try {
    const record = cleanAttempt(value)
    if (!diagnosticId || !record) return
    attached.set(`${tab}:${diagnosticId}`, record)
    if (attached.size > 256) {
      attached.delete(attached.keys().next().value!)
      queueDrops++
    }
  } catch {
    failures++
  }
}

/** 从真正的浏览器保存结果记录完成/失败，不能从 HTTP 200 推断保存完成。 */
export function workerAssetStage(
  tab: number,
  diagnosticId: string | undefined,
  stage: string
) {
  try {
    if (!diagnosticId) return
    const key = `${tab}:${diagnosticId}`,
      record = attached.get(key)
    if (!record) return
    if (
      stage === 'browser-download-complete' ||
      stage === 'browser-download-error' ||
      stage === 'browser-download-create-pending' ||
      stage === 'browser-download-created' ||
      stage === 'browser-download-create-rejected' ||
      stage === 'save-request-deduplicated'
    ) {
      record.stages[stage] = Date.now()
      if (
        stage === 'browser-download-error' ||
        stage === 'browser-download-create-rejected' ||
        stage === 'save-request-deduplicated'
      )
        record.rare = true
      void persistAssetAttempt(record)
    }
    if (
      stage === 'result-message-resolved' ||
      stage === 'result-delivery-failed'
    )
      attached.delete(key)
  } catch {
    failures++
  }
}

/** 聚合只覆盖有界保留记录，明确报告淘汰与存储覆盖缺口。 */
export async function assetAttemptSummary() {
  try {
    const stored = await readStored()
    const rows = (
      Array.isArray(stored?.records) ? stored.records.slice(-192) : []
    )
      .map(cleanAttempt)
      .filter(Boolean) as AssetAttempt[]
    const documents = new Map<string, { drops: number; failures: number }>()
    for (const record of rows) {
      const key = record.id.split(':')[0],
        previous = documents.get(key)
      documents.set(key, {
        drops: Math.max(previous?.drops || 0, record.pageDrops),
        failures: Math.max(previous?.failures || 0, record.pageFailures),
      })
    }
    return {
      schema: 1,
      retainedOnly: true,
      retained: rows.length,
      rare: rows.filter((r) => r.rare).length,
      evictions: count(stored?.evictions),
      pending,
      queueDrops: count(stored?.queueDrops) + queueDrops,
      failures: count(stored?.failures) + failures,
      conflicts: count(stored?.conflicts) + conflicts,
      retainedDocumentLosses: [...documents.values()].reduce(
        (sum, item) => ({
          drops: sum.drops + item.drops,
          failures: sum.failures + item.failures,
        }),
        { drops: 0, failures: 0 }
      ),
      successfulResponses: rows.filter((r) => r.status === 200).length,
      stages: Object.fromEntries(
        attemptStages.map((stage) => [
          stage,
          rows.filter((r) => r.stages[stage] !== undefined).length,
        ])
      ),
      reasons: Object.fromEntries(
        attemptReasons.map((reason) => [
          reason,
          rows.filter((r) => r.reason === reason).length,
        ])
      ),
    }
  } catch {
    return { unavailable: true, failures: ++failures }
  }
}
