import browser from 'webextension-polyfill'
import { store } from '../store/Store'
import { Result } from '../store/StoreType'
import { assetVersionKey } from './AssetVersion'
import { getAutomationQueueIdentity } from './AutomationCommandBindings'
import {
  canonical,
  custodyDigest,
  hex,
  isHex,
  requireCustody,
} from './CustodyProtocol'
import {
  OutcomePosition,
  OutcomeQueue,
  OutcomeReason,
  outcomeQueue,
  outcomeStatus,
  QueueBoundary,
  boundaryLimits,
  outcomeFields,
  validateBoundaryBits,
  validateOutcomeOwner,
  validateQueueBoundary,
} from './QueueOutcomeProtocol'
import type { QueueAttempt } from '../serviceWorker/QueueOutcomeJournal'
import {
  custodyProducerBudget,
  saveCustodyCopy,
  transientRead,
} from './CustodyProducer'
import { outcomeLimits } from './QueueOutcomeProtocol'
import type { CopyIdentity } from './CustodyProtocol'
import { exportCustody } from './ExportCustody'
import {
  CapacityUnavailable,
  capacityReservation,
} from './CustodyCapacityProtocol'

/** 一个显式启用的原生队列；只保存标量，不为每个结果保留元数据副本。 */
interface NativeOutcomeQueue {
  identity: OutcomeQueue
  document: string
}

/** 生命周期只携带已提交位图和有序摘要，不复制作品或历史列表。 */
export interface NativeLifecycleCheckpoint {
  taskId: number
  digest: string
  total: number
  completed: number
  queueIdentity: string
  bits: string
}

/** 主机先记录单次意图；此接口不发出导航、下载或重启。 */
export type NativeLifecycleRequest =
  | { command: 'arm' }
  | { command: 'seal'; boundary: string; purpose: QueueBoundary['purpose'] }
  | { command: 'adopt'; boundary: string; digest: string }

/** 不确定回执只保留一份待核对意图，后续只读恢复不能重发写命令。 */
interface NativeLifecycleIntent {
  request: NativeLifecycleRequest
  checkpoint: NativeLifecycleCheckpoint
  identity: OutcomeQueue
  preparation?: string
  acknowledgement: 'pending' | 'received' | 'unavailable'
}

/** 在任何异步请求之前捕获位置，所有后续写入仍核对原槽位和版本。 */
export class NativeOutcomeAttempt {
  /** 随机尝试号是单次意图，不用诊断回执或网络响应证明完成。 */
  readonly attempt = hex(crypto.getRandomValues(new Uint8Array(16)))
  /** 开始意图只发送一次；丢失回执后必须由既有监督器核对。 */
  private begun?: Promise<QueueAttempt>
  /** 同一个终止事件只提交一次，重复事件共享提交结果。 */
  private finished?: { reason: OutcomeReason; promise: Promise<QueueAttempt> }
  /** 每个尝试只保留副本数，不累计 Blob 或所有已完成文件。 */
  private copies = 0
  /** 载荷散列尚未完成时同样不能提交终止结果。 */
  private pendingCopies = 0
  /** 保存前绑定首次诊断号；它只是关联键，不作为下载成功依据。 */
  private diagnostic?: string

  /** GET 前读取已提交预算，共享现有只读超时/重试上限，不重发 begin。 */
  private async requireCapacity() {
    for (let attempt = 0; ; attempt++) {
      let timer: number | undefined
      try {
        requireCustody(this.current(), 'native capacity owner changed')
        const value = await Promise.race([
          browser.runtime.sendMessage({
            msg: 'ppbd_custody_attempt_capacity',
            attempt: this.attempt,
            document: this.document,
          }),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(
              () => reject(new Error('Local custody read timed out')),
              custodyProducerBudget.readMs
            )
          }),
        ])
        const reservation = capacityReservation(value)
        requireCustody(
          this.current() &&
            reservation.attempt === this.attempt &&
            !reservation.ended,
          'native capacity acknowledgement changed'
        )
        if (!reservation.granted) throw new CapacityUnavailable()
        return
      } catch (error) {
        if (
          !transientRead(error) ||
          attempt >= custodyProducerBudget.transientReads
        )
          throw error
      } finally {
        window.clearTimeout(timer)
      }
    }
  }

  /** 只捕获必要身份，回调指向控制器已有的槽位检查。 */
  constructor(
    readonly identity: OutcomePosition,
    private readonly document: string,
    private readonly current: () => boolean,
    private readonly write: (
      request: Record<string, unknown>
    ) => Promise<unknown>,
    private readonly handoff: <T>(operation: () => Promise<T>) => Promise<T>
  ) {}

  /** 提交前后都检查所有权；失败后不推进位图或重新发起 GET。 */
  private async send(
    msg: string,
    extra: Record<string, unknown>
  ): Promise<QueueAttempt> {
    requireCustody(this.current(), 'native outcome ownership changed')
    const response = await this.write({
      msg,
      document: this.document,
      attempt: this.attempt,
      ...extra,
    })
    requireCustody(
      response && typeof response === 'object',
      'missing native outcome acknowledgement'
    )
    const row = response as QueueAttempt
    const { digest, ...payload } = row
    requireCustody(
      row.attempt === this.attempt &&
        canonical(row.identity) === canonical(this.identity) &&
        row.owner.document === this.document &&
        digest === custodyDigest(payload),
      'native outcome acknowledgement changed'
    )
    requireCustody(this.current(), 'native outcome ownership changed')
    return row
  }

  /** 先保留恢复义务，再进行历史查询、过滤或下载。 */
  begin(diagnostic: string) {
    requireCustody(
      !this.diagnostic || this.diagnostic === diagnostic,
      'attempt diagnostic changed'
    )
    if (!this.begun) {
      this.diagnostic = diagnostic
      this.begun = this.send('ppbd_custody_begin', {
        identity: this.identity,
        diagnostic,
      }).then((row) => {
        requireCustody(row.state === 'pending', 'attempt already completed')
        return row
      })
    }
    return this.begun.then(async (row) => {
      await this.requireCapacity()
      return row
    })
  }

  /** 原图与副产物都等待本地封存；每次实际保存使用新的隔离副本。 */
  save(blob: Blob, archiveKey: string, kind: CopyIdentity['kind']) {
    this.pendingCopies++
    return this.handoff(async () => {
      requireCustody(
        this.begun && this.diagnostic && !this.finished,
        'copy outside pending attempt'
      )
      await this.begun
      requireCustody(
        !this.finished && ++this.copies <= outcomeLimits.copies,
        'attempt copy budget exhausted'
      )
      return saveCustodyCopy(
        {
          identity: this.identity,
          document: this.document,
          diagnostic: this.diagnostic,
          current: () => this.current() && !this.finished,
          write: this.write,
          read: (request) => browser.runtime.sendMessage(request),
        },
        blob,
        archiveKey,
        kind
      )
    }).finally(() => {
      this.pendingCopies--
    })
  }

  /** 保存成功须由 worker 原子核对全部副本；其他结果不会冒充 saved。 */
  finish(reason: OutcomeReason) {
    requireCustody(this.begun, 'attempt was not registered')
    requireCustody(this.pendingCopies === 0, 'copy handoff still pending')
    if (this.finished) {
      requireCustody(
        this.finished.reason === reason,
        'conflicting native outcomes'
      )
      return this.finished.promise
    }
    const promise = this.begun
      .then(() => this.send('ppbd_custody_outcome', { reason }))
      .then((row) => {
        requireCustody(
          row.reason === reason && row.state === outcomeStatus(reason),
          'unexpected native outcome'
        )
        return row
      })
    this.finished = { reason, promise }
    return promise
  }
}

/** 默认不启用；已有监督器只能在精确 checkpoint 上明确绑定此队列。 */
class NativeOutcomes {
  /** 本文档的显式绑定，不随原生 downloadComplete 清除持久记录。 */
  private active?: NativeOutcomeQueue
  /** 未完成写入及失败状态进入重启准备检查。 */
  private writes = 0
  /** 整个本地封存等待都属于未结算写入，不只是浏览器消息往返。 */
  private handoffs = 0
  /** 不自动清除不确定写入，恢复必须读取已经提交的记录。 */
  private failed = false
  /** 封口和不确定生命周期期间，原生与辅助生产者都不能继续。 */
  private held = false
  /** 每份文档只允许一个未核对生命周期命令。 */
  private lifecycle?: NativeLifecycleIntent

  /** 原生写屏障已冻结后出现任何失败，都不能留下仍可启动的生产者。 */
  holdLifecycleFailure() {
    this.held = true
    try {
      exportCustody.hold()
    } catch {
      // 导出屏障先冻结再报告繁忙或失败；保留最初错误和所有现有载荷。
    }
  }

  /** 不导出作品、路径、文件名或单份副本身份。 */
  snapshot() {
    const exports = exportCustody.snapshot()
    return {
      enabled: !!this.active,
      queue: this.active?.identity.queue,
      task: this.active?.identity.task,
      pendingWrites: this.writes + this.handoffs + exports.pendingWrites,
      failed: this.failed || exports.failed,
      held: this.held,
      lifecycle: this.lifecycle?.request.command ?? null,
      exports,
    }
  }

  /** 未知模式或未绑定的托管队列不能开始；检查发生在原生位图修改之前。 */
  ready() {
    const exports = exportCustody.snapshot()
    return (
      !this.failed &&
      !this.held &&
      !exports.failed &&
      (exports.mode === 'manual' ||
        (exports.mode === 'managed' &&
          !!this.active &&
          this.active.document === getAutomationQueueIdentity()))
    )
  }

  /** 不确定的封存使当前绑定失效，保留每份意图供监督器显式恢复。 */
  private async handoff<T>(operation: () => Promise<T>) {
    this.handoffs++
    try {
      return await operation()
    } catch (error) {
      this.failed = true
      throw error
    } finally {
      this.handoffs--
    }
  }

  /** 写命令不重试；事务回执不确定时保留持久意图并暂停。 */
  private async write(request: Record<string, unknown>, recordFailure = true) {
    this.writes++
    let timer: number | undefined
    try {
      return await Promise.race([
        browser.runtime.sendMessage(request),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(
            () => reject(new Error('Native outcome acknowledgement timed out')),
            20000
          )
        }),
      ])
    } catch (error) {
      if (recordFailure) this.failed = true
      throw error
    } finally {
      window.clearTimeout(timer)
      this.writes--
    }
  }

  /** 仅为新队列绑定；已有部分队列必须先走显式的恢复核对，不能伪造旧结果。 */
  arm(
    checkpoint: Omit<NativeLifecycleCheckpoint, 'bits'>,
    current: () => boolean
  ) {
    return this.transition(
      { command: 'arm' },
      { ...checkpoint, bits: '0'.repeat(checkpoint.total) },
      current
    )
  }

  /** 生命周期读取共享有限消息预算；未知错误、身份或内容不一致不重试。 */
  private async lifecycleRead(request: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      let timer: number | undefined
      try {
        return await Promise.race([
          browser.runtime.sendMessage(request),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(
              () => reject(new Error('Local custody read timed out')),
              custodyProducerBudget.readMs
            )
          }),
        ])
      } catch (error) {
        if (
          !transientRead(error) ||
          attempt >= custodyProducerBudget.transientReads
        )
          throw error
      } finally {
        window.clearTimeout(timer)
      }
    }
  }

  /** 冻结生产者后只发一次持久命令；回执丢失后自动改为读取已提交状态。 */
  async transition(
    request: NativeLifecycleRequest,
    checkpoint: NativeLifecycleCheckpoint,
    current: () => boolean | Promise<boolean>
  ) {
    const identity = outcomeQueue(
      checkpoint.taskId,
      checkpoint.digest,
      checkpoint.total
    )
    validateBoundaryBits(
      identity,
      checkpoint.bits,
      request.command === 'seal'
        ? request.purpose
        : request.command === 'adopt' &&
            checkpoint.completed === checkpoint.total
          ? 'retire'
          : 'restart'
    )
    requireCustody(
      checkpoint.total <= boundaryLimits.positions &&
        checkpoint.completed ===
          [...checkpoint.bits].filter((bit) => bit === '1').length &&
        checkpoint.queueIdentity === getAutomationQueueIdentity() &&
        !this.lifecycle &&
        !this.held &&
        !this.failed &&
        this.writes === 0 &&
        this.handoffs === 0,
      'native lifecycle boundary unavailable'
    )
    requireCustody(
      request.command === 'seal'
        ? this.active &&
            canonical(this.active) ===
              canonical({ identity, document: checkpoint.queueIdentity })
        : !this.active,
      'native lifecycle queue ownership changed'
    )
    if (request.command === 'arm')
      requireCustody(
        checkpoint.completed === 0,
        'outcome activation requires a fresh stable checkpoint'
      )
    else
      requireCustody(
        isHex(request.boundary, 32) &&
          (request.command !== 'adopt' || isHex(request.digest)),
        'invalid lifecycle boundary'
      )
    this.held = true
    exportCustody.hold()
    const intent: NativeLifecycleIntent = {
      request: { ...request },
      checkpoint: { ...checkpoint },
      identity,
      acknowledgement: 'pending',
    }
    this.lifecycle = intent
    intent.preparation = await exportCustody.prepare()
    requireCustody(await current(), 'native lifecycle checkpoint changed')
    const bound = {
      document: checkpoint.queueIdentity,
      preparation: intent.preparation,
      bits: checkpoint.bits,
    }
    const message =
      request.command === 'arm'
        ? {
            msg: 'ppbd_custody_queue',
            identity,
            document: checkpoint.queueIdentity,
          }
        : request.command === 'seal'
          ? {
              msg: 'ppbd_custody_boundary_seal',
              ...bound,
              identity,
              boundary: request.boundary,
              purpose: request.purpose,
            }
          : {
              msg: 'ppbd_custody_boundary_adopt',
              ...bound,
              boundary: request.boundary,
              digest: request.digest,
            }
    try {
      await this.write(message, false)
      intent.acknowledgement = 'received'
    } catch {
      intent.acknowledgement = 'unavailable'
    }
    return this.reconcileLifecycle(checkpoint, current)
  }

  /** 核对实际文档所有权和不可变封口；绝不根据回执或诊断重新执行写命令。 */
  async reconcileLifecycle(
    checkpoint: NativeLifecycleCheckpoint,
    current: () => boolean | Promise<boolean>
  ) {
    const intent = this.lifecycle
    requireCustody(
      intent &&
        this.held &&
        !this.failed &&
        this.writes === 0 &&
        this.handoffs === 0 &&
        canonical(intent.checkpoint) === canonical(checkpoint),
      'missing or changed lifecycle intent'
    )
    const preparation = await exportCustody.prepare()
    requireCustody(
      preparation === intent.preparation && (await current()),
      'native lifecycle preparation or checkpoint changed'
    )
    const { request, identity } = intent,
      document = checkpoint.queueIdentity
    let boundary: QueueBoundary | null = null
    if (request.command !== 'arm') {
      boundary = validateQueueBoundary(
        await this.lifecycleRead({
          msg: 'ppbd_custody_boundary_read',
          boundary: request.boundary,
          document,
        })
      )
      requireCustody(
        boundary.boundary === request.boundary &&
          canonical(boundary.identity) === canonical(identity) &&
          boundary.bits === checkpoint.bits &&
          boundary.preparation === preparation &&
          (request.command === 'seal'
            ? boundary.owner.document === document &&
              !boundary.adopted &&
              boundary.purpose === request.purpose
            : boundary.digest === request.digest &&
              boundary.purpose ===
                (checkpoint.completed === checkpoint.total
                  ? 'retire'
                  : 'restart') &&
              boundary.adopted?.document === document),
        'native lifecycle boundary changed'
      )
    }
    // worker 在读取时以浏览器提供的 tab/documentId 核对，不能伪造 content 文档号认领。
    const row = outcomeFields(
      await this.lifecycleRead({
        msg: 'ppbd_custody_queue_read',
        identity,
        document,
      }),
      'closed,identity,owner,queue'
    )
    const owner = validateOutcomeOwner(row.owner)
    requireCustody(
      row.queue === identity.queue &&
        canonical(row.identity) === canonical(identity) &&
        owner.document === document &&
        row.closed ===
          (request.command === 'seal' || boundary?.purpose === 'retire') &&
        (await current()),
      'native lifecycle queue changed'
    )
    if (boundary)
      requireCustody(
        canonical(owner) ===
          canonical(
            request.command === 'seal' ? boundary.owner : boundary.adopted
          ),
        'native lifecycle browser owner changed'
      )
    if (request.command !== 'seal') {
      exportCustody.bindQueue(identity.queue, document)
      this.active = { identity, document }
      if (boundary?.purpose !== 'retire') {
        exportCustody.release()
        this.held = false
      }
    }
    this.lifecycle = undefined
    return {
      state: this.held ? ('sealed' as const) : ('active' as const),
      boundary,
      acknowledgement: intent.acknowledgement,
      custody: this.snapshot(),
    }
  }

  /** 退役前独立读取不可变完成封口和真实 worker 所有权，不重发任何持久命令。 */
  async retirementBoundary(
    checkpoint: NativeLifecycleCheckpoint,
    boundaryId: string,
    digest: string,
    current: () => boolean | Promise<boolean>
  ) {
    const identity = outcomeQueue(
        checkpoint.taskId,
        checkpoint.digest,
        checkpoint.total
      ),
      document = checkpoint.queueIdentity
    validateBoundaryBits(identity, checkpoint.bits, 'retire')
    requireCustody(
      this.active &&
        this.held &&
        !this.lifecycle &&
        !this.failed &&
        this.writes === 0 &&
        this.handoffs === 0 &&
        checkpoint.completed === checkpoint.total &&
        document === getAutomationQueueIdentity() &&
        canonical(this.active) === canonical({ identity, document }) &&
        isHex(boundaryId, 32) &&
        isHex(digest),
      'native retirement requires the sealed owner'
    )
    const preparation = await exportCustody.prepare(),
      exports = exportCustody.snapshot()
    requireCustody(
      exports.held &&
        !exports.failed &&
        exports.pendingWrites === 0 &&
        exports.pendingBytes === 0,
      'native retirement exports unsettled'
    )
    const boundary = validateQueueBoundary(
      await this.lifecycleRead({
        msg: 'ppbd_custody_boundary_read',
        boundary: boundaryId,
        document,
      })
    )
    const row = outcomeFields(
      await this.lifecycleRead({
        msg: 'ppbd_custody_queue_read',
        identity,
        document,
      }),
      'closed,identity,owner,queue'
    )
    requireCustody(
      boundary.boundary === boundaryId &&
        boundary.digest === digest &&
        boundary.purpose === 'retire' &&
        boundary.preparation === preparation &&
        boundary.bits === checkpoint.bits &&
        canonical(boundary.identity) === canonical(identity) &&
        row.closed === true &&
        row.queue === identity.queue &&
        canonical(row.identity) === canonical(identity) &&
        canonical(validateOutcomeOwner(row.owner)) ===
          canonical(boundary.adopted || boundary.owner) &&
        (boundary.adopted || boundary.owner).document === document &&
        (await current()),
      'native retirement seal changed'
    )
    return boundary
  }

  /** 不读取全部历史；只验证当前槽位和预先绑定的队列。 */
  capture(position: number, result: Result, current: () => boolean) {
    const queue = this.active
    if (!queue) {
      const exports = exportCustody.snapshot()
      requireCustody(
        exports.mode === 'manual' && !exports.failed,
        'managed native queue was not bound'
      )
      return undefined
    }
    requireCustody(
      !this.failed &&
        !this.held &&
        !exportCustody.snapshot().failed &&
        queue.document === getAutomationQueueIdentity() &&
        store.result[position] === result &&
        store.result.length === queue.identity.total,
      'native outcome queue drift'
    )
    const version = assetVersionKey(result)
    const match = result.id.match(/^([1-9][0-9]*)(?:_p([0-9]+))?$/)
    requireCustody(
      match && String(result.idNum) === match[1],
      'unsupported native asset identity'
    )
    const identity = {
      queue: queue.identity.queue,
      position,
      work: match[1],
      page: Number(match[2] || 0),
      version,
    }
    return new NativeOutcomeAttempt(
      identity,
      queue.document,
      () =>
        this.active === queue &&
        !this.failed &&
        !this.held &&
        !exportCustody.snapshot().failed &&
        current() &&
        getAutomationQueueIdentity() === queue.document &&
        store.result[position] === result &&
        assetVersionKey(result) === version,
      (request) => this.write(request),
      (operation) => this.handoff(operation)
    )
  }
}

/** 复用原生控制器的唯一实例；不创建自动下载循环或后台执行器。 */
export const nativeOutcomes = new NativeOutcomes()
