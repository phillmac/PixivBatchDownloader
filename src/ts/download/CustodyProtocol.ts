import { sha256 } from '@noble/hashes/sha2.js'

/** 私有副本身份；与主机 ppbd_custody 的格式一致，不用于聚合诊断。 */
export interface CopyIdentity {
  queue: string
  position: number
  work: string
  page: number
  version: string
  kind: 'original' | 'auxiliary'
  archive_key: string
  bytes: number
  sha256: string
}

/** 保存前必须提交的副本意图；每次重试使用新的 copy。 */
export interface CopyIntent {
  schema: 1
  copy: string
  identity: CopyIdentity
  payload: string
}

/** 与主机单文件限制一致；分块读取不额外保留整份 Blob。 */
export const custodyLimits = Object.freeze({
  file: 5 * 1024 ** 3,
  record: 16384,
  chunk: 1024 * 1024,
  pending: 256,
  page: 64,
})

/** 检查协议错误时保留原记录，由既有监督器决定恢复。 */
export function requireCustody(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(`Local custody: ${reason}`)
}

/** SHA-256 的规范小写表示。 */
export function hex(bytes: Uint8Array) {
  return Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('')
}

/** 不接受非规范摘要或副本随机标记。 */
export function isHex(value: unknown, length = 64): value is string {
  return (
    typeof value === 'string' && new RegExp(`^[0-9a-f]{${length}}$`).test(value)
  )
}

/** 浏览器文档标记有十六进制 token 和 UUID 两种表示；原样保存并精确比较。 */
export function isBrowserDocument(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(?:[0-9A-Fa-f]{32}|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})$/.test(
      value
    )
  )
}

/** 只编码协议的 JSON 数据，与 Python 的排序、ASCII 转义及结尾换行一致。 */
export function canonical(value: unknown): string {
  const encode = (item: unknown): string => {
    if (item === null || typeof item === 'boolean') return JSON.stringify(item)
    if (typeof item === 'string')
      return JSON.stringify(item).replace(
        /[\u007f-\uffff]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
      )
    if (typeof item === 'number') {
      requireCustody(Number.isSafeInteger(item), 'nonintegral record number')
      return JSON.stringify(item)
    }
    requireCustody(
      item && typeof item === 'object' && !Array.isArray(item),
      'invalid record value'
    )
    return (
      '{' +
      Object.keys(item)
        .sort()
        .map(
          (key) =>
            encode(key) + ':' + encode((item as Record<string, unknown>)[key])
        )
        .join(',') +
      '}'
    )
  }
  return encode(value) + '\n'
}

/** 对小型身份记录计算摘要，不保存账号、URL 或内容到聚合报告。 */
export function custodyDigest(value: unknown) {
  const bytes = new TextEncoder().encode(canonical(value))
  requireCustody(bytes.length <= custodyLimits.record, 'record too large')
  return hex(sha256(bytes))
}

/** 校验身份字段和目标相对路径；浏览器添加的后缀不能改变归档映射。 */
export function validateIdentity(value: unknown): CopyIdentity {
  requireCustody(
    value && typeof value === 'object' && !Array.isArray(value),
    'missing identity'
  )
  const row = value as Record<string, unknown>
  requireCustody(
    Object.keys(row).sort().join(',') ===
      'archive_key,bytes,kind,page,position,queue,sha256,version,work',
    'identity fields'
  )
  requireCustody(
    isHex(row.queue) && isHex(row.version) && isHex(row.sha256),
    'identity digest'
  )
  requireCustody(
    Number.isSafeInteger(row.position) &&
      Number(row.position) >= 0 &&
      Number.isSafeInteger(row.page) &&
      Number(row.page) >= 0,
    'position or page'
  )
  requireCustody(
    typeof row.work === 'string' && /^[1-9][0-9]{0,19}$/.test(row.work),
    'work identity'
  )
  requireCustody(
    row.kind === 'original' || row.kind === 'auxiliary',
    'copy role'
  )
  requireCustody(
    Number.isSafeInteger(row.bytes) &&
      Number(row.bytes) > 0 &&
      Number(row.bytes) <= custodyLimits.file,
    'file length'
  )
  const key = row.archive_key
  requireCustody(
    typeof key === 'string' &&
      key.length > 0 &&
      new TextEncoder().encode(key).length <= 4096 &&
      !/[\\\x00-\x1f]/.test(key) &&
      key.split('/').every((p) => p && !p.startsWith('.')) &&
      /\.[a-zA-Z0-9]{1,10}$/.test(key),
    'unsafe archive key'
  )
  // 以上逐字段检查后才允许将未知输入交给保存协议。
  return {
    queue: row.queue,
    position: Number(row.position),
    work: row.work,
    page: Number(row.page),
    version: row.version,
    kind: row.kind,
    archive_key: key,
    bytes: Number(row.bytes),
    sha256: row.sha256,
  }
}

/** 每份副本保留单独目录，绝不从作品 id 或现有文件名推测可覆写位置。 */
export function copyIntent(copy: string, value: unknown): CopyIntent {
  requireCustody(isHex(copy, 32), 'copy identity')
  const identity = validateIdentity(value)
  const suffix = identity.archive_key.match(/\.[a-zA-Z0-9]{1,10}$/)![0]
  const intent: CopyIntent = {
    schema: 1,
    copy,
    identity,
    payload: 'payload' + suffix,
  }
  custodyDigest(intent)
  return intent
}

/** 只读的暂存路径约定，主机封存前普通 mover 必须排除这个保留根目录。 */
export function copyPath(intent: CopyIntent) {
  return `ppbd-custody-v1/${intent.copy}/${intent.payload}`
}

/** 分块计算完整载荷 SHA-256；中止后不发保存命令，也不保留所有分块。 */
export async function payloadDigest(blob: Blob, current: () => boolean) {
  requireCustody(
    blob.size > 0 && blob.size <= custodyLimits.file,
    'file length'
  )
  const hash = sha256.create()
  try {
    for (let offset = 0; offset < blob.size; offset += custodyLimits.chunk) {
      requireCustody(current(), 'producer ownership changed')
      const bytes = new Uint8Array(
        await blob.slice(offset, offset + custodyLimits.chunk).arrayBuffer()
      )
      requireCustody(
        bytes.length === Math.min(custodyLimits.chunk, blob.size - offset),
        'incomplete blob'
      )
      hash.update(bytes)
    }
    requireCustody(current(), 'producer ownership changed')
    return hex(hash.digest())
  } finally {
    hash.destroy()
  }
}
