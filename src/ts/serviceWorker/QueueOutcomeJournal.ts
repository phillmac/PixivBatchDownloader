import {
  canonical,
  custodyDigest,
  custodyLimits,
  isBrowserDocument,
  isAssetCopy,
  isHex,
  requireCustody,
} from '../download/CustodyProtocol'
import {
  OutcomePosition,
  OutcomeQueue,
  OutcomeReason,
  OutcomeStatus,
  outcomeFields,
  outcomeLimits,
  outcomeStatus,
  validateOutcomePosition,
  validateOutcomeQueue,
} from '../download/QueueOutcomeProtocol'
import { CustodyJournal, validateCustodyRow } from './CustodyJournal'

/** 浏览器提供的文档身份与原生队列代次同时绑定，不接受新文档自动认领。 */
export interface OutcomeOwner {
  tab: number
  browserDocument: string
  document: string
}

/** 每个原生尝试先持久化 pending；崩溃后仍保留明确的恢复义务。 */
export interface QueueAttempt {
  schema: 1
  attempt: string
  identity: OutcomePosition
  owner: OutcomeOwner
  diagnostic: string
  state: 'pending' | OutcomeStatus
  reason?: OutcomeReason
  copies?: Record<
    string,
    {
      intent: string
      state: string
      kind: 'original' | 'auxiliary'
      ready?: string
    }
  >
  digest: string
}

/** 队列元数据和最终封口均持久化；清除原生 Resume 任务不删除本记录。 */
interface QueueRow {
  queue: string
  identity: OutcomeQueue
  owner: OutcomeOwner
  closed: boolean
}

/** 每个位置只保留标量索引，所有实际尝试仍分别保留。 */
interface PositionRow {
  key: string
  identity: OutcomePosition
  attempts: number
  latest: string
}

/** 验证文档身份；与 worker 的单份副本所有权使用同样规则。 */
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

/** 精确读取绑定；不把损坏的历史记录当成空队列。 */
function queueRow(
  value: unknown,
  identity?: OutcomeQueue,
  owner?: OutcomeOwner
): QueueRow {
  const row = outcomeFields(value, 'closed,identity,owner,queue')
  const saved = validateOutcomeQueue(row.identity)
  const bound = validateOutcomeOwner(row.owner)
  requireCustody(
    row.queue === saved.queue && typeof row.closed === 'boolean',
    'invalid queue row'
  )
  if (identity)
    requireCustody(
      canonical(saved) === canonical(identity),
      'queue identity changed'
    )
  if (owner)
    requireCustody(canonical(bound) === canonical(owner), 'queue owner changed')
  return {
    queue: saved.queue,
    identity: saved,
    owner: bound,
    closed: row.closed,
  }
}

/** 摘要覆盖每份副本及结果；既有尝试不会被迟到的回复改写。 */
function attemptRow(value: unknown): QueueAttempt {
  requireCustody(value && typeof value === 'object', 'missing attempt')
  const row = value as QueueAttempt
  outcomeFields(
    row,
    row.state === 'pending'
      ? 'attempt,diagnostic,digest,identity,owner,schema,state'
      : 'attempt,copies,diagnostic,digest,identity,owner,reason,schema,state'
  )
  validateOutcomePosition(row.identity)
  validateOutcomeOwner(row.owner)
  requireCustody(
    row.schema === 1 &&
      isHex(row.attempt, 32) &&
      typeof row.diagnostic === 'string' &&
      row.diagnostic.length > 0 &&
      row.diagnostic.length <= 200,
    'invalid attempt identity'
  )
  if (row.state !== 'pending') {
    requireCustody(
      row.reason &&
        outcomeStatus(row.reason) === row.state &&
        row.copies &&
        typeof row.copies === 'object' &&
        !Array.isArray(row.copies) &&
        Object.keys(row.copies).length <= outcomeLimits.copies,
      'invalid attempt outcome'
    )
    for (const [copy, proof] of Object.entries(row.copies)) {
      requireCustody(
        isHex(copy, 32) &&
          isHex(proof.intent) &&
          (proof.ready === undefined || isHex(proof.ready)) &&
          [
            'reserved',
            'creating',
            'saving',
            'complete',
            'unresolved',
            'acknowledged',
            'released',
          ].includes(proof.state) &&
          ['original', 'auxiliary'].includes(proof.kind),
        'invalid outcome copy'
      )
      outcomeFields(
        proof,
        proof.ready === undefined
          ? 'intent,kind,state'
          : 'intent,kind,ready,state'
      )
    }
    if (row.state === 'saved')
      requireCustody(
        Object.values(row.copies).some((copy) => copy.kind === 'original') &&
          Object.values(row.copies).every(
            (copy) =>
              ['acknowledged', 'released'].includes(copy.state) &&
              isHex(copy.ready)
          ),
        'saved outcome lacks custody'
      )
  }
  const { digest, ...payload } = row
  requireCustody(digest === custodyDigest(payload), 'changed attempt record')
  return row
}

/** 可恢复的私有结果日志，复用 custody 数据库与严格事务，无额外控制器。 */
export class QueueOutcomeJournal extends CustodyJournal {
  /** 请求成功只保存临时结果；只有完整事务提交才向调用方返回。 */
  private async transaction<T>(
    stores: string[],
    mode: IDBTransactionMode,
    run: (
      tx: IDBTransaction,
      done: (value: T) => void,
      read: (request: IDBRequest, next: (value: unknown) => void) => void
    ) => void
  ): Promise<T> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode, { durability: 'strict' })
      let result: T,
        assigned = false
      const fail = (error: unknown) => {
        tx.abort()
        reject(error)
      }
      const read = (request: IDBRequest, next: (value: unknown) => void) => {
        request.onsuccess = () => {
          try {
            next(request.result)
          } catch (error) {
            fail(error)
          }
        }
      }
      tx.onabort = () =>
        reject(tx.error || new Error('Queue outcome transaction aborted'))
      tx.onerror = () =>
        reject(tx.error || new Error('Queue outcome transaction failed'))
      tx.oncomplete = () =>
        assigned
          ? resolve(result)
          : reject(new Error('Queue outcome result missing'))
      try {
        run(
          tx,
          (value) => {
            result = value
            assigned = true
          },
          read
        )
      } catch (error) {
        fail(error)
      }
    })
  }

  /** 显式绑定已有原生 checkpoint；不会导入、导航、下载或认领旧文档。 */
  async bindQueue(value: unknown, suppliedOwner: unknown) {
    const identity = validateOutcomeQueue(value),
      owner = validateOutcomeOwner(suppliedOwner)
    return this.transaction<QueueRow>(
      ['queues'],
      'readwrite',
      (tx, done, read) => {
        const store = tx.objectStore('queues')
        read(store.get(identity.queue), (value) => {
          if (value !== undefined) {
            const row = queueRow(value, identity, owner)
            requireCustody(!row.closed, 'queue already closed')
            done(row)
          } else {
            const row = {
              queue: identity.queue,
              identity,
              owner,
              closed: false,
            }
            store.add(row)
            done(row)
          }
        })
      }
    )
  }

  /** 在任何 GET 或历史跳过之前登记尝试；重发同一意图只读取原记录。 */
  async begin(
    value: unknown,
    attempt: string,
    diagnostic: string,
    suppliedOwner: unknown
  ) {
    const identity = validateOutcomePosition(value),
      owner = validateOutcomeOwner(suppliedOwner)
    const payload = {
      schema: 1 as const,
      attempt,
      identity,
      owner,
      diagnostic,
      state: 'pending' as const,
    }
    const row = attemptRow({ ...payload, digest: custodyDigest(payload) })
    return this.transaction<QueueAttempt>(
      ['queues', 'positions', 'attempts'],
      'readwrite',
      (tx, done, read) => {
        read(tx.objectStore('queues').get(identity.queue), (value) => {
          const queue = queueRow(value, undefined, owner)
          requireCustody(
            !queue.closed && identity.position < queue.identity.total,
            'position outside open queue'
          )
          const attempts = tx.objectStore('attempts'),
            positions = tx.objectStore('positions')
          read(attempts.get(attempt), (value) => {
            if (value !== undefined) {
              const previous = attemptRow(value)
              requireCustody(
                canonical(previous.identity) === canonical(identity) &&
                  canonical(previous.owner) === canonical(owner) &&
                  previous.diagnostic === diagnostic,
                'attempt collision'
              )
              done(previous)
              return
            }
            const key = `${identity.queue}:${identity.position}`
            read(positions.get(key), (value) => {
              const previous = value as PositionRow | undefined
              const publish = () => {
                attempts.add(row)
                positions.put({
                  key,
                  identity,
                  attempts: (previous?.attempts || 0) + 1,
                  latest: attempt,
                })
                done(row)
              }
              if (!previous) {
                publish()
                return
              }
              outcomeFields(previous, 'attempts,identity,key,latest')
              requireCustody(
                previous.key === key &&
                  canonical(validateOutcomePosition(previous.identity)) ===
                    canonical(identity) &&
                  Number.isSafeInteger(previous.attempts) &&
                  previous.attempts > 0 &&
                  previous.attempts < outcomeLimits.attempts &&
                  isHex(previous.latest, 32),
                'position changed or retry budget exhausted'
              )
              read(attempts.get(previous.latest), (value) => {
                const latest = attemptRow(value)
                requireCustody(
                  canonical(latest.identity) === canonical(identity) &&
                    latest.state !== 'pending',
                  'pending attempt requires reconciliation'
                )
                publish()
              })
            })
          })
        })
      }
    )
  }

  /** 副本证据直接来自同一事务内的日志；调用方不能提供任意摘要来冒充保存成功。 */
  async finish(attempt: string, reason: OutcomeReason, suppliedOwner: unknown) {
    requireCustody(isHex(attempt, 32), 'invalid attempt id')
    const owner = validateOutcomeOwner(suppliedOwner),
      state = outcomeStatus(reason)
    return this.transaction<QueueAttempt>(
      ['queues', 'attempts', 'copies'],
      'readwrite',
      (tx, done, read) => {
        const attempts = tx.objectStore('attempts')
        read(attempts.get(attempt), (value) => {
          const previous = attemptRow(value)
          requireCustody(
            canonical(previous.owner) === canonical(owner),
            'attempt owner changed'
          )
          read(
            tx.objectStore('queues').get(previous.identity.queue),
            (value) => {
              queueRow(value, undefined, owner)
              if (previous.state !== 'pending') {
                requireCustody(
                  previous.reason === reason,
                  'outcome already committed'
                )
                done(previous)
                return
              }
              const key = [
                owner.browserDocument,
                owner.document,
                previous.diagnostic,
              ]
              read(
                tx
                  .objectStore('copies')
                  .index('attempt')
                  .getAll(key, outcomeLimits.copies + 1),
                (value) => {
                  requireCustody(
                    Array.isArray(value) &&
                      value.length <= outcomeLimits.copies,
                    'attempt copy limit'
                  )
                  const copies: NonNullable<QueueAttempt['copies']> = {}
                  for (const valueRow of value) {
                    const copy = validateCustodyRow(valueRow),
                      id = copy.intent.identity
                    requireCustody(
                      isAssetCopy(id),
                      'export cannot satisfy a queue position'
                    )
                    const position = {
                      queue: id.queue,
                      position: id.position,
                      work: id.work,
                      page: id.page,
                      version: id.version,
                    }
                    requireCustody(
                      copy.owner.tab === owner.tab &&
                        canonical(position) === canonical(previous.identity),
                      'copy belongs to a different position or version'
                    )
                    copies[copy.copy] = {
                      intent: copy.intentDigest,
                      kind: id.kind,
                      state: copy.state,
                      ...(copy.readyDigest ? { ready: copy.readyDigest } : {}),
                    }
                  }
                  requireCustody(
                    !Object.keys(copies).length ||
                      ['saved', 'unresolved', 'cancelled'].includes(state),
                    'skip with outstanding copies'
                  )
                  const { digest: _digest, ...pending } = previous
                  const payload = { ...pending, state, reason, copies }
                  const row = attemptRow({
                    ...payload,
                    digest: custodyDigest(payload),
                  })
                  attempts.put(row)
                  done(row)
                }
              )
            }
          )
        })
      }
    )
  }

  /** 私有分页读取供已有监督器恢复和导出；不返回完整历史或文件内容。 */
  async outcomes(queue: string, after?: string) {
    requireCustody(
      isHex(queue) && (after === undefined || isHex(after, 32)),
      'invalid outcome cursor'
    )
    return this.transaction<QueueAttempt[]>(
      ['attempts'],
      'readonly',
      (tx, done, read) => {
        read(
          tx
            .objectStore('attempts')
            .index('queue')
            .getAll(
              IDBKeyRange.bound(
                [queue, after || ''],
                [queue, '\uffff'],
                after !== undefined
              ),
              custodyLimits.page
            ),
          (rows) => {
            requireCustody(Array.isArray(rows), 'invalid outcome page')
            done(rows.map(attemptRow))
          }
        )
      }
    )
  }
}
