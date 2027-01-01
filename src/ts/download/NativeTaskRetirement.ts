import { sha256 } from '@noble/hashes/sha2.js'
import { custodyDigest, hex, isHex, requireCustody } from './CustodyProtocol'
import type { NativeLifecycleCheckpoint } from './NativeOutcomes'
import { boundaryLimits } from './QueueOutcomeProtocol'
import type { Result } from '../store/StoreType'

/** 退役只移走活动索引；原始元数据、位图和全部结果分块仍可恢复。 */
export interface NativeTaskRetirement {
  schema: 1
  id: string
  checkpoint: NativeLifecycleCheckpoint & { url: string }
  boundary: string
  boundaryDigest: string
  preparation: string
  metadata: string
  membership: string
  generation: number
  digest: string
}

/** 活动元数据采用原生格式；日期的 JSON 表示保留原始时间精度。 */
interface RetainedMeta {
  id: number
  url: string
  URLWhenCrawlStart: string
  part: number
}

/** 提交输入来自已冻结的精确原生断点，不能根据单独的计数退役。 */
export interface RetirementSource {
  checkpoint: NativeTaskRetirement['checkpoint']
  boundary: string
  boundaryDigest: string
  preparation: string
  metadata: string
  results: Result[]
  current: () => boolean
}

/** 单个现有数据库事务核对并保留任务；只读恢复从不重发移除活动索引。 */
export function nativeTaskRetirement(
  db: IDBDatabase,
  taskId: number,
  boundary: string,
  source?: RetirementSource
): Promise<NativeTaskRetirement | null> {
  requireCustody(
    Number.isSafeInteger(taskId) && taskId > 0 && isHex(boundary, 32),
    'invalid retirement query'
  )
  const id = `retired-task:${taskId}`
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      ['taskMeta', 'taskStates', 'taskData', 'resumeControl'],
      source ? 'readwrite' : 'readonly',
      { durability: 'strict' }
    )
    let error: unknown,
      result: NativeTaskRetirement | null = null
    const fail = (reason: unknown) => {
      error = reason
      tx.abort()
    }
    const safely = (action: () => void) => {
      try {
        action()
      } catch (reason) {
        fail(reason)
      }
    }
    tx.onabort = () =>
      reject(
        error || tx.error || new Error('Native retirement transaction aborted')
      )
    tx.onerror = () => {
      error ||= tx.error
    }
    tx.oncomplete = () => resolve(result)
    const control = tx.objectStore('resumeControl'),
      metaStore = tx.objectStore('taskMeta'),
      query = control.get(id)
    query.onsuccess = () =>
      safely(() => {
        const saved = query.result as NativeTaskRetirement | undefined
        if (!source && !saved) return
        requireCustody(
          !source || !saved,
          'native task already retired; read the receipt'
        )
        if (saved) {
          const { digest, ...payload } = saved
          requireCustody(
            saved.schema === 1 &&
              saved.id === id &&
              saved.boundary === boundary &&
              digest === custodyDigest(payload),
            'retirement receipt changed'
          )
        }
        const binding = source || saved!
        const cp = binding.checkpoint,
          meta = JSON.parse(binding.metadata) as RetainedMeta
        requireCustody(
          cp.taskId === taskId &&
            cp.total > 0 &&
            cp.total <= boundaryLimits.positions &&
            Number.isSafeInteger(cp.total) &&
            cp.completed === cp.total &&
            cp.bits === '1'.repeat(cp.total) &&
            isHex(cp.digest) &&
            typeof cp.queueIdentity === 'string' &&
            meta.id === taskId &&
            meta.url === cp.url &&
            meta.URLWhenCrawlStart === cp.url &&
            Number.isSafeInteger(meta.part) &&
            meta.part > 0 &&
            meta.part <= cp.total &&
            isHex(binding.preparation) &&
            isHex(binding.boundaryDigest),
          'invalid native retirement binding'
        )
        const active = metaStore.get(taskId),
          states = tx.objectStore('taskStates').get(taskId),
          generation = control.get('shared')
        generation.onsuccess = () =>
          safely(() => {
            const previous = generation.result?.generation
            requireCustody(
              Number.isSafeInteger(previous) &&
                previous >= 0 &&
                previous < Number.MAX_SAFE_INTEGER,
              'native retirement generation unavailable'
            )
            requireCustody(
              source
                ? source.current() &&
                    JSON.stringify(active.result) === source.metadata &&
                    source.results.length === cp.total
                : !active.result &&
                    saved!.generation > 0 &&
                    saved!.generation <= previous,
              'native retirement ownership changed'
            )
            requireCustody(
              states.result?.id === taskId &&
                Array.isArray(states.result.states) &&
                states.result.states.length === cp.total &&
                states.result.states.every((bit: unknown) => bit === 1),
              'native retirement bitmap changed'
            )
            const hash = sha256.create()
            let offset = 0
            const chunk = (part: number) => {
              const key = Number(`${taskId}${part}`)
              requireCustody(
                Number.isSafeInteger(key),
                'native chunk identity overflow'
              )
              const request = tx.objectStore('taskData').get(key)
              request.onsuccess = () =>
                safely(() => {
                  const row = request.result
                  requireCustody(
                    row?.id === key &&
                      Array.isArray(row.data) &&
                      row.data.length > 0 &&
                      row.data.length <= cp.total - offset,
                    'retired native chunk missing or changed'
                  )
                  for (const item of row.data) {
                    const encoded = JSON.stringify(item)
                    requireCustody(
                      typeof encoded === 'string' &&
                        (!source ||
                          encoded === JSON.stringify(source.results[offset])),
                      'native retirement ordered membership changed'
                    )
                    hash.update(new TextEncoder().encode(encoded + '\n'))
                    offset++
                  }
                  if (part + 1 < meta.part) {
                    chunk(part + 1)
                    return
                  }
                  requireCustody(
                    offset === cp.total,
                    'native retirement membership incomplete'
                  )
                  const membership = hex(hash.digest())
                  if (!source) {
                    requireCustody(
                      membership === saved!.membership,
                      'retired native payload changed'
                    )
                    result = saved!
                    return
                  }
                  requireCustody(
                    source.current(),
                    'native retirement boundary changed'
                  )
                  const payload = {
                    schema: 1 as const,
                    id,
                    checkpoint: { ...cp },
                    boundary,
                    boundaryDigest: source.boundaryDigest,
                    preparation: source.preparation,
                    metadata: source.metadata,
                    membership,
                    generation: previous + 1,
                  }
                  result = { ...payload, digest: custodyDigest(payload) }
                  control.add(result)
                  control.put({
                    ...generation.result,
                    generation: previous + 1,
                  })
                  // 只删除活动索引；taskStates、taskData、历史和 custody 记录完全保留。
                  metaStore.delete(taskId)
                })
            }
            chunk(0)
          })
      })
  })
}
