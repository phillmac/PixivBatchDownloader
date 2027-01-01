import {
  canonical,
  custodyDigest,
  custodyLimits,
  isAssetCopy,
  isHex,
  requireCustody,
} from '../download/CustodyProtocol'
import {
  OutcomePosition,
  OutcomeOwner,
  QueueBoundary,
  boundaryLimits,
  validateBoundaryBits,
  validateQueueBoundary,
  validateOutcomeOwner,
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
import {
  CapacityReservation,
  capacityState,
  capacityReservation,
  reserveCapacity,
  finishCapacity,
} from '../download/CustodyCapacityProtocol'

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
      recovery?: string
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
          (proof.recovery === undefined || isHex(proof.recovery)) &&
          (proof.state === 'retry') === (proof.recovery !== undefined) &&
          [
            'reserved',
            'creating',
            'saving',
            'complete',
            'unresolved',
            'acknowledged',
            'released',
            'retry',
          ].includes(proof.state) &&
          ['original', 'auxiliary'].includes(proof.kind),
        'invalid outcome copy'
      )
      outcomeFields(
        proof,
        proof.recovery !== undefined
          ? 'intent,kind,recovery,state'
          : proof.ready === undefined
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
    if (row.reason === 'storage-deferred')
      requireCustody(
        Object.keys(row.copies).length === 0,
        'storage deferral has copies'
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

  /** 丢失命令回执后只读核对实际所有者；缺失或其他文档均不能当作认领成功。 */
  async ownedQueue(value: unknown, suppliedOwner: unknown) {
    const identity = validateOutcomeQueue(value),
      owner = validateOutcomeOwner(suppliedOwner)
    return this.transaction<QueueRow>(
      ['queues'],
      'readonly',
      (tx, done, read) => {
        read(tx.objectStore('queues').get(identity.queue), (value) =>
          done(queueRow(value, identity, owner))
        )
      }
    )
  }

  /** 恢复授权内区分未登记队列与损坏记录；缺失只返回 null，不创建或认领。 */
  async inspectQueue(value: unknown) {
    const identity = validateOutcomeQueue(value)
    return this.transaction<QueueRow | null>(
      ['queues'],
      'readonly',
      (tx, done, read) => {
        read(tx.objectStore('queues').get(identity.queue), (value) =>
          done(value === undefined ? null : queueRow(value, identity))
        )
      }
    )
  }

  /** 在任何 GET 或历史跳过之前登记尝试；重发同一意图只读取原记录。 */
  async begin(
    value: unknown,
    attempt: string,
    diagnostic: string,
    suppliedOwner: unknown,
    preparation?: string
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
      ['queues', 'positions', 'attempts', 'capacity', 'capacityReservations'],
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
                const capacity = tx.objectStore('capacity')
                read(capacity.get('current'), (value) => {
                  const state = capacityState(value)
                  requireCustody(
                    preparation === undefined ||
                      state.grant.preparation === preparation,
                    'attempt capacity preparation changed'
                  )
                  const reserved = reserveCapacity(state, attempt)
                  capacity.put(reserved.state)
                  tx.objectStore('capacityReservations').add(
                    reserved.reservation
                  )
                  attempts.add(row)
                  positions.put({
                    key,
                    identity,
                    attempts: (previous?.attempts || 0) + 1,
                    latest: attempt,
                  })
                  done(row)
                })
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
      ['queues', 'attempts', 'copies', 'capacity', 'capacityReservations'],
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
                      ...(copy.recoveryDigest
                        ? { recovery: copy.recoveryDigest }
                        : {}),
                    }
                  }
                  requireCustody(
                    !Object.keys(copies).length ||
                      ['saved', 'unresolved', 'cancelled'].includes(state),
                    'skip with outstanding copies'
                  )
                  if (reason === 'recovered-interruption')
                    requireCustody(
                      Object.values(copies).every((copy) =>
                        ['released', 'retry'].includes(copy.state)
                      ),
                      'recovered attempt has unsettled copies'
                    )
                  const { digest: _digest, ...pending } = previous
                  const payload = { ...pending, state, reason, copies }
                  const row = attemptRow({
                    ...payload,
                    digest: custodyDigest(payload),
                  })
                  const reservations = tx.objectStore('capacityReservations')
                  read(reservations.get(attempt), (value) => {
                    const publish = () => {
                      attempts.put(row)
                      done(row)
                    }
                    if (value === undefined) {
                      requireCustody(
                        reason !== 'storage-deferred',
                        'missing denied capacity'
                      )
                      publish()
                      return // 保留旧版已存在尝试的恢复路径。
                    }
                    const reservation = capacityReservation(value),
                      capacity = tx.objectStore('capacity')
                    requireCustody(
                      reservation.attempt === attempt,
                      'attempt reservation changed'
                    )
                    if (reason === 'storage-deferred')
                      requireCustody(
                        !reservation.granted &&
                          Object.keys(copies).length === 0,
                        'storage deferral was not denied'
                      )
                    if (!reservation.granted)
                      requireCustody(
                        reason === 'storage-deferred' ||
                          reason === 'recovered-interruption' ||
                          reason === 'user-cancelled',
                        'unfunded attempt cannot complete'
                      )
                    read(capacity.get('current'), (value) => {
                      const finished = finishCapacity(
                        capacityState(value),
                        reservation
                      )
                      capacity.put(finished.state)
                      reservations.put(finished.reservation)
                      publish()
                    })
                  })
                }
              )
            }
          )
        })
      }
    )
  }

  /** GET 前独立读取已提交的额度；缺失、换文档或结束的尝试不能开始请求。 */
  async attemptCapacity(attempt: unknown, suppliedOwner: unknown) {
    requireCustody(isHex(attempt, 32), 'invalid capacity attempt')
    const owner = validateOutcomeOwner(suppliedOwner)
    return this.transaction<CapacityReservation>(
      ['attempts', 'capacityReservations', 'capacity'],
      'readonly',
      (tx, done, read) => {
        read(tx.objectStore('attempts').get(attempt), (value) => {
          const row = attemptRow(value)
          requireCustody(
            row.state === 'pending' &&
              canonical(row.owner) === canonical(owner),
            'capacity attempt owner changed'
          )
          read(tx.objectStore('capacityReservations').get(attempt), (value) => {
            const reservation = capacityReservation(value)
            requireCustody(
              reservation.attempt === attempt && !reservation.ended,
              'capacity attempt ended'
            )
            read(tx.objectStore('capacity').get('current'), (value) => {
              const state = capacityState(value)
              requireCustody(
                state.grant.grant === reservation.grant &&
                  state.heldBytes >= reservation.heldBytes &&
                  state.heldCopies >= reservation.heldCopies,
                'capacity reservation grant changed'
              )
              done(reservation)
            })
          })
        })
      }
    )
  }

  /** 启动恢复只读取一个原始尝试；缺失、损坏或外来身份不能当作未开始。 */
  async readAttempt(attempt: unknown) {
    requireCustody(isHex(attempt, 32), 'invalid attempt id')
    return this.transaction<QueueAttempt>(
      ['attempts'],
      'readonly',
      (tx, done, read) => {
        read(tx.objectStore('attempts').get(attempt), (value) =>
          done(attemptRow(value))
        )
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

  /** 有界读取单个封口；丢失写回执时只查此记录，不重发生命周期命令。 */
  async boundary(id: unknown) {
    requireCustody(isHex(id, 32), 'invalid boundary id')
    return this.transaction<QueueBoundary | null>(
      ['boundaries'],
      'readonly',
      (tx, done, read) => {
        read(tx.objectStore('boundaries').get(id), (value) =>
          done(value === undefined ? null : validateQueueBoundary(value))
        )
      }
    )
  }

  /** 已释放副本可继续上传；已隔离残留保留恢复义务，其余状态仍阻止重启。 */
  private accountedCopies(
    tx: IDBTransaction,
    read: (request: IDBRequest, next: (value: unknown) => void) => void,
    done: () => void
  ) {
    const copies = tx.objectStore('copies'),
      states = copies.index('state')
    read(copies.count(), (total) =>
      read(states.count('released'), (released) =>
        read(states.count('retry'), (retries) => {
          requireCustody(
            typeof released === 'number' &&
              typeof retries === 'number' &&
              total === released + retries,
            'local copy handoff still pending'
          )
          done()
        })
      )
    )
  }

  /** 关闭队列后旧文档不能再开始尝试；仅核对本队列最新结果，不扫描全部历史。 */
  async sealBoundary(
    id: unknown,
    value: unknown,
    bits: unknown,
    purpose: unknown,
    preparation: unknown,
    suppliedOwner: unknown
  ) {
    const identity = validateOutcomeQueue(value),
      owner = validateOutcomeOwner(suppliedOwner)
    requireCustody(
      isHex(id, 32) && isHex(preparation),
      'invalid boundary intent'
    )
    validateBoundaryBits(identity, bits, purpose)
    const intent = {
      schema: 1 as const,
      boundary: id,
      identity,
      owner,
      preparation,
      bits,
      purpose: purpose as QueueBoundary['purpose'],
    }
    return this.transaction<QueueBoundary>(
      ['queues', 'positions', 'attempts', 'copies', 'boundaries'],
      'readwrite',
      (tx, done, read) => {
        const boundaries = tx.objectStore('boundaries'),
          queues = tx.objectStore('queues')
        read(boundaries.get(id), (existing) => {
          if (existing !== undefined) {
            const previous = validateQueueBoundary(existing)
            const { outcomes, digest, adopted, ...original } = previous
            requireCustody(
              !adopted && canonical(original) === canonical(intent),
              'boundary intent collision'
            )
            done(previous)
            return
          }
          read(queues.get(identity.queue), (value) => {
            const queue = queueRow(value, identity, owner)
            requireCustody(!queue.closed, 'queue already sealed')
            read(boundaries.index('queue').count(identity.queue), (count) => {
              requireCustody(
                typeof count === 'number' && count < boundaryLimits.records,
                'boundary budget exhausted'
              )
              this.accountedCopies(tx, read, () => {
                read(
                  tx
                    .objectStore('positions')
                    .getAll(
                      IDBKeyRange.bound(
                        identity.queue + ':',
                        identity.queue + ':\uffff'
                      ),
                      identity.total + 1
                    ),
                  (value) => {
                    requireCustody(
                      Array.isArray(value) && value.length <= identity.total,
                      'invalid boundary positions'
                    )
                    const positions = new Map<number, PositionRow>()
                    for (const item of value) {
                      outcomeFields(item, 'attempts,identity,key,latest')
                      const row = item as PositionRow,
                        position = validateOutcomePosition(row.identity)
                      requireCustody(
                        position.queue === identity.queue &&
                          position.position < identity.total &&
                          row.key ===
                            `${identity.queue}:${position.position}` &&
                          !positions.has(position.position) &&
                          Number.isSafeInteger(row.attempts) &&
                          row.attempts > 0 &&
                          row.attempts <= outcomeLimits.attempts &&
                          isHex(row.latest, 32),
                        'changed boundary position'
                      )
                      positions.set(position.position, row)
                    }
                    for (let i = 0; i < bits.length; i++)
                      requireCustody(
                        bits[i] !== '1' || positions.has(i),
                        'completed position lacks outcome'
                      )
                    const outcomes: Array<[number, string]> = []
                    const publish = () => {
                      if (outcomes.length !== positions.size) return
                      outcomes.sort((a, b) => a[0] - b[0])
                      // 每步只散列固定大小记录，10,000 个位置也不放宽单记录限制。
                      let digest = custodyDigest({
                        schema: 1,
                        queue: identity.queue,
                        positions: positions.size,
                      })
                      for (const [position, outcome] of outcomes)
                        digest = custodyDigest({
                          previous: digest,
                          position,
                          outcome,
                        })
                      const payload = { ...intent, outcomes: digest }
                      const boundary = validateQueueBoundary({
                        ...payload,
                        digest: custodyDigest(payload),
                      })
                      queues.put({ ...queue, closed: true })
                      boundaries.add(boundary)
                      done(boundary)
                    }
                    if (!positions.size) publish()
                    for (const [position, row] of positions)
                      read(
                        tx.objectStore('attempts').get(row.latest),
                        (value) => {
                          const attempt = attemptRow(value)
                          requireCustody(
                            canonical(attempt.identity) ===
                              canonical(row.identity) &&
                              attempt.state !== 'pending',
                            'pending or changed boundary attempt'
                          )
                          requireCustody(
                            attempt.reason !== 'storage-deferred' ||
                              bits[position] === '0',
                            'storage deferred position marked complete'
                          )
                          outcomes.push([position, attempt.digest])
                          publish()
                        }
                      )
                  }
                )
              })
            })
          })
        })
      }
    )
  }

  /** 原封口只交给一个新文档；完成队列始终关闭，只能继续退役。 */
  async adoptBoundary(
    id: unknown,
    digest: unknown,
    bits: unknown,
    preparation: unknown,
    suppliedOwner: unknown
  ) {
    requireCustody(
      isHex(id, 32) && isHex(digest) && isHex(preparation),
      'invalid adoption intent'
    )
    const owner = validateOutcomeOwner(suppliedOwner)
    return this.transaction<QueueBoundary>(
      ['queues', 'boundaries', 'copies'],
      'readwrite',
      (tx, done, read) => {
        const boundaries = tx.objectStore('boundaries'),
          queues = tx.objectStore('queues')
        read(boundaries.get(id), (value) => {
          const boundary = validateQueueBoundary(value)
          requireCustody(
            boundary.digest === digest &&
              boundary.bits === bits &&
              boundary.preparation === preparation &&
              boundary.owner.browserDocument !== owner.browserDocument &&
              boundary.owner.document !== owner.document,
            'adoption boundary changed'
          )
          read(queues.get(boundary.identity.queue), (value) => {
            const queue = queueRow(
              value,
              boundary.identity,
              boundary.adopted || boundary.owner
            )
            if (boundary.adopted) {
              requireCustody(
                queue.closed === (boundary.purpose === 'retire') &&
                  canonical(boundary.adopted) === canonical(owner),
                'queue already adopted elsewhere or resealed'
              )
              done(boundary)
              return
            }
            requireCustody(queue.closed, 'queue not sealed')
            this.accountedCopies(tx, read, () => {
              const adopted = validateQueueBoundary({
                ...boundary,
                adopted: owner,
              })
              queues.put({
                ...queue,
                owner,
                closed: boundary.purpose === 'retire',
              })
              boundaries.put(adopted)
              done(adopted)
            })
          })
        })
      }
    )
  }
}
