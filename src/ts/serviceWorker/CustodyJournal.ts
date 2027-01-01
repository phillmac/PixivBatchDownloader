import {
  CopyIntent,
  copyIntent,
  canonical,
  custodyDigest,
  custodyLimits,
  isHex,
  requireCustody,
} from '../download/CustodyProtocol'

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
  downloadId?: number
  readyDigest?: string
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
      typeof owner.browserDocument === 'string' &&
      /^[0-9a-f-]{36}$/.test(owner.browserDocument) &&
      owner.id === `${intent.identity.work}_p${intent.identity.page}` &&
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
    ].includes(row.state),
    'unknown copy state'
  )
  requireCustody(
    row.downloadId === undefined ||
      (Number.isSafeInteger(row.downloadId) && row.downloadId >= 0),
    'invalid browser download id'
  )
  if (['saving', 'complete', 'acknowledged'].includes(row.state))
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
    row.state !== 'unresolved' || row.reason !== undefined,
    'missing uncertainty'
  )
  requireCustody(
    row.readyDigest === undefined || isHex(row.readyDigest),
    'invalid ready digest'
  )
  requireCustody(
    (row.state === 'acknowledged') === (row.readyDigest !== undefined),
    'unbound acknowledgement'
  )
  requireCustody(
    new TextEncoder().encode(JSON.stringify(row)).length <=
      custodyLimits.record,
    'journal row too large'
  )
  return row
}

/** 提交事务后才返回，不依赖 request.onsuccess 作为落盘证明。 */
export class CustodyJournal {
  /** 延迟打开，旧下载流程不创建本数据库。 */
  private database?: Promise<IDBDatabase>

  /** 仅使用固定数据库/表名，不扫描完整下载历史。 */
  private open() {
    if (!this.database) {
      const opening = new Promise<IDBDatabase>((resolve, reject) => {
        let failed = false
        const request = indexedDB.open('PPBDLocalCustody', 1)
        request.onupgradeneeded = () => {
          request.result.createObjectStore('copies', { keyPath: 'copy' })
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
    row: CustodyRow
  ): Promise<{ created: boolean; row: CustodyRow }> {
    validateCustodyRow(row)
    requireCustody(
      row.state === 'reserved' && row.downloadId === undefined,
      'invalid reservation'
    )
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('copies', 'readwrite', { durability: 'strict' })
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
          const count = store.count()
          count.onsuccess = () => {
            try {
              requireCustody(
                count.result < custodyLimits.pending,
                'pending copy limit'
              )
              store.add(row)
              result = { created: true, row }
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
