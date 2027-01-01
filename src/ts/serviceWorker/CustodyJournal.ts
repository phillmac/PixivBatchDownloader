import {
  CopyIntent,
  copyIntent,
  copyOwnerId,
  isAssetCopy,
  canonical,
  custodyDigest,
  custodyLimits,
  isBrowserDocument,
  isHex,
  requireCustody,
} from '../download/CustodyProtocol'
import {
  CapacityState,
  capacityGrant,
  capacityState,
  capacityReservation,
  capacityDigest,
  spendCapacity,
} from '../download/CustodyCapacityProtocol'

/** 原文档的保存结果关联；只留必要字段，不持久化 Blob 本体。 */
export interface CustodyOwner {
  tab: number
  document: string
  browserDocument: string
  id: string
  diagnostic: string
  noReply: boolean
  blobURL: string
}

/** 浏览器完成与主机接管明确分开；acknowledged 仍不是原生断点提交证明。 */
export interface CustodyRow {
  copy: string
  intent: CopyIntent
  intentDigest: string
  owner: CustodyOwner
  state:
    | 'reserved'
    | 'creating'
    | 'saving'
    | 'complete'
    | 'unresolved'
    | 'acknowledged'
    | 'released'
    | 'retry'
  downloadId?: number
  readyDigest?: string
  handoffDigest?: string
  recoveryDigest?: string
  reason?:
    | 'create-unacknowledged'
    | 'missing'
    | 'interrupted'
    | 'ambiguous'
    | 'wrong-file'
}

/** 持久记录严格校验；不把损坏的记录正规化成成功。 */
export function validateCustodyRow(value: unknown): CustodyRow {
  requireCustody(
    value && typeof value === 'object' && !Array.isArray(value),
    'missing journal row'
  )
  const row = value as CustodyRow
  requireCustody(
    Object.keys(row).every((key) =>
      [
        'copy',
        'intent',
        'intentDigest',
        'owner',
        'state',
        'downloadId',
        'readyDigest',
        'handoffDigest',
        'recoveryDigest',
        'reason',
      ].includes(key)
    ),
    'unknown journal field'
  )
  const intent = copyIntent(row.copy, row.intent?.identity)
  requireCustody(
    canonical(intent) === canonical(row.intent) &&
      custodyDigest(intent) === row.intentDigest,
    'changed intent'
  )
  const owner = row.owner
  requireCustody(
    owner &&
      Object.keys(owner).sort().join(',') ===
        'blobURL,browserDocument,diagnostic,document,id,noReply,tab' &&
      Number.isSafeInteger(owner.tab) &&
      owner.tab >= 0 &&
      typeof owner.document === 'string' &&
      /^[0-9:-]{1,200}$/.test(owner.document) &&
      isBrowserDocument(owner.browserDocument) &&
      owner.id === copyOwnerId(intent.identity) &&
      (isAssetCopy(intent.identity) ||
        (owner.document.split(':')[0] === intent.identity.document &&
          owner.noReply)) &&
      typeof owner.diagnostic === 'string' &&
      owner.diagnostic.length > 0 &&
      owner.diagnostic.length <= 200 &&
      typeof owner.noReply === 'boolean' &&
      typeof owner.blobURL === 'string' &&
      owner.blobURL.startsWith('blob:') &&
      owner.blobURL.length <= 2048,
    'invalid copy owner'
  )
  requireCustody(
    [
      'reserved',
      'creating',
      'saving',
      'complete',
      'unresolved',
      'acknowledged',
      'released',
      'retry',
    ].includes(row.state),
    'unknown copy state'
  )
  requireCustody(
    row.downloadId === undefined ||
      (Number.isSafeInteger(row.downloadId) && row.downloadId >= 0),
    'invalid browser download id'
  )
  if (['saving', 'complete', 'acknowledged', 'released'].includes(row.state))
    requireCustody(row.downloadId !== undefined, 'missing browser download id')
  requireCustody(
    row.reason === undefined ||
      [
        'create-unacknowledged',
        'missing',
        'interrupted',
        'ambiguous',
        'wrong-file',
      ].includes(row.reason),
    'unknown uncertainty'
  )
  requireCustody(
    !['unresolved', 'retry'].includes(row.state) || row.reason !== undefined,
    'missing uncertainty'
  )
  requireCustody(
    row.readyDigest === undefined || isHex(row.readyDigest),
    'invalid ready digest'
  )
  requireCustody(
    hasLocalHandoff(row.state) === (row.readyDigest !== undefined),
    'unbound acknowledgement'
  )
  requireCustody(
    (row.state === 'released') === (row.handoffDigest !== undefined) &&
      (row.handoffDigest === undefined ||
        row.handoffDigest === custodyDigest(handoffRecord(row))),
    'unbound archive release'
  )
  requireCustody(
    (row.state === 'retry') === (row.recoveryDigest !== undefined) &&
      (row.state !== 'retry' ||
        (isHex(row.recoveryDigest) &&
          (row.reason === 'missing' || row.reason === 'interrupted'))),
    'unbound recovery obligation'
  )
  requireCustody(
    new TextEncoder().encode(JSON.stringify(row)).length <=
      custodyLimits.record,
    'journal row too large'
  )
  return row
}

/** 主机确认后即可提交原生结果；released 仅表示归档可开始，不表示上传完成。 */
export function hasLocalHandoff(state: string) {
  return state === 'acknowledged' || state === 'released'
}

/** 主机发布的不可变交接记录；只有确认已提交后才允许独立 mover 接管。 */
export function handoffRecord(row: CustodyRow) {
  requireCustody(
    hasLocalHandoff(row.state) &&
      isHex(row.readyDigest) &&
      Number.isSafeInteger(row.downloadId),
    'missing committed handoff'
  )
  return {
    schema: 1,
    copy: row.copy,
    intent_sha256: row.intentDigest,
    ready_sha256: row.readyDigest,
    download_id: row.downloadId,
    owner: {
      tab: row.owner.tab,
      browserDocument: row.owner.browserDocument,
      document: row.owner.document,
    },
  }
}

/** 提交事务后才返回，不依赖 request.onsuccess 作为落盘证明。 */
export class CustodyJournal {
  /** 延迟打开，旧下载流程不创建本数据库。 */
  private database?: Promise<IDBDatabase>

  /** 仅使用固定数据库/表名，不扫描完整下载历史。 */
  protected open() {
    if (!this.database) {
      const opening = new Promise<IDBDatabase>((resolve, reject) => {
        let failed = false
        const request = indexedDB.open('PPBDLocalCustody', 4)
        request.onupgradeneeded = () => {
          const db = request.result
          const copies = db.objectStoreNames.contains('copies')
            ? request.transaction!.objectStore('copies')
            : db.createObjectStore('copies', { keyPath: 'copy' })
          if (!copies.indexNames.contains('state'))
            copies.createIndex('state', 'state')
          if (!copies.indexNames.contains('attempt'))
            copies.createIndex('attempt', [
              'owner.browserDocument',
              'owner.document',
              'owner.diagnostic',
            ])
          if (!db.objectStoreNames.contains('queues'))
            db.createObjectStore('queues', { keyPath: 'queue' })
          if (!db.objectStoreNames.contains('boundaries')) {
            const boundaries = db.createObjectStore('boundaries', {
              keyPath: 'boundary',
            })
            boundaries.createIndex('queue', 'identity.queue')
          }
          if (!db.objectStoreNames.contains('positions'))
            db.createObjectStore('positions', { keyPath: 'key' })
          if (!db.objectStoreNames.contains('capacity'))
            db.createObjectStore('capacity', { keyPath: 'id' })
          if (!db.objectStoreNames.contains('capacityReservations'))
            db.createObjectStore('capacityReservations', { keyPath: 'attempt' })
          if (!db.objectStoreNames.contains('attempts')) {
            const attempts = db.createObjectStore('attempts', {
              keyPath: 'attempt',
            })
            attempts.createIndex('queue', ['identity.queue', 'attempt'], {
              unique: true,
            })
            attempts.createIndex(
              'owner',
              ['owner.browserDocument', 'owner.document', 'diagnostic'],
              { unique: true }
            )
          }
          const attempts = request.transaction!.objectStore('attempts')
          if (!attempts.indexNames.contains('state'))
            attempts.createIndex('state', 'state')
        }
        request.onerror = () => {
          failed = true
          reject(
            request.error || new Error('Local custody database unavailable')
          )
        }
        request.onblocked = () => {
          failed = true
          reject(new Error('Local custody database blocked'))
        }
        request.onsuccess = () => {
          const db = request.result
          if (failed) {
            db.close()
            return
          }
          db.onversionchange = () => {
            db.close()
            if (this.database === opening) this.database = undefined
          }
          resolve(db)
        }
      })
      this.database = opening
      void opening.catch(() => {
        if (this.database === opening) this.database = undefined
      })
    }
    return this.database
  }

  /** 只读当前持久额度；不存在时不能推断为无限空间。 */
  async capacity(): Promise<CapacityState | null> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('capacity', 'readonly')
      let result: CapacityState | null = null
      const read = tx.objectStore('capacity').get('current')
      read.onsuccess = () => {
        try {
          result = read.result === undefined ? null : capacityState(read.result)
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error || new Error('Capacity read aborted'))
      tx.onerror = () => reject(tx.error || new Error('Capacity read failed'))
    })
  }

  /** 主机已经测量空间并冻结生产者；所有旧尝试和本地副本仍须在事务内已结算。 */
  async installCapacity(value: unknown): Promise<CapacityState> {
    const grant = capacityGrant(value),
      db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(
        ['capacity', 'copies', 'attempts'],
        'readwrite',
        { durability: 'strict' }
      )
      let result: CapacityState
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
      const store = tx.objectStore('capacity'),
        copies = tx.objectStore('copies')
      read(store.get('current'), (value) => {
        const current = value === undefined ? null : capacityState(value)
        if (current?.grant.grant === grant.grant) {
          requireCustody(
            canonical(current.grant) === canonical(grant),
            'capacity grant collision'
          )
          result = current // 同一已提交意图不重置已消费额度。
          return
        }
        requireCustody(
          grant.previous === (current?.digest ?? null) &&
            (!current || !(current.heldBytes || current.heldCopies)),
          'capacity predecessor changed'
        )
        read(
          tx.objectStore('attempts').index('state').count('pending'),
          (pending) => {
            requireCustody(pending === 0, 'capacity has pending attempts')
            read(copies.count(), (total) =>
              read(copies.index('state').count('released'), (released) =>
                read(copies.index('state').count('retry'), (retries) => {
                  requireCustody(
                    typeof released === 'number' &&
                      typeof retries === 'number' &&
                      total === released + retries,
                    'capacity has unsettled copies'
                  )
                  result = capacityState(
                    capacityDigest({
                      id: 'current' as const,
                      schema: 1 as const,
                      grant,
                      heldBytes: 0,
                      heldCopies: 0,
                      spentBytes: 0,
                      spentCopies: 0,
                      digest: '',
                    })
                  )
                  store.put(result)
                })
              )
            )
          }
        )
      })
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error || new Error('Capacity grant aborted'))
      tx.onerror = () => reject(tx.error || new Error('Capacity grant failed'))
    })
  }

  /** 有界私有检查，不把这些身份字段加入普通诊断导出。 */
  async page(after?: string): Promise<CustodyRow[]> {
    requireCustody(
      after === undefined || isHex(after, 32),
      'invalid copy cursor'
    )
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('copies', 'readonly')
      const request = tx
        .objectStore('copies')
        .getAll(
          after === undefined ? undefined : IDBKeyRange.lowerBound(after, true),
          custodyLimits.page
        )
      let rows: CustodyRow[] = []
      request.onsuccess = () => {
        try {
          rows = request.result.map(validateCustodyRow)
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
      tx.oncomplete = () => resolve(rows)
      tx.onabort = () =>
        reject(tx.error || new Error('Local custody read aborted'))
      tx.onerror = () =>
        reject(tx.error || new Error('Local custody transaction aborted'))
    })
  }

  /** 仅枚举尚未完成主机交接的副本；状态索引跳过历史记录，单页最多 64 条。 */
  async pending(after?: string): Promise<CustodyRow[]> {
    requireCustody(
      after === undefined || isHex(after, 32),
      'invalid copy cursor'
    )
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('copies', 'readonly')
      const index = tx.objectStore('copies').index('state')
      const rows: CustodyRow[] = []
      for (const state of [
        'reserved',
        'creating',
        'saving',
        'complete',
        'unresolved',
        'acknowledged',
      ]) {
        let count = 0
        const request = index.openCursor(IDBKeyRange.only(state))
        request.onsuccess = () => {
          try {
            const cursor = request.result
            if (!cursor) return
            const copy = cursor.primaryKey
            requireCustody(typeof copy === 'string', 'invalid copy key')
            if (after !== undefined && copy < after) {
              cursor.continuePrimaryKey(state, after)
              return
            }
            if (copy === after) {
              cursor.continue()
              return
            }
            const row = validateCustodyRow(cursor.value)
            requireCustody(
              row.copy === copy && row.state === state,
              'copy index changed'
            )
            rows.push(row)
            if (++count < custodyLimits.page) cursor.continue()
          } catch (error) {
            tx.abort()
            reject(error)
          }
        }
      }
      tx.oncomplete = () =>
        resolve(
          rows
            .sort((a, b) => (a.copy < b.copy ? -1 : 1))
            .slice(0, custodyLimits.page)
        )
      tx.onabort = () =>
        reject(tx.error || new Error('Local custody read aborted'))
      tx.onerror = () =>
        reject(tx.error || new Error('Local custody transaction aborted'))
    })
  }

  /** 精确按副本键读取，避免每次确认都读取整页。 */
  async read(copy: string): Promise<CustodyRow> {
    requireCustody(isHex(copy, 32), 'invalid copy id')
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('copies', 'readonly')
      const request = tx.objectStore('copies').get(copy)
      let row: CustodyRow
      request.onsuccess = () => {
        try {
          row = validateCustodyRow(request.result)
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
      tx.oncomplete = () => resolve(row)
      tx.onabort = () =>
        reject(tx.error || new Error('Local custody read aborted'))
      tx.onerror = () =>
        reject(tx.error || new Error('Local custody transaction aborted'))
    })
  }

  /** 独立意图只写一次；重复消息读取旧状态，不再调用 downloads.download。 */
  async reserve(
    row: CustodyRow,
    preparation?: string
  ): Promise<{ created: boolean; row: CustodyRow }> {
    validateCustodyRow(row)
    requireCustody(
      row.state === 'reserved' && row.downloadId === undefined,
      'invalid reservation'
    )
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(
        ['copies', 'attempts', 'queues', 'capacity', 'capacityReservations'],
        'readwrite',
        {
          durability: 'strict',
        }
      )
      const store = tx.objectStore('copies')
      let result = { created: false, row }
      const found = store.get(row.copy)
      found.onsuccess = () => {
        try {
          if (found.result !== undefined) {
            const existing = validateCustodyRow(found.result)
            requireCustody(
              existing.intentDigest === row.intentDigest &&
                canonical(existing.owner) === canonical(row.owner),
              'copy id collision'
            )
            result = { created: false, row: existing }
            return
          }
          const registered = tx
            .objectStore('attempts')
            .index('owner')
            .get([
              row.owner.browserDocument,
              row.owner.document,
              row.owner.diagnostic,
            ])
          registered.onsuccess = () => {
            try {
              if (registered.result !== undefined) {
                const attempt = registered.result
                const { digest, ...payload } = attempt
                const id = row.intent.identity
                requireCustody(
                  isAssetCopy(id) &&
                    digest === custodyDigest(payload) &&
                    attempt.state === 'pending' &&
                    attempt.owner.tab === row.owner.tab &&
                    canonical(attempt.identity) ===
                      canonical({
                        queue: id.queue,
                        position: id.position,
                        work: id.work,
                        page: id.page,
                        version: id.version,
                      }),
                  'copy attempt changed or completed'
                )
              }
            } catch (error) {
              tx.abort()
              reject(error)
              return
            }
            const reserve = () => {
              const count = store.count()
              count.onsuccess = () => {
                // 已确认的记录继续保留用于恢复及防止重发，但不占用未交接副本的预算。
                const acknowledged = store.index('state').count('acknowledged')
                acknowledged.onsuccess = () => {
                  const released = store.index('state').count('released')
                  released.onsuccess = () => {
                    try {
                      requireCustody(
                        Number.isSafeInteger(count.result),
                        'invalid copy count'
                      )
                      const retries = store.index('state').count('retry')
                      retries.onsuccess = () => {
                        try {
                          requireCustody(
                            count.result -
                              acknowledged.result -
                              released.result -
                              retries.result <
                              custodyLimits.pending,
                            'pending copy limit'
                          )
                          const capacity = tx.objectStore('capacity'),
                            reservations = tx.objectStore(
                              'capacityReservations'
                            ),
                            current = capacity.get('current')
                          current.onsuccess = () => {
                            try {
                              const state = capacityState(current.result)
                              requireCustody(
                                preparation === undefined ||
                                  state.grant.preparation === preparation,
                                'capacity preparation changed'
                              )
                              const publish = (reservation: unknown) => {
                                const spent = spendCapacity(
                                  state,
                                  reservation === undefined
                                    ? null
                                    : capacityReservation(reservation),
                                  row.intent.identity.bytes
                                )
                                capacity.put(spent.state)
                                if (spent.reservation)
                                  reservations.put(spent.reservation)
                                store.add(row)
                                result = { created: true, row }
                              }
                              if (registered.result === undefined)
                                publish(undefined)
                              else {
                                const reservation = reservations.get(
                                  registered.result.attempt
                                )
                                reservation.onsuccess = () => {
                                  try {
                                    requireCustody(
                                      reservation.result !== undefined,
                                      'missing attempt capacity'
                                    )
                                    publish(reservation.result)
                                  } catch (error) {
                                    tx.abort()
                                    reject(error)
                                  }
                                }
                              }
                            } catch (error) {
                              tx.abort()
                              reject(error)
                            }
                          }
                        } catch (error) {
                          tx.abort()
                          reject(error)
                        }
                      }
                    } catch (error) {
                      tx.abort()
                      reject(error)
                    }
                  }
                }
              }
            }
            const identity = row.intent.identity
            const queueId =
              isAssetCopy(identity) || identity.scope === 'queue'
                ? identity.queue
                : undefined
            if (!queueId) reserve()
            else {
              const queue = tx.objectStore('queues').get(queueId)
              queue.onsuccess = () => {
                try {
                  requireCustody(
                    queue.result === undefined || queue.result.closed === false,
                    'copy after sealed queue'
                  )
                  if (queue.result !== undefined)
                    requireCustody(
                      queue.result.owner.tab === row.owner.tab &&
                        queue.result.owner.browserDocument ===
                          row.owner.browserDocument &&
                        queue.result.owner.document === row.owner.document,
                      'copy queue owner changed'
                    )
                  reserve()
                } catch (error) {
                  tx.abort()
                  reject(error)
                }
              }
            }
          }
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () =>
        reject(tx.error || new Error('Local custody reservation aborted'))
      tx.onerror = () =>
        reject(tx.error || new Error('Local custody transaction aborted'))
    })
  }

  /** 同一事务内核对不可变身份并修改状态；转换函数不能等待外部 I/O。 */
  async update(
    copy: string,
    change: (row: CustodyRow) => CustodyRow
  ): Promise<CustodyRow> {
    requireCustody(isHex(copy, 32), 'invalid copy id')
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('copies', 'readwrite', { durability: 'strict' })
      const store = tx.objectStore('copies')
      const found = store.get(copy)
      let result: CustodyRow
      found.onsuccess = () => {
        try {
          const previous = validateCustodyRow(found.result)
          const owner = canonical(previous.owner),
            intent = previous.intentDigest
          result = validateCustodyRow(change(previous))
          requireCustody(
            result.copy === copy &&
              result.intentDigest === intent &&
              canonical(result.owner) === owner,
            'copy ownership changed'
          )
          store.put(result)
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () =>
        reject(tx.error || new Error('Local custody update aborted'))
      tx.onerror = () =>
        reject(tx.error || new Error('Local custody transaction aborted'))
    })
  }
}
