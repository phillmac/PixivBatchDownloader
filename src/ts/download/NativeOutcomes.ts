import browser from 'webextension-polyfill'
import { store } from '../store/Store'
import { Result } from '../store/StoreType'
import { assetVersionKey } from './AssetVersion'
import { getAutomationQueueIdentity } from './AutomationCommandBindings'
import {
  canonical,
  custodyDigest,
  hex,
  requireCustody,
} from './CustodyProtocol'
import {
  OutcomePosition,
  OutcomeQueue,
  OutcomeReason,
  outcomeQueue,
  outcomeStatus,
} from './QueueOutcomeProtocol'
import type { QueueAttempt } from '../serviceWorker/QueueOutcomeJournal'
import { saveCustodyCopy } from './CustodyProducer'
import { outcomeLimits } from './QueueOutcomeProtocol'
import type { CopyIdentity } from './CustodyProtocol'
import { exportCustody } from './ExportCustody'

/** 一个显式启用的原生队列；只保存标量，不为每个结果保留元数据副本。 */
interface NativeOutcomeQueue {
  identity: OutcomeQueue
  document: string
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
    return this.begun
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

  /** 不导出作品、路径、文件名或单份副本身份。 */
  snapshot() {
    const exports = exportCustody.snapshot()
    return {
      enabled: !!this.active,
      queue: this.active?.identity.queue,
      task: this.active?.identity.task,
      pendingWrites: this.writes + this.handoffs + exports.pendingWrites,
      failed: this.failed || exports.failed,
      exports,
    }
  }

  /** 未知模式或未绑定的托管队列不能开始；检查发生在原生位图修改之前。 */
  ready() {
    const exports = exportCustody.snapshot()
    return (
      !this.failed &&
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
  private async write(request: Record<string, unknown>) {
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
      this.failed = true
      throw error
    } finally {
      window.clearTimeout(timer)
      this.writes--
    }
  }

  /** 仅为新队列绑定；已有部分队列必须先走显式的恢复核对，不能伪造旧结果。 */
  async arm(
    checkpoint: {
      taskId: number
      digest: string
      total: number
      completed: number
      queueIdentity: string
    },
    current: () => boolean
  ) {
    await exportCustody.prepare()
    requireCustody(
      current() &&
        checkpoint.completed === 0 &&
        !this.failed &&
        this.writes === 0 &&
        this.handoffs === 0,
      'outcome activation requires a fresh stable checkpoint'
    )
    const identity = outcomeQueue(
      checkpoint.taskId,
      checkpoint.digest,
      checkpoint.total
    )
    const document = checkpoint.queueIdentity
    requireCustody(
      !this.active ||
        canonical(this.active) === canonical({ identity, document }),
      'native outcome queue already bound'
    )
    const response = await this.write({
      msg: 'ppbd_custody_queue',
      identity,
      document,
    })
    requireCustody(
      response &&
        typeof response === 'object' &&
        canonical((response as { identity: OutcomeQueue }).identity) ===
          canonical(identity) &&
        current(),
      'outcome activation acknowledgement changed'
    )
    exportCustody.bindQueue(identity.queue, document)
    this.active = { identity, document }
    return this.snapshot()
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
