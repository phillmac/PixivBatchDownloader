/** 固定的诊断阶段；不接受 URL、文件名、错误文本或作品标识。 */
export const attemptStages = [
  'lease-wait',
  'lease-acquired',
  'lease-renewed',
  'lease-lost',
  'lease-released',
  'lease-release-unconfirmed',
  'fetch-start',
  'fetch-response',
  'body-progress',
  'body-eof',
  'body-complete',
  'conversion-start',
  'conversion-complete',
  'conversion-error',
  'filter-start',
  'filter-complete',
  'browser-save-prepare',
  'browser-save-message-sent',
  'browser-save-message-rejected',
  'browser-download-complete',
  'browser-download-error',
  'page-download-error',
  'history-committed',
  'history-failed',
  'retry-scheduled',
  'request-canceled',
  'request-failed',
  'rate-limited',
  'size-filter-start',
  'size-filter-complete',
  'naming-start',
  'naming-complete',
  'browser-download-create-rejected',
  'browser-download-create-pending',
  'browser-download-created',
  'save-request-deduplicated',
] as const
/** 原生代码已经决定重试之后记录的原因，不用于控制重试。 */
export const attemptReasons = [
  'initial-or-restored',
  'fetch-failed',
  'http-status',
  'incomplete-body',
  'lease-loss',
  'lease-failure',
  'downstream-error',
  'browser-save-retry',
] as const
/** 请求证据阶段。 */
export type AttemptStage = (typeof attemptStages)[number]
/** 请求证据原因。 */
export type AttemptReason = (typeof attemptReasons)[number]
/** 单次 GET 的私有位置关联；导出只返回聚合。 */
export interface AssetAttempt {
  id: string
  parent?: string
  batch: number
  position: number
  original: boolean
  reason: AttemptReason
  status: number
  loaded: number
  total: number
  renewals: number
  pageDrops: number
  pageFailures: number
  rare: boolean
  stages: Partial<Record<AttemptStage, number>>
}
/** 对外来记录逐字段白名单化，固定大小且不保留用户文本。 */
export function cleanAttempt(value: unknown): AssetAttempt | undefined {
  if (!value || typeof value !== 'object') return
  const v = value as AssetAttempt
  const number = (x: unknown) =>
    typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
  const identity = (x: unknown) =>
    typeof x === 'string' && /^[a-z0-9-]{8,64}:[0-9]{1,12}$/.test(x)
  if (
    !identity(v.id) ||
    !number(v.batch) ||
    !number(v.position) ||
    !attemptReasons.includes(v.reason) ||
    typeof v.original !== 'boolean'
  )
    return
  const stages: AssetAttempt['stages'] = {}
  for (const stage of attemptStages) {
    const at = v.stages?.[stage]
    if (number(at)) stages[stage] = at
  }
  return {
    id: v.id,
    parent: identity(v.parent) ? v.parent : undefined,
    batch: v.batch,
    position: v.position,
    original: v.original,
    reason: v.reason,
    status: number(v.status) && v.status <= 599 ? v.status : 0,
    loaded: number(v.loaded) ? v.loaded : 0,
    total: number(v.total) ? v.total : 0,
    renewals: number(v.renewals) ? v.renewals : 0,
    pageDrops: number(v.pageDrops) ? v.pageDrops : 0,
    pageFailures: number(v.pageFailures) ? v.pageFailures : 0,
    rare: v.rare === true,
    stages,
  }
}
/** 同一尝试的晚到快照只能补充证据，不能抹去 worker 的完成或失败。 */
export function mergeAttempt(
  old: AssetAttempt | undefined,
  next: AssetAttempt
) {
  if (!old) return next
  if (
    old.id !== next.id ||
    old.batch !== next.batch ||
    old.position !== next.position ||
    old.original !== next.original ||
    old.reason !== next.reason ||
    old.parent !== next.parent ||
    (old.status && next.status && old.status !== next.status)
  )
    throw new Error('Attempt evidence conflict')
  const stages = { ...old.stages }
  for (const stage of attemptStages) {
    if (next.stages[stage] !== undefined)
      stages[stage] =
        stages[stage] === undefined
          ? next.stages[stage]
          : Math.min(stages[stage]!, next.stages[stage]!)
  }
  return {
    ...next,
    status: old.status || next.status,
    rare: old.rare || next.rare,
    loaded: Math.max(old.loaded, next.loaded),
    total: Math.max(old.total, next.total),
    pageDrops: Math.max(old.pageDrops, next.pageDrops),
    pageFailures: Math.max(old.pageFailures, next.pageFailures),
    renewals: Math.max(old.renewals, next.renewals),
    stages,
  }
}
/** 页面上下文仅保留有限的最近任务，允许保存后异步历史事务补记。 */
interface AttemptTask {
  batch: number
  position: number
  reason: AttemptReason
  parent?: string
  current?: AssetAttempt
  progressAt: number
}
/** 旁路诊断；发送和持久化的结果不会参与原生下载的任何决策。 */
class AssetAttemptEvidence {
  /** 每个文档重新建立命名空间，不把队列位置当成跨文档唯一身份。 */
  private readonly epoch =
    globalThis.crypto?.randomUUID?.() ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  /** 此文档的尝试序号。 */
  private sequence = 0
  /** 有界任务关联。 */
  private readonly tasks = new Map<string, AttemptTask>()
  /** 浏览器保存重试的精确位置关联，最多保留 128 项。 */
  private readonly saveRetries = new Map<string, string>()
  /** 合并尚未发送的相同尝试，不为每个响应块创建 Promise。 */
  private readonly pending = new Map<string, AssetAttempt>()
  /** 最多一个正在发送的诊断请求。 */
  private sending = false
  /** 诊断发送接口由已有页面诊断模块接线。 */
  private send: (record: AssetAttempt) => Promise<unknown> = async () => ({
    stored: false,
  })
  /** 显式暴露覆盖缺口，不把诊断丢失当成无重试。 */
  private readonly losses = {
    evictedTasks: 0,
    evictedLinks: 0,
    queueDrops: 0,
    persistenceFailures: 0,
  }

  /** 连接只用于诊断的消息发送器。 */
  public configure(send: (record: AssetAttempt) => Promise<unknown>) {
    this.send = send
  }

  /** 登记下载实例；仅从原生保存失败路径继承重试原因。 */
  public start(id: string, batch: number, position: number) {
    try {
      const key = `${batch}:${position}`
      const parent = this.saveRetries.get(key)
      this.saveRetries.delete(key)
      this.tasks.set(id, {
        batch,
        position,
        parent,
        reason: parent ? 'browser-save-retry' : 'initial-or-restored',
        progressAt: 0,
      })
      if (this.tasks.size > 256) {
        this.tasks.delete(this.tasks.keys().next().value!)
        this.losses.evictedTasks++
      }
    } catch {
      this.losses.queueDrops++
    }
  }

  /** 每次进入实际主文件请求流程时建立单独记录，尚未宣称发出 GET。 */
  public begin(id: string, original: boolean) {
    try {
      const task = this.tasks.get(id)
      if (!task) return
      task.parent = task.current?.id || task.parent
      task.current = {
        id: `${this.epoch}:${++this.sequence}`,
        parent: task.parent,
        batch: task.batch,
        position: task.position,
        original,
        reason: task.reason,
        status: 0,
        loaded: 0,
        total: 0,
        renewals: 0,
        pageDrops: 0,
        pageFailures: 0,
        rare: task.reason !== 'initial-or-restored',
        stages: {},
      }
      this.stage(id, 'lease-wait')
    } catch {
      this.losses.queueDrops++
    }
  }

  /** 更新白名单阶段；响应体进展和续租仅定期发送，内存仍保留最新数字。 */
  public stage(
    id: string | undefined,
    stage: string,
    details: Record<string, unknown> = {}
  ) {
    try {
      if (!id || !attemptStages.includes(stage as AttemptStage)) return
      const task = this.tasks.get(id),
        record = task?.current
      if (!task || !record) return
      const phase = stage as AttemptStage
      record.pageDrops = this.losses.queueDrops
      record.pageFailures = this.losses.persistenceFailures
      record.stages[phase] ??= Date.now()
      for (const [target, source] of [
        ['status', 'status'],
        ['loaded', 'loadedBytes'],
        ['total', 'totalBytes'],
      ] as const) {
        const n = details[source]
        if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)
          record[target] = n
      }
      if (phase === 'lease-renewed') record.renewals++
      if (
        [
          'request-failed',
          'rate-limited',
          'page-download-error',
          'browser-download-error',
          'history-failed',
          'conversion-error',
          'browser-save-message-rejected',
          'lease-lost',
          'lease-release-unconfirmed',
        ].includes(phase)
      )
        record.rare = true
      if (phase === 'body-progress' || phase === 'lease-renewed') {
        if (Date.now() - task.progressAt < 30000) return
        task.progressAt = Date.now()
      }
      this.publish(record)
    } catch {
      this.losses.queueDrops++
    }
  }

  /** 只记录原生代码已经选择的重试，不创建计时器或调用下载。 */
  public retry(id: string, reason: AttemptReason) {
    try {
      const task = this.tasks.get(id)
      if (!task?.current) return
      task.reason = reason
      task.current.rare = true
      this.stage(id, 'retry-scheduled')
    } catch {
      this.losses.queueDrops++
    }
  }

  /** 原生控制器在创建替代 Download 之前留下有界的位置关联。 */
  public saveRetry(id: string) {
    try {
      const task = this.tasks.get(id)
      if (!task?.current) return
      this.retry(id, 'browser-save-retry')
      this.saveRetries.set(`${task.batch}:${task.position}`, task.current.id)
      if (this.saveRetries.size > 128) {
        this.saveRetries.delete(this.saveRetries.keys().next().value!)
        this.losses.evictedLinks++
      }
    } catch {
      this.losses.queueDrops++
    }
  }

  /** 给保存消息附带不可变的有界副本，诊断丢失时返回 undefined。 */
  public packet(id: string) {
    try {
      return cleanAttempt(this.tasks.get(id)?.current)
    } catch {
      return undefined
    }
  }

  /** 公开覆盖状态，不导出队列位置或文档身份。 */
  public health() {
    return {
      ...this.losses,
      retainedTasks: this.tasks.size,
      pending: this.pending.size,
      inFlight: Number(this.sending),
    }
  }

  /** 最多 32 个等待项；后来的同尝试快照替换尚未发送的旧副本。 */
  private publish(record: AssetAttempt) {
    const copy = cleanAttempt(record)
    if (!copy) {
      this.losses.queueDrops++
      return
    }
    if (!this.pending.has(copy.id) && this.pending.size >= 32) {
      this.losses.queueDrops++
      return
    }
    this.pending.set(copy.id, copy)
    this.drain()
  }

  /** 同步抛出、拒绝和丢失确认都只计入诊断失败；不重发原始操作。 */
  private drain() {
    if (this.sending || !this.pending.size) return
    const record = this.pending.values().next().value!
    this.pending.delete(record.id)
    this.sending = true
    void Promise.resolve()
      .then(() => this.send(record))
      .then(
        (reply) => {
          if (!(
            reply &&
            typeof reply === 'object' &&
            'stored' in reply &&
            reply.stored === true
          ))
            this.losses.persistenceFailures++
        },
        () => {
          this.losses.persistenceFailures++
        }
      )
      .finally(() => {
        this.sending = false
        this.drain()
      })
  }
}

/** 当前文档共享的旁路记录器。 */
export const assetAttemptEvidence = new AssetAttemptEvidence()
