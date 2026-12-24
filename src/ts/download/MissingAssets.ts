/** 独立于成功记录的版本级 404 缓存。仅接受可确定版本的 Pixiv 文件。 */
export type MissingAsset = { account: string; id: string; url: string }

/** 只有页面明确声明未登录时才允许独立的访客记录，不能把未知账号当作访客。 */
export function assetScope(account: string) {
  if (typeof account !== 'string') return ''
  if (/^[1-9]\d*$/.test(account)) return account
  if (
    account !== '' ||
    typeof document === 'undefined' ||
    document.location?.hostname !== 'www.pixiv.net'
  )
    return ''
  const script = document.head?.querySelector('script#gtag-script')?.textContent
  if (!script || script.length > 32768) return ''
  const login = [...script.matchAll(/"login"\s*:\s*"([^"]*)"/g)]
  const id = [...script.matchAll(/"user_id"\s*:\s*"([^"]*)"/g)]
  return login.length === 1 &&
    login[0][1] === 'no' &&
    id.length === 1 &&
    id[0][1] === ''
    ? 'signed-out'
    : ''
}

/** 只接受精确的 CDN 版本。不能把查询凭据或任意外部 URL 写入数据库。 */
export function assetKey(asset: MissingAsset) {
  if (
    !asset ||
    typeof asset.account !== 'string' ||
    (asset.account !== 'signed-out' && !/^[1-9]\d*$/.test(asset.account)) ||
    typeof asset.id !== 'string' ||
    !/^\d+_(?:p\d+|ugoira)$/.test(asset.id) ||
    typeof asset.url !== 'string' ||
    asset.url.length > 512 ||
    !/^https:\/\/i\.pximg\.net\/[\w/-]+\/\d{4}(?:\/\d\d){5}\/[\w-]+\.\w+$/.test(
      asset.url
    )
  )
    return null
  const basename = asset.url.slice(asset.url.lastIndexOf('/') + 1)
  if (
    !basename.startsWith(asset.id + '.') &&
    !basename.startsWith(asset.id + '_') &&
    !(
      asset.id.endsWith('_ugoira') &&
      basename.startsWith(asset.id) &&
      /^\d+x\d+\.zip$/.test(basename.slice(asset.id.length))
    )
  )
    return null
  return [asset.account, asset.id, asset.url]
}

/** 过期后重新探测；查询命中不延期。 */
export const missingLifetime = 30 * 24 * 60 * 60 * 1000

/** 扩展后台独享，避免网页写入假失败记录。 */
let database: Promise<IDBDatabase> | undefined
/** 独立建库，不升级或删除已有下载、断点续传数据。 */
function openFailures() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('PPBDMissingAssets', 1)
      req.onupgradeneeded = () =>
        req.result.createObjectStore('missing').createIndex('expiry', 'expires')
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          database = undefined
        }
        db.onclose = () => {
          database = undefined
        }
        resolve(db)
      }
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('Missing asset cache blocked'))
    }).catch((err) => {
      database = undefined
      throw err
    })
  }
  return database
}

/** 写入等到事务提交。每次写入仅增量淘汰少量过期记录。 */
export async function missingAssetRequest(asset: MissingAsset, write: boolean) {
  const key = assetKey(asset)
  if (!key) return false
  const db = await openFailures()
  const now = Date.now()
  return new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction('missing', write ? 'readwrite' : 'readonly')
    const store = tx.objectStore('missing')
    let found = false
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => resolve(found)
    if (!write) {
      const req = store.get(key)
      req.onsuccess = () => {
        const row = req.result
        found =
          row?.status === 404 &&
          row.seen <= now &&
          row.expires === row.seen + missingLifetime &&
          row.expires > now
      }
      return
    }
    store.put({ status: 404, seen: now, expires: now + missingLifetime }, key)
    const expired = store
      .index('expiry')
      .getAllKeys(IDBKeyRange.upperBound(now), 16)
    expired.onsuccess = () => {
      for (const k of expired.result) store.delete(k)
    }
    found = true
  })
}
