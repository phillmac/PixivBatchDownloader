import browser from 'webextension-polyfill'
import { Config } from '../Config'
import { EVT } from '../EVT'
import { getAutomationQueueIdentity } from './AutomationCommandBindings'
import {
  ExportAssociation,
  custodyPreparationKey,
  hex,
  isHex,
  requireCustody,
  validatePreparation,
} from './CustodyProtocol'
import { saveCustodyCopy } from './CustodyProducer'

/** 本地导出的预算与归档速度无关；不缓存已完成的 Blob。 */
export const exportCustodyLimits = Object.freeze({
  operations: 32,
  bytes: 512 * 1024 ** 2,
  operationMs: 200000,
  readMs: 5000,
  readRetries: 2,
  writeMs: 20000,
})

/** 同一文档的导出屏障，复用既有 custody 保存，不启动监督器或下载循环。 */
export class ExportCustody {
  /** 每个异步生产过程在首次 await 前登记；完成后立即释放。 */
  private pending = 0
  /** 同时交接的完整导出载荷上限。 */
  private bytes = 0
  /** 不确定写入和未知模式永不降级为传统覆盖保存。 */
  private failed = false
  /** 生命周期封口期间禁止开始新的导出或生成载荷。 */
  private held = false
  /** 第一次成功读取后固定模式，配置切换需要新的安全文档边界。 */
  private preparation: string | null | undefined
  /** 导出可以在原生队列建立之前发生；只关联已明确绑定的队列。 */
  private queue?: { identity: string; document: string }

  /** 只导出预算与绑定摘要，不泄露文件名、URL 或作品身份。 */
  snapshot() {
    return {
      mode:
        this.preparation === undefined
          ? 'unknown'
          : this.preparation === null
            ? 'manual'
            : 'managed',
      preparation: this.preparation ?? null,
      pendingWrites: this.pending,
      pendingBytes: this.bytes,
      failed: this.failed,
      held: this.held,
    }
  }

  /** 明确的失败通知只能请求暂停，不能触发另一次保存或 GET。 */
  private fail() {
    this.failed = true
    try {
      EVT.fire('requestPauseDownload')
    } catch {
      /* 保留原错误与未解决意图。 */
    }
  }

  /** 超时不撤销已经提交的命令；调用方检查持久记录，不重发写入。 */
  private async bounded<T>(operation: () => Promise<T>, ms: number) {
    let timer: number | undefined
    try {
      return await Promise.race([
        Promise.resolve().then(operation),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(
            () => reject(new Error('Export custody read or write timed out')),
            ms
          )
        }),
      ])
    } finally {
      window.clearTimeout(timer)
    }
  }

  /** 所有自动生产者复用此屏障，包括创建 Blob 前的异步生成阶段。 */
  track<T>(operation: () => Promise<T>): Promise<T> {
    this.pending++
    const result = (async () => {
      try {
        requireCustody(
          !this.failed &&
            !this.held &&
            this.pending <= exportCustodyLimits.operations,
          'export operation budget exhausted or failed'
        )
        return await this.bounded(operation, exportCustodyLimits.operationMs)
      } catch (error) {
        this.fail()
        throw error
      } finally {
        this.pending--
      }
    })()
    // 事件系统不等待返回值；保持拒绝给显式调用方，同时避免未处理拒绝。
    void result.catch(() => {})
    return result
  }

  /** 同步冻结已空闲的导出屏障，不能通过等待掩盖正在生成的文件。 */
  hold() {
    this.held = true
    requireCustody(
      !this.failed && this.pending === 0,
      'exports still pending or failed'
    )
  }

  /** 只有已核对的生命周期认领才能重新开放生产者。 */
  release() {
    requireCustody(
      this.held && !this.failed && this.pending === 0,
      'export boundary changed'
    )
    this.held = false
  }

  /** 先读取持久准备标记；已知短暂读取故障使用共享且有限的重试预算。 */
  private async mode() {
    let stored: Record<string, unknown> | undefined
    for (let attempt = 0; ; attempt++) {
      try {
        stored = await this.bounded(
          () => browser.storage.local.get(custodyPreparationKey),
          exportCustodyLimits.readMs
        )
        break
      } catch (error) {
        const message =
          error && typeof error === 'object' && 'message' in error
            ? error.message
            : String(error)
        requireCustody(
          attempt < exportCustodyLimits.readRetries &&
            typeof message === 'string' &&
            [
              'Export custody read or write timed out',
              'The message port closed before a response was received.',
              'Could not establish connection. Receiving end does not exist.',
            ].includes(message),
          'export preparation read unavailable'
        )
      }
    }
    requireCustody(
      stored && typeof stored === 'object' && !Array.isArray(stored),
      'export preparation unavailable'
    )
    const preparation = validatePreparation(stored[custodyPreparationKey])
    requireCustody(
      this.preparation === undefined || this.preparation === preparation,
      'export preparation changed'
    )
    this.preparation = preparation
    return preparation
  }

  /** 下载准备也必须读取模式；关闭全部自动导出不能绕过托管保存。 */
  resolveMode() {
    return this.track(() => this.mode())
  }

  /** 绑定原生队列之前必须已在空白标签页边界配置本地 custody。 */
  async prepare() {
    try {
      requireCustody(
        !this.failed && this.pending === 0,
        'exports still pending or failed'
      )
      const preparation = await this.mode()
      requireCustody(
        preparation && !this.failed && this.pending === 0,
        'managed export preparation missing or busy'
      )
      return preparation
    } catch (error) {
      this.fail()
      throw error
    }
  }

  /** 已确认的原生队列关联只影响后续导出，不追溯修改准备阶段的文件。 */
  bindQueue(identity: string, document: string) {
    requireCustody(
      isHex(identity) &&
        this.preparation &&
        !this.failed &&
        this.pending === 0 &&
        document === getAutomationQueueIdentity() &&
        (!this.queue ||
          (this.queue.identity === identity &&
            this.queue.document === document)),
      'export queue binding changed'
    )
    this.queue = { identity, document }
  }

  /** 导出或普通手动保存二选一；未知模式、缺少 Blob、错误配置都不创建文件。 */
  save(
    blob: Blob | undefined,
    archiveKey: string,
    manual: () => Promise<void> | void
  ) {
    const document = getAutomationQueueIdentity()
    const documentId = document.split(':')[0]
    const queue = this.queue
    return this.track(async () => {
      const preparation = await this.mode()
      const current = () =>
        !this.failed &&
        (queue
          ? getAutomationQueueIdentity() === document
          : getAutomationQueueIdentity().split(':')[0] === documentId) &&
        this.queue === queue
      requireCustody(current(), 'export document changed')
      if (!preparation) {
        await manual()
        return
      }
      requireCustody(
        blob &&
          !Config.downloadsAPIDisabled &&
          !Config.sendBlob &&
          !Config.sendDataURL,
        'managed export requires a local Blob and downloads API'
      )
      requireCustody(
        this.bytes + blob.size <= exportCustodyLimits.bytes,
        'export byte budget exhausted'
      )
      this.bytes += blob.size
      try {
        const identity: ExportAssociation = queue
          ? {
              scope: 'queue',
              queue: queue.identity,
              preparation,
              document: documentId,
            }
          : { scope: 'document', preparation, document: documentId }
        requireCustody(
          !queue || queue.document === document,
          'export queue changed'
        )
        await saveCustodyCopy(
          {
            identity,
            document,
            diagnostic:
              'export-' + hex(crypto.getRandomValues(new Uint8Array(16))),
            current,
            write: (request) =>
              this.bounded(() => {
                requireCustody(current(), 'export document changed')
                return browser.runtime.sendMessage(request)
              }, exportCustodyLimits.writeMs),
            read: (request) => browser.runtime.sendMessage(request),
          },
          blob,
          archiveKey,
          'auxiliary'
        )
        requireCustody(current(), 'export document changed')
      } finally {
        this.bytes -= blob.size
      }
    })
  }
}

/** 唯一导出屏障，不自动导航、启用 custody 或更改用户设置。 */
export const exportCustody = new ExportCustody()
