import browser from 'webextension-polyfill'
import {
  CopyIntent,
  canonical,
  copyIntent,
  copyOwnerId,
  isAssetCopy,
  custodyPreparationKey,
  validatePreparation,
  copyPath,
  custodyDigest,
  isBrowserDocument,
  isHex,
  requireCustody,
} from '../download/CustodyProtocol'
import { CustodyRow, handoffRecord, hasLocalHandoff } from './CustodyJournal'
import { QueueOutcomeJournal } from './QueueOutcomeJournal'
import {
  OutcomeReason,
  validateOutcomeOwner,
} from '../download/QueueOutcomeProtocol'
import {
  CustodyRecovery,
  custodyRecoveryKey,
  validateCustodyRecovery,
} from '../download/CustodyRecoveryProtocol'
import {
  capacityGrant,
  custodyCapacityKey,
} from '../download/CustodyCapacityProtocol'

/** 只在明确的 custody 消息中使用；旧流程仍由既有 worker 处理。 */
export class CustodyWorker {
  /** 保存意图与主机确认均经过严格 IndexedDB 事务。 */
  private journal = new QueueOutcomeJournal()
  /** 仅用于避免当前 worker 在 downloads.download 尚未返回时过早检查。 */
  private creating = new Set<string>()

  /** 主机的 worker 只读通道；不会补充预算或启动文件保存。 */
  capacity() {
    return this.journal.capacity()
  }

  /** 专用空白页也可由主机执行一次预算安装；依据来自已固定的私有准备记录。 */
  async installCapacity() {
    const stored = await browser.storage.local.get([
      custodyPreparationKey,
      custodyCapacityKey,
      custodyRecoveryKey,
    ])
    const grant = capacityGrant(stored[custodyCapacityKey])
    requireCustody(
      validatePreparation(stored[custodyPreparationKey]) ===
        grant.preparation &&
        stored[custodyRecoveryKey] === undefined &&
        this.creating.size === 0,
      'capacity preparation or recovery changed'
    )
    const active = await browser.downloads.search({
      state: 'in_progress',
      limit: 1,
    })
    requireCustody(
      active.length === 0 && this.creating.size === 0,
      'capacity browser save active'
    )
    const result = await this.journal.installCapacity(grant)
    const after = await browser.storage.local.get([
      custodyPreparationKey,
      custodyCapacityKey,
      custodyRecoveryKey,
    ])
    requireCustody(
      canonical(after) === canonical(stored),
      'capacity installation binding changed'
    )
    return result
  }

  /** 限定顶层专用文档，并使用浏览器提供的文档身份防止替换后的页面接收结果。 */
  private sender(sender: browser.Runtime.MessageSender) {
    requireCustody(
      sender.tab?.id !== undefined &&
        sender.frameId === 0 &&
        'documentId' in sender &&
        isBrowserDocument(sender.documentId),
      'missing browser document identity'
    )
    return { tab: sender.tab.id, browserDocument: sender.documentId }
  }

  /** 复制身份、文档和私有摘要必须一起匹配；消息本身不能证明文件已安全落盘。 */
  private bound(
    row: CustodyRow,
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender,
    recovery?: CustodyRecovery
  ) {
    const owner = this.sender(sender)
    if (recovery) {
      const identity = row.intent.identity,
        source = recovery.source
      requireCustody(
        owner.tab === recovery.target.tab &&
          owner.browserDocument === recovery.target.browserDocument &&
          row.intentDigest === request.intentDigest &&
          row.owner.document === request.document &&
          row.owner.tab === source.tab &&
          row.owner.browserDocument === source.browserDocument,
        'recovery copy owner changed'
      )
      if (isAssetCopy(identity) || identity.scope === 'queue')
        requireCustody(
          recovery.identity &&
            identity.queue === recovery.identity.queue &&
            (!isAssetCopy(identity) ||
              identity.position < recovery.identity.total) &&
            row.owner.document === source.document,
          'recovery queue changed'
        )
      if (!isAssetCopy(identity))
        requireCustody(
          identity.preparation === recovery.preparation &&
            identity.document === source.document.split(':')[0] &&
            row.owner.document.split(':')[0] === identity.document,
          'recovery export changed'
        )
      return row
    }
    requireCustody(
      row.intentDigest === request.intentDigest &&
        row.owner.document === request.document &&
        row.owner.tab === owner.tab &&
        row.owner.browserDocument === owner.browserDocument,
      'copy owner changed'
    )
    return row
  }

  /** 有界单条读取，不扫描浏览器历史或整个原生下载数据库。 */
  private async row(request: Record<string, unknown>) {
    requireCustody(isHex(request.copy, 32), 'invalid copy id')
    return this.journal.read(request.copy)
  }

  /** 单次保存调用；丢失回复后只返回原状态，不重发 downloads.download。 */
  private async save(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender
  ) {
    const owner = this.sender(sender)
    requireCustody(
      request.intent && typeof request.intent === 'object',
      'missing copy intent'
    )
    const supplied = request.intent as CopyIntent
    const intent = copyIntent(supplied.copy, supplied.identity)
    requireCustody(
      canonical(supplied) === canonical(intent),
      'changed copy intent'
    )
    requireCustody(
      typeof request.document === 'string' &&
        typeof request.diagnostic === 'string' &&
        typeof request.blobURL === 'string' &&
        typeof request.noReply === 'boolean',
      'missing producer binding'
    )
    const stored = await browser.storage.local.get(custodyPreparationKey)
    const preparation = validatePreparation(stored[custodyPreparationKey])
    requireCustody(preparation, 'missing copy capacity preparation')
    if (!isAssetCopy(intent.identity)) {
      requireCustody(
        validatePreparation(stored[custodyPreparationKey]) ===
          intent.identity.preparation &&
          request.document.split(':')[0] === intent.identity.document &&
          request.noReply,
        'export preparation or owner changed'
      )
    }
    const row: CustodyRow = {
      copy: intent.copy,
      intent,
      intentDigest: custodyDigest(intent),
      state: 'reserved',
      owner: {
        ...owner,
        document: request.document,
        diagnostic: request.diagnostic,
        id: copyOwnerId(intent.identity),
        noReply: request.noReply,
        blobURL: request.blobURL,
      },
    }
    const reserved = await this.journal.reserve(row, preparation)
    if (!reserved.created) return reserved.row
    this.creating.add(row.copy)
    try {
      await this.journal.update(row.copy, (current) => {
        requireCustody(current.state === 'reserved', 'copy already started')
        return { ...current, state: 'creating' }
      })
      // 即使随机标记碰撞也绝不覆写；意外后缀会由核对路径保留为未解决副本。
      const downloadId = await browser.downloads.download({
        url: row.owner.blobURL,
        filename: copyPath(intent),
        conflictAction: 'uniquify',
        saveAs: false,
      })
      return await this.journal.update(row.copy, (current) => {
        requireCustody(current.state === 'creating', 'creation state changed')
        return { ...current, state: 'saving', downloadId }
      })
    } catch (error) {
      // 失败回复不能证明浏览器没有执行保存。即使本次持久化失败，creating 意图仍在。
      await this.journal.update(row.copy, (current) => {
        requireCustody(
          current.state === 'creating' || current.state === 'reserved',
          'creation state changed'
        )
        return {
          ...current,
          state: 'unresolved',
          reason: 'create-unacknowledged',
        }
      })
      throw error
    } finally {
      this.creating.delete(row.copy)
    }
  }

  /** 已有监督器触发的只读浏览器核对；不会发起 GET、保存、恢复或删除。 */
  private async reconcile(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender,
    recovery?: CustodyRecovery
  ) {
    const row = this.bound(await this.row(request), request, sender, recovery)
    if (
      hasLocalHandoff(row.state) ||
      row.state === 'retry' ||
      this.creating.has(row.copy)
    )
      return row
    if (row.reason === 'ambiguous' || row.reason === 'wrong-file') return row
    const path = copyPath(row.intent)
    const items = await browser.downloads.search(
      row.downloadId === undefined
        ? {
            filenameRegex: `[/\\\\]ppbd-custody-v1[/\\\\]${row.copy}[/\\\\]`,
            limit: 2,
          }
        : { id: row.downloadId, limit: 2 }
    )
    const item = items.length === 1 ? items[0] : undefined
    let reason: CustodyRow['reason']
    if (items.length > 1) reason = 'ambiguous'
    else if (!item || (item.state === 'complete' && !item.exists))
      reason = 'missing'
    else if (
      !item.filename.replace(/\\/g, '/').endsWith('/' + path) ||
      (row.downloadId !== undefined && item.id !== row.downloadId)
    )
      reason = 'wrong-file'
    else if (item.state === 'interrupted') reason = 'interrupted'
    else if (
      item.state === 'complete' &&
      (item.bytesReceived !== row.intent.identity.bytes ||
        item.totalBytes !== row.intent.identity.bytes)
    )
      reason = 'wrong-file'
    return this.journal.update(row.copy, (current) => {
      this.bound(current, request, sender, recovery)
      // 异步查询不能清除期间提交的确认、身份冲突或歧义。
      if (
        hasLocalHandoff(current.state) ||
        current.state === 'retry' ||
        current.reason === 'ambiguous' ||
        current.reason === 'wrong-file'
      )
        return current
      if (reason) return { ...current, state: 'unresolved', reason }
      requireCustody(
        item && (item.state === 'complete' || item.state === 'in_progress'),
        'unknown browser state'
      )
      const next: CustodyRow = {
        ...current,
        state: item.state === 'complete' ? 'complete' : 'saving',
        downloadId: item.id,
      }
      delete next.reason
      return next
    })
  }

  /** 主机已封存关闭的残留与恢复义务；绝不把该状态当作 saved 或删除许可。 */
  private async retainRetry(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender,
    recovery?: CustodyRecovery
  ) {
    requireCustody(isHex(request.recoveryDigest), 'missing recovery digest')
    const recoveryDigest = request.recoveryDigest
    const row = await this.reconcile(request, sender, recovery)
    return this.journal.update(row.copy, (current) => {
      this.bound(current, request, sender, recovery)
      requireCustody(
        !this.creating.has(current.copy) &&
          (current.state === 'unresolved' || current.state === 'retry') &&
          current.reason === request.reason &&
          current.reason === row.reason &&
          (current.reason === 'missing' || current.reason === 'interrupted'),
        'copy is not safely isolated'
      )
      requireCustody(
        current.recoveryDigest === undefined ||
          current.recoveryDigest === recoveryDigest,
        'recovery obligation changed'
      )
      return { ...current, state: 'retry', recoveryDigest }
    })
  }

  /** 仅在主机完成文件封存后提交确认；发送失败保留记录供同一文档重投结果。 */
  private async acknowledge(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender,
    recovery?: CustodyRecovery
  ) {
    requireCustody(isHex(request.readyDigest), 'missing host handoff digest')
    const readyDigest = request.readyDigest
    const row = this.bound(await this.row(request), request, sender, recovery)
    const committed = await this.journal.update(row.copy, (current) => {
      this.bound(current, request, sender, recovery)
      requireCustody(
        current.state === 'complete' || hasLocalHandoff(current.state),
        'browser save incomplete'
      )
      requireCustody(
        current.readyDigest === undefined ||
          current.readyDigest === readyDigest,
        'handoff changed'
      )
      return current.state === 'released'
        ? current
        : { ...current, state: 'acknowledged', readyDigest }
    })
    // 恢复不把旧下载的成功通知交给替换文档，也不尝试唤醒已经退出的生产者。
    if (recovery) return committed
    // 不复用旧的 onChanged 成功分支：浏览器完成只证明需要主机检查。
    // 提交期间页面可能已替换；浏览器必须只把确认交给原始顶层文档。
    const target = {
      frameId: 0,
      documentId: committed.owner.browserDocument,
    }
    await browser.tabs.sendMessage(
      committed.owner.tab,
      {
        msg: 'ppbd_custody_handoff',
        copy: committed.copy,
        intentDigest: committed.intentDigest,
        readyDigest: committed.readyDigest,
        document: committed.owner.document,
        diagnostic: committed.owner.diagnostic,
        noReply: committed.owner.noReply,
        browserDownloadId: committed.downloadId,
      },
      target
    )
    return committed
  }

  /** 主机已发布交接记录后结束轮询；丢失回复只能读取确认，不再保存文件。 */
  private async release(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender,
    recovery?: CustodyRecovery
  ) {
    const row = this.bound(await this.row(request), request, sender, recovery)
    return this.journal.update(row.copy, (current) => {
      this.bound(current, request, sender, recovery)
      const handoffDigest = custodyDigest(handoffRecord(current))
      requireCustody(
        request.handoffDigest === handoffDigest,
        'archive release changed'
      )
      return { ...current, state: 'released', handoffDigest }
    })
  }

  /** 主机私有授权仍须匹配当前准备记录；字段缺失不降级为普通下载模式。 */
  private async recoveryAuthority() {
    const stored = await browser.storage.local.get([
      custodyPreparationKey,
      custodyRecoveryKey,
    ])
    if (stored[custodyRecoveryKey] === undefined) return null
    const recovery = validateCustodyRecovery(stored[custodyRecoveryKey])
    requireCustody(
      validatePreparation(stored[custodyPreparationKey]) ===
        recovery.preparation,
      'startup recovery preparation changed'
    )
    return recovery
  }

  /** 恢复期间冻结普通写操作；新文档只能认领封口或登记尚未开始的新队列。 */
  private async guardRecovery(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender
  ) {
    if (
      [
        'ppbd_custody_boundary_read',
        'ppbd_custody_queue_read',
        'ppbd_custody_outcomes',
        'ppbd_custody_read',
        'ppbd_custody_inspect',
        'ppbd_custody_pending',
        'ppbd_custody_attempt_capacity',
      ].includes(String(request.msg))
    )
      return
    const recovery = await this.recoveryAuthority()
    if (!recovery) return
    const owner = { ...this.sender(sender), document: request.document }
    requireCustody(
      recovery.identity &&
        canonical(owner) === canonical(recovery.target) &&
        ((request.msg === 'ppbd_custody_boundary_adopt' &&
          request.boundary === recovery.boundary &&
          request.bits === recovery.bits &&
          request.preparation === recovery.preparation) ||
          (request.msg === 'ppbd_custody_queue' &&
            recovery.bits === '0'.repeat(recovery.identity.total) &&
            canonical(request.identity) === canonical(recovery.identity))),
      'startup recovery holds ordinary mutations'
    )
  }

  /** 有界核对既有副本和尝试；不包含 GET、保存、导入、导航或开始命令。 */
  private async recover(
    request: Record<string, unknown>,
    sender: browser.Runtime.MessageSender
  ) {
    requireCustody(
      [
        'read',
        'queue',
        'attempt',
        'reconcile',
        'acknowledge',
        'release',
        'retain_retry',
        'outcome',
        'seal',
      ].includes(String(request.operation)),
      'unsupported startup recovery operation'
    )
    const recovery = await this.recoveryAuthority(),
      actor = { ...this.sender(sender), document: request.actorDocument }
    requireCustody(
      recovery &&
        request.recovery === custodyDigest(recovery) &&
        canonical(actor) === canonical(recovery.target) &&
        this.creating.size === 0,
      'startup recovery authority changed or save pending'
    )
    let result: unknown
    if (request.operation === 'queue') {
      requireCustody(recovery.identity, 'no recovery queue')
      const row = await this.journal.inspectQueue(recovery.identity)
      requireCustody(
        !row ||
          [canonical(recovery.source), canonical(recovery.target)].includes(
            canonical(row.owner)
          ),
        'recovery queue owner changed'
      )
      result = row
    } else if (request.operation === 'seal') {
      requireCustody(recovery.identity && recovery.bits, 'no recovery queue')
      result = await this.journal.sealBoundary(
        recovery.boundary,
        recovery.identity,
        recovery.bits,
        recovery.bits.includes('0') ? 'restart' : 'retire',
        recovery.preparation,
        recovery.source
      )
    } else if (
      request.operation === 'attempt' ||
      request.operation === 'outcome'
    ) {
      const row = await this.journal.readAttempt(request.attempt)
      requireCustody(
        recovery.identity &&
          row.identity.queue === recovery.identity.queue &&
          row.identity.position < recovery.identity.total &&
          canonical(row.owner) === canonical(recovery.source),
        'recovery attempt identity changed'
      )
      result =
        request.operation === 'outcome' && row.state === 'pending'
          ? await this.journal.finish(
              row.attempt,
              'recovered-interruption',
              recovery.source
            )
          : row
    } else if (request.operation === 'read') {
      result = this.bound(await this.row(request), request, sender, recovery)
    } else if (request.operation === 'reconcile') {
      result = await this.reconcile(request, sender, recovery)
    } else if (request.operation === 'acknowledge') {
      result = await this.acknowledge(request, sender, recovery)
    } else if (request.operation === 'release') {
      result = await this.release(request, sender, recovery)
    } else {
      result = await this.retainRetry(request, sender, recovery)
    }
    requireCustody(
      canonical(await this.recoveryAuthority()) === canonical(recovery),
      'startup recovery authority changed during reconciliation'
    )
    return result
  }

  /** 私有监督通道。没有匹配消息时不打开数据库或改变传统下载行为。 */
  handle(
    message: unknown,
    sender: browser.Runtime.MessageSender
  ): Promise<unknown> | undefined {
    if (!message || typeof message !== 'object') return undefined
    const request = message as Record<string, unknown>
    if (
      typeof request.msg !== 'string' ||
      !request.msg.startsWith('ppbd_custody_')
    )
      return undefined
    return (async () => {
      if (request.msg === 'ppbd_custody_recover')
        return this.recover(request, sender)
      // 认领之前读取浏览器提供的实际身份；不打开数据库或改变恢复栅栏。
      if (request.msg === 'ppbd_custody_owner') {
        requireCustody(
          Object.keys(request).sort().join(',') === 'document,msg' &&
            sender.url === 'https://www.pixiv.net/en/',
          'invalid owner read'
        )
        return validateOutcomeOwner({
          ...this.sender(sender),
          document: request.document,
        })
      }
      await this.guardRecovery(request, sender)
      const documentOwner = this.sender(sender)
      const owner = { ...documentOwner, document: request.document }
      if (request.msg === 'ppbd_custody_boundary_read')
        return this.journal.boundary(request.boundary)
      if (
        request.msg === 'ppbd_custody_boundary_seal' ||
        request.msg === 'ppbd_custody_boundary_adopt'
      ) {
        const stored = await browser.storage.local.get(custodyPreparationKey)
        const preparation = validatePreparation(stored[custodyPreparationKey])
        requireCustody(
          preparation && preparation === request.preparation,
          'boundary preparation changed'
        )
        return request.msg === 'ppbd_custody_boundary_seal'
          ? this.journal.sealBoundary(
              request.boundary,
              request.identity,
              request.bits,
              request.purpose,
              preparation,
              owner
            )
          : this.journal.adoptBoundary(
              request.boundary,
              request.digest,
              request.bits,
              preparation,
              owner
            )
      }
      if (request.msg === 'ppbd_custody_queue')
        return this.journal.bindQueue(request.identity, owner)
      if (request.msg === 'ppbd_custody_queue_read')
        return this.journal.ownedQueue(request.identity, owner)
      if (request.msg === 'ppbd_custody_begin') {
        requireCustody(
          typeof request.attempt === 'string' &&
            typeof request.diagnostic === 'string',
          'missing attempt binding'
        )
        const stored = await browser.storage.local.get(custodyPreparationKey)
        const preparation = validatePreparation(stored[custodyPreparationKey])
        requireCustody(preparation, 'missing attempt capacity preparation')
        return this.journal.begin(
          request.identity,
          request.attempt,
          request.diagnostic,
          owner,
          preparation
        )
      }
      if (request.msg === 'ppbd_custody_attempt_capacity')
        return this.journal.attemptCapacity(request.attempt, owner)
      if (request.msg === 'ppbd_custody_outcome') {
        requireCustody(
          typeof request.attempt === 'string' &&
            typeof request.reason === 'string' &&
            request.reason !== 'recovered-interruption',
          'missing outcome binding'
        )
        // finish 对原因进行封闭枚举验证；不会接受未知字符串作为成功。
        return this.journal.finish(
          request.attempt,
          request.reason as OutcomeReason,
          owner
        )
      }
      if (request.msg === 'ppbd_custody_outcomes') {
        requireCustody(
          typeof request.queue === 'string' &&
            (request.after === undefined || typeof request.after === 'string'),
          'invalid outcome page'
        )
        return this.journal.outcomes(request.queue, request.after)
      }
      if (request.msg === 'ppbd_custody_save') return this.save(request, sender)
      if (request.msg === 'ppbd_custody_reconcile')
        return this.reconcile(request, sender)
      if (request.msg === 'ppbd_custody_acknowledge')
        return this.acknowledge(request, sender)
      if (request.msg === 'ppbd_custody_release')
        return this.release(request, sender)
      if (request.msg === 'ppbd_custody_retain_retry')
        return this.retainRetry(request, sender)
      if (request.msg === 'ppbd_custody_read')
        return this.bound(await this.row(request), request, sender)
      if (
        request.msg === 'ppbd_custody_inspect' ||
        request.msg === 'ppbd_custody_pending'
      ) {
        requireCustody(
          request.after === undefined || typeof request.after === 'string',
          'invalid cursor'
        )
        return request.msg === 'ppbd_custody_pending'
          ? this.journal.pending(request.after)
          : this.journal.page(request.after)
      }
      throw new Error('Local custody: unsupported operation')
    })()
  }
}

/** 不主动轮询或启动下载，生命周期仍由既有主机监督器负责。 */
export const custodyWorker = new CustodyWorker()
