import {
  registerAutomationDownload,
  getAutomationQueueIdentity,
  getAutomationCommandBindings,
} from './AutomationCommandBindings'
import { assetVersionKey } from './AssetVersion'
import { completeDownload } from './DownloadCompletion'
import { nativeOutcomes } from './NativeOutcomes'
import { exportCustody } from './ExportCustody'
import { OutcomeReason } from './QueueOutcomeProtocol'
import { managedCrawlBlocksDownload } from './ManagedCrawlAutomation'
import browser from 'webextension-polyfill'
import { EVT } from '../EVT'
import { Tools } from '../Tools'
import {
  downloadArgument,
  DonwloadSuccessData,
  DonwloadSkipData,
  DownloadedMsg,
  TaskList,
} from './DownloadType'
import { store } from '../store/Store'
import { log } from '../Log'
import { lang } from '../Language'
import { setSetting, settings } from '../setting/Settings'
import { Download } from '../download/Download'
import { downloadDiagnostics } from './DownloadDiagnostics'
import { assetAttemptEvidence } from './AssetAttemptEvidence'
import { downloadQueueSnapshot } from './DownloadDiagnosticSnapshot'
import { progressBar } from './ProgressBar'
import { downloadStates } from './DownloadStates'
import { ShowDownloadStates } from './ShowDownloadStates'
import { ShowSkipCount } from './ShowSkipCount'
import './ShowDuplicateLog'
import { ShowConvertCount } from './ShowConvertCount'
import { BookmarkAfterDL } from './BookmarkAfterDL'
import { states } from '../store/States'
import { Config } from '../Config'
import { toast } from '../Toast'
import { Utils } from '../utils/Utils'
import { pageType } from '../PageType'
import { msgBox } from '../MsgBox'
import './CheckWarningMessage'
import './DownloadCountWarning'

class DownloadControl {
  constructor() {
    this.createResultBtns()

    this.createDownloadArea()

    this.bindEvents()
    registerAutomationDownload({
      start: (end) => this.startDownload(end),
      pause: () => this.pauseDownload('automation'),
      stop: () => this.stopDownload(),
      prepared: () => this.automationPrepared,
    })

    downloadDiagnostics.setPageStateProvider(() => ({
      taskBatch: this.taskBatch,
      thread: this.thread,
      downloaded: this.downloaded,
      remainingDownload: store.remainingDownload,
      resultLength: store.result.length,
      pause: this.pause,
      pauseReason: this.pauseReason,
      stop: this.stop,
      busy: states.busy,
      downloading: states.downloading,
      bookmarkMode: states.bookmarkMode,
      ...downloadQueueSnapshot(downloadStates.states, this.taskList),
    }))
    downloadDiagnostics.setAutomationStateProvider(() => ({
      batchEnd: this.batchEnd ?? null,
      taskCount: this.activeCount,
      waitingCount: store.waitingIdList.length,
      remainingDownload: store.remainingDownload,
      resultLength: store.result.length,
      pause: this.pause,
      pauseReason: this.pauseReason,
      stop: this.stop,
      busy: states.busy,
      downloading: states.downloading,
      bookmarkMode: states.bookmarkMode,
    }))

    const statusTipWrap = this.wrapper.querySelector(
      '.down_status'
    ) as HTMLSpanElement
    new ShowDownloadStates(statusTipWrap)

    const skipTipWrap = this.wrapper.querySelector(
      '.skip_tip'
    ) as HTMLSpanElement
    new ShowSkipCount(skipTipWrap)

    const convertTipWrap = this.wrapper.querySelector(
      '.convert_tip'
    ) as HTMLSpanElement
    new ShowConvertCount(convertTipWrap)

    // 只在 p 站内启用下载后收藏的功能
    if (Utils.isPixiv()) {
      const bmkAfterDLTipWrap = this.wrapper.querySelector(
        '.bmkAfterDL_tip'
      ) as HTMLSpanElement
      new BookmarkAfterDL(bmkAfterDLTipWrap)
    }
  }

  /** readyDownload 的延迟准备结束前，自动化不能开始下载。 */
  private automationPrepared = false

  private wrapper: HTMLDivElement = document.createElement('div')

  /**在插槽里添加的操作抓取结果的按钮 */
  private resultBtns: {
    exportCSV: HTMLButtonElement
    exportJSON: HTMLButtonElement
    importJSON: HTMLButtonElement
  } = {
    exportCSV: document.createElement('button'),
    exportJSON: document.createElement('button'),
    importJSON: document.createElement('button'),
  }

  private thread = 5 // 同时下载的线程数的默认值
  // 这里默认设置为 5，是因为国内一些用户的下载速度比较慢，所以不应该同时下载很多文件。
  // 最大值由 Config.downloadThreadMax 定义

  /** 当前小批结束时的累计完成数；普通下载没有批次上限。 */
  private batchEnd?: number
  /** 轮询只读计数，不枚举任务或状态。 */
  private activeCount = 0
  private taskBatch = 0 // 标记任务批次，每次重新下载时改变它的值，传递给后台使其知道这是一次新的下载

  private taskList: TaskList = {} // 下载任务列表，使用下载的文件的 id 做 key，保存下载栏编号和它在下载状态列表中的索引

  /** 有文件下载失败时，保存 id */
  // 注意这个下载失败指的是 Download 模块里文件下载失败，原因是 XHR 请求失败、动图转换失败。
  // 这不是 SW 让浏览器保存文件时的失败
  private errorIdList: string[] = []

  private downloaded = 0 // 已下载的任务数量

  private stop = false // 是否已经停止下载

  private pause = false // 是否已经暂停下载

  /** 最近一次暂停原因；仅在暂停状态期间保留，供自动化诊断读取。 */
  private pauseReason: string | null = null

  /** 空间不足时停止接收新槽位，让已预留的请求和保存自然结算。 */
  private capacityDrain = false

  private crawlIdListTimer: undefined | number = undefined

  private checkDownloadTimeoutTimer: undefined | number = undefined

  private readonly uuidTip = 'uuidTip'

  // 类型守卫
  private isDownloadedMsg(msg: any): msg is DownloadedMsg {
    return !!msg.msg
  }

  /** 绑定原生下载事件；仅在推进或重试交接成功后结束诊断。 */
  private bindEvents() {
    window.addEventListener(EVT.list.crawlStart, () => {
      this.automationPrepared = false
      downloadDiagnostics.finishAll('crawl-start')
      this.hideResultBtns()
      this.hideDownloadArea()
      this.reset()
    })

    window.addEventListener(EVT.list.stopCrawl, () => {
      if (managedCrawlBlocksDownload()) {
        this.hideResultBtns()
        this.hideDownloadArea()
      }
    })

    for (const ev of [
      EVT.list.crawlComplete,
      EVT.list.resultChange,
      EVT.list.resume,
    ]) {
      window.addEventListener(ev, (ev) => {
        // 当恢复了未完成的抓取数据时，将下载状态设置为暂停
        if (!states.busy) this.automationPrepared = false
        this.pause = ev.type === 'resume'
        this.pauseReason = this.pause ? 'resume' : null
        //  resultChange 事件不需要打开下载面板，这是因为手动排除功能可能会频繁触发此事件，如果显示下载面板，那么会频繁打断用户的操作，影响用户体验。
        const openPanel = ev.type !== 'resultChange'
        // 让开始下载的方法进入事件队列，以便让其他模块里监听上述事件的代码先执行完毕
        window.setTimeout(() => {
          this.readyDownload(openPanel)
        }, 0)
      })
    }

    window.addEventListener(EVT.list.skipDownload, (ev: CustomEventInit) => {
      // 跳过下载的文件不会触发 downloadSuccess 事件
      const data = ev.detail.data as DonwloadSkipData
      const task = this.taskList[data.id]
      if (task?.diagnosticId && task.diagnosticId !== data.diagnosticId) return
      if (task?.completion && task.diagnosticId === data.diagnosticId) {
        if (task.outcome && task.outcomeReason === data.reason) return
        task.completion = 'failed'
        this.pauseDownload('native-completion-failed')
        return
      }
      if (task?.outcome) {
        void this.settleOutcome(task, data.reason, () => {
          if (!this.downloadOrSkipAFile(data, true))
            throw new Error('Native skip advancement rejected')
          if (data.diagnosticId)
            downloadDiagnostics.finish(data.diagnosticId, 'skipped', {
              reason: data.reason,
            })
        })
        return
      }
      const advanced = this.downloadOrSkipAFile(data)
      if (advanced && data.diagnosticId) {
        downloadDiagnostics.finish(data.diagnosticId, 'skipped', {
          reason: data.reason,
        })
      }
    })

    window.addEventListener(EVT.list.downloadError, (ev: CustomEventInit) => {
      const id = ev.detail.data as string
      this.downloadError(id)
    })

    window.addEventListener(
      EVT.list.requestPauseDownload,
      (ev: CustomEventInit) => {
        // 请求暂停下载；保留调用方原因，避免自动化把内部重试暂停误判成异常。
        const reason = ev.detail?.data?.reason
        if (reason === 'storage-budget') {
          const data = ev.detail?.data
          const task = this.taskList[data?.id]
          if (!task || task.diagnosticId !== data?.diagnosticId) return
          if (!task.outcome) {
            this.pauseDownload('native-outcome-failed')
            return
          }
          this.capacityDrain = true
          void this.settleOutcome(task, 'storage-deferred', () => {
            delete this.taskList[data.id]
            this.activeCount--
            downloadStates.setState(task.index, -1)
            EVT.fire('downloadPositionSettled')
            void this.checkCompleteWithError()
          })
          return
        }
        this.pauseDownload(typeof reason === 'string' ? reason : 'requested')
      }
    )

    // 如果下载器让浏览器保存文件到本地，但是之后没有收到回应（不知道文件是否有成功保存），这会导致下载进度卡住
    // 常见原因：浏览器显示了另存为窗口，但用户一直没有处理（即另存为窗口一直显示），所以浏览器不会告诉下载器文件的保存结果，导致等待超时
    window.addEventListener(EVT.list.sendBrowserDownload, () => {
      window.clearTimeout(this.checkDownloadTimeoutTimer)
      this.checkDownloadTimeoutTimer = window.setTimeout(() => {
        const msg =
          lang.transl('_可能发生了错误请刷新页面重试') +
          '<br>' +
          lang.transl('_下载卡住的提示')
        log.warning(msg, 'mayError')
      }, 300000)
    })

    const clearDownloadTimeoutTimerList = [
      EVT.list.downloadComplete,
      EVT.list.downloadError,
      EVT.list.downloadPause,
      EVT.list.downloadStop,
      EVT.list.downloadSuccess,
      EVT.list.crawlStart,
    ]
    clearDownloadTimeoutTimerList.forEach((evt) => {
      window.addEventListener(evt, () => {
        window.clearTimeout(this.checkDownloadTimeoutTimer)
      })
    })

    // 监听浏览器返回的消息
    browser.runtime.onMessage.addListener((msg: any) => {
      if (!this.taskBatch) {
        return
      }

      if (!this.isDownloadedMsg(msg)) {
        return
      }

      // 提示文件名变成了UUID 的情况
      // 注意：有些文件是不会返回消息的，所以它们不会触发这个提示
      if (msg.msg === 'downloaded' || msg.msg === 'download_err') {
        const task = this.taskList[msg.data?.id]
        // custody 保存不使用传统完成/错误消息；只有原生生产者的封存回调可以接管。
        if (task?.outcome) return
        if (
          !task ||
          (task.diagnosticId && task.diagnosticId !== msg.data.diagnosticId)
        ) {
          if (msg.data?.blobURLFront) URL.revokeObjectURL(msg.data.blobURLFront)
          return
        }
        if (msg.msg === 'download_err' && task.completion) {
          if (
            task.outcome &&
            task.outcomeReason ===
              (msg.err === 'USER_CANCELED'
                ? 'user-cancelled'
                : 'browser-save-failed')
          )
            return
          task.completion = 'failed'
          this.pauseDownload('native-completion-failed')
          return
        }
      }
      if (msg.data?.uuid) {
        log.log(lang.transl('_uuid'), 'filenameUUID')
        // 显示作品 id 和异常的文件名，方便用户重新下载这些文件
        // 由于此时不确定这个 id 的类型，所以不显示作品链接，只显示 id
        const tip = lang.transl(
          '_显示作品id和异常的文件名',
          msg.data.id,
          msg.data.browserSetFilename || ''
        )
        // 一个 id 可能产生多个文件，所以可能显示多条提示，这是正常的。不需要给 log 语句添加 key
        log.warning(tip)

        msgBox.once(this.uuidTip, lang.transl('_uuid'), 'show')

        // 一旦检测到文件名异常，就会暂停下载
        this.pauseDownload('filename-uuid')
      }

      // 检测扩展名是 .jfif 的情况
      if (msg.data?.browserSetFilename?.endsWith('.jfif')) {
        log.warning(lang.transl('_提示扩展名为jfif的问题'), 'filenameJFIF')
      }

      // 文件下载成功
      if (msg.msg === 'downloaded') {
        void this.completeSavedFile(msg.data)
      } else if (msg.msg === 'download_err') {
        if (msg.data.diagnosticId) {
          downloadDiagnostics.enter(
            msg.data.diagnosticId,
            'page-download-error',
            { browserDownloadId: msg.data.browserDownloadId, error: msg.err }
          )
        }
        // 浏览器把文件保存到本地失败

        // 用户操作导致下载取消的情况，跳过这个文件，不再重试保存它。触发条件如：
        // 用户在浏览器弹出“另存为”对话框时取消保存
        // 用户让 IDM 转接这个下载时
        if (msg.err === 'USER_CANCELED') {
          log.error(
            lang.transl(
              '_user_canceled_tip',
              Tools.createWorkLink(msg.data.id),
              msg.err || 'unknown'
            )
          )

          const task = this.taskList[msg.data.id]
          if (task?.outcome) {
            void this.settleOutcome(task, 'user-cancelled', () =>
              this.downloadOrSkipAFile(msg.data, true)
            )
            return
          }
          const advanced = this.downloadOrSkipAFile(msg.data)
          if (advanced && msg.data.diagnosticId) {
            downloadDiagnostics.finish(
              msg.data.diagnosticId,
              'page-download-canceled',
              { browserDownloadId: msg.data.browserDownloadId, error: msg.err }
            )
          }
          return
        }

        // 其他原因，下载器会重试保存这个文件
        log.error(
          lang.transl(
            '_save_file_failed_tip',
            Tools.createWorkLink(msg.data.id),
            msg.err || 'unknown'
          )
        )

        if (msg.err === 'FILE_FAILED') {
          log.error(lang.transl('_FILE_FAILED_tip'))
        }

        EVT.fire('saveFileError')
        // 重新下载这个文件
        // 但并不确定能否如预期一样重新下载这个文件
        void this.saveFileError(msg.data).catch((error: unknown) => {
          console.error('重试保存文件失败', error)
          if (msg.data.diagnosticId) {
            downloadDiagnostics.enter(
              msg.data.diagnosticId,
              'page-save-retry-rejected',
              { error: downloadDiagnostics.errorDetails(error) }
            )
          }
        })
      }
    })

    // 下载完成、抓取结果为空或托管抓取撤销写入权限后，推进等待任务
    const checkWaitingIdListEvents = [
      EVT.list.downloadComplete,
      EVT.list.crawlEmpty,
      EVT.list.managedCrawlTerminal,
    ]
    checkWaitingIdListEvents.forEach((evt) => {
      window.addEventListener(evt, () => {
        // 如果有等待中的下载任务，则开始下载等待中的任务
        if (store.waitingIdList.length === 0) {
          toast.success(lang.transl('_下载完毕'), {
            position: 'center',
          })

          // 通知后台清除保存的此标签页的 idList
          browser.runtime.sendMessage({
            msg: 'clearDownloadsTempData',
          })
        } else {
          // 下载等待中的任务
          window.clearTimeout(this.crawlIdListTimer)
          this.crawlIdListTimer = window.setTimeout(() => {
            const idList = [...store.waitingIdList]
            store.waitingIdList = []
            EVT.fire('crawlIdList', idList)
          }, 0)
        }
      })
    })
  }

  private createDownloadArea() {
    const html = `<div class="download_area">
    <div class="centerWrap_btns">
      <slot data-name="downloadControlBtns"></slot>
    </div>
    <div class="download_status_text_wrap">
      <span data-xztext="_当前状态"></span>
      <span class="down_status" data-xztext="_未开始下载"></span>
      <span class="skip_tip warn"></span>
      <span class="convert_tip warn"></span>
      <span class="bmkAfterDL_tip green"></span>
    </div>
    </div>`

    this.wrapper = Tools.useSlot('downloadArea', html) as HTMLDivElement
    lang.register(this.wrapper)

    // 添加按钮
    Tools.addBtn(
      'downloadControlBtns',
      '_开始下载',
      '',
      'startDownload',
      'primary',
      'success'
    ).addEventListener('click', () => {
      this.startDownload()
    })

    Tools.addBtn(
      'downloadControlBtns',
      '_暂停下载',
      '',
      'pauseDownload',
      'primary',
      'warning'
    ).addEventListener('click', () => {
      this.pauseDownload('user')
    })

    Tools.addBtn(
      'downloadControlBtns',
      '_停止下载',
      '',
      'stopDownload',
      'primary',
      'danger'
    ).addEventListener('click', () => {
      this.stopDownload()
    })

    Tools.addBtn(
      'downloadControlBtns',
      '_复制url',
      '',
      'copyURLs',
      'secondary',
      'brand'
    ).addEventListener('click', () => {
      EVT.fire('showURLs')
    })
  }

  private createResultBtns() {
    // 只在 pixiv 上添加这些按钮
    if (Utils.isPixiv()) {
      // 导入抓取结果
      this.resultBtns.importJSON = Tools.addBtn(
        'exportResult',
        '_导入抓取结果',
        '',
        'importCrawlResults',
        'secondary',
        'brand'
      )
      // 导入抓取结果的按钮始终显示，因为它需要始终可用。
      // 导出抓取结果的按钮只有在可以准备下载时才显示

      this.resultBtns.importJSON.addEventListener(
        'click',
        () => {
          EVT.fire('importResult')
        },
        false
      )

      // 导出抓取结果
      this.resultBtns.exportJSON = Tools.addBtn(
        'exportResult',
        '_导出抓取结果',
        '',
        'exportCrawlResultsJSON',
        'secondary',
        'brand'
      )
      this.resultBtns.exportJSON.style.display = 'none'

      this.resultBtns.exportJSON.addEventListener(
        'click',
        () => {
          EVT.fire('exportResult')
        },
        false
      )

      // 导出 csv
      this.resultBtns.exportCSV = Tools.addBtn(
        'exportResult',
        '_导出csv',
        '',
        'exportCrawlResultsCSV',
        'secondary',
        'brand'
      )
      this.resultBtns.exportCSV.style.display = 'none'

      this.resultBtns.exportCSV.addEventListener(
        'click',
        () => {
          EVT.fire('exportCSV')
        },
        false
      )
    }
  }

  /** 抓取完毕之后更新状态，并决定是否立即开始下载 */
  private async readyDownload(openPanel = true) {
    if (managedCrawlBlocksDownload()) return
    if (states.busy) {
      return
    }
    if (store.result.length === 0) {
      return progressBar.reset(0)
    }

    this.automationPrepared = false
    const queue = getAutomationQueueIdentity()
    const command = getAutomationCommandBindings().token
    try {
      await exportCustody.resolveMode()
    } catch (error) {
      console.error('下载准备无法确认本地保存模式', error)
      return
    }
    if (
      states.busy ||
      managedCrawlBlocksDownload() ||
      queue !== getAutomationQueueIdentity() ||
      command !== getAutomationCommandBindings().token ||
      exportCustody.snapshot().failed
    )
      return

    if (settings.downloadUgoiraFirst) {
      store.resultMeta.sort(Tools.sortUgoiraFirst)
      store.result.sort(Tools.sortUgoiraFirst)
    }

    EVT.fire('readyDownload')

    this.showResultBtns()

    this.showDownloadArea()

    this.setDownloaded()

    this.setDownloadThread()
    this.automationPrepared = true

    // 是否自动开始下载

    // 在插画漫画搜索页面里，如果启用了“预览搜索页面的筛选结果”
    if (
      pageType.type === pageType.list.ArtworkSearch &&
      settings.previewResult
    ) {
      // 对于普通下载任务，阻止自动下载
      if (!states.quickCrawl && !states.crawlTagList) {
        openPanel && EVT.fire('openSettingsPanel')
        return
      }
    }

    // 处理快速下载任务
    if (states.quickCrawl || states.crawlTagList) {
      if (settings.autoStartDownloadForQuickDownload) {
        this.startDownload()
      } else {
        // 如果快速下载任务被设置为不自动开始下载，则打开设置面板，告诉用户抓取已经完成，并且可以手动开始下载
        // 如果快速下载任务可以自动开始下载，则不需要打开设置面板，这样减少了对用户的打扰。而且快速下载任务的抓取结果通常是小批量的，可以很快下载完毕，所以不需要打开设置面板来查看下载进度。
        openPanel && EVT.fire('openSettingsPanel')
      }
    } else {
      // 处理普通下载任务
      if (settings.autoStartDownload) {
        this.startDownload()
      }

      // 普通下载任务总是会打开设置面板
      openPanel && EVT.fire('openSettingsPanel')
    }
  }

  /** 准备完成且保存模式已确定后，才允许修改位图和建立下载线程。 */
  private startDownload(end?: number) {
    if (managedCrawlBlocksDownload()) return
    if (!this.automationPrepared || !nativeOutcomes.ready()) return
    if (states.busy) {
      return toast.error(lang.transl('_当前任务尚未完成'))
    }

    if (store.result.length === 0) {
      return toast.error(lang.transl('_没有可用的抓取结果'))
    }

    if (this.pause) {
      // 从上次中断的位置继续下载
      // 把“使用中”的下载状态重置为“未使用”
      downloadStates.resume()
    } else {
      // 如果之前没有暂停任务，也没有进入恢复模式，则重新下载
      // 初始化下载状态列表
      downloadStates.init()
    }

    this.reset()
    this.batchEnd = end
    this.taskBatch = Date.now() // 修改本批下载任务的标记
    this.taskList = {} // 重置下载任务列表

    msgBox.resetOnce(this.uuidTip)

    this.setDownloaded()

    this.setDownloadThread()
    this.automationPrepared = true

    EVT.fire('downloadStart')

    // 建立并发下载线程
    const batch = this.taskBatch
    for (let i = 0; i < this.thread; i++) {
      window.setTimeout(() => {
        if (batch === this.taskBatch && !this.pause && !this.stop)
          this.createDownload(i)
      }, 0)
    }

    toast.show(lang.transl('_开始下载'))
    log.log(lang.transl('_正在下载中'))

    if (Config.mobile) {
      log.warning(lang.transl('_移动端浏览器可能不会建立文件夹的说明'))
      if (Config.isFirefox) {
        log.warning(lang.transl('_在移动版Firefox上提示无法可靠的批量下载'))
      }
    }
  }

  /** 暂停下载并保留原因；明确暂停会取消延迟自动重试。 */
  private pauseDownload(reason = 'user') {
    if (store.result.length === 0) {
      return
    }

    // 停止的优先级高于暂停。点击停止可以取消暂停状态，但点击暂停不能取消停止状态
    if (this.stop === true) {
      return
    }

    if (
      this.pause &&
      this.pauseReason === 'retry-errors' &&
      reason !== 'retry-errors'
    ) {
      this.pauseReason = reason
      // 已暂停，只需取消重试；重复事件会清除批量收藏等其他任务的 busy 状态。
      EVT.fire('downloadPauseReasonChange')
      return
    }

    if (this.pause === false) {
      // 如果正在下载中
      if (states.busy) {
        this.pause = true
        this.pauseReason = reason
        // 正常批次最后一项仍需在事件返回后记录真实的完成或跳过原因。
        if (reason !== 'batch-checkpoint')
          downloadDiagnostics.finishAll('download-paused')
        log.warning('⏸️' + lang.transl('_下载已暂停'))
        // 输出空字符串，起到占据一个空行的效果，使得日志看起来更清晰
        log.log('')

        EVT.fire('downloadPause')
      } else {
        // 不在下载中的话不允许启用暂停功能
        return
      }
    }
  }

  // 停止下载
  private stopDownload() {
    if (store.result.length === 0 || this.stop) {
      return
    }

    this.stop = true
    downloadDiagnostics.finishAll('download-stopped')
    log.error('🛑' + lang.transl('_下载已停止'))
    // 输出空字符串，起到占据一个空行的效果，使得日志看起来更清晰
    log.log('')
    this.pause = false
    this.pauseReason = null

    EVT.fire('downloadStop')
  }

  /** 失败也先保留恢复义务；原有有界下载重试仍由控制器决定。 */
  private downloadError(id: string) {
    const task = this.taskList[id]
    if (!task) return
    if (task.outcome) {
      void this.settleOutcome(task, 'download-failed', () =>
        this.retireFailedTask(id, task)
      )
      return
    }
    this.retireFailedTask(id, task)
  }

  /** 仅在失败结果持久化之后移除活动槽位，原生位置仍未完成。 */
  private retireFailedTask(id: string, task: TaskList[string]) {
    if (this.taskList[id] !== task) return
    delete this.taskList[id]
    this.activeCount--
    this.errorIdList.push(id)
    const no = task.progressBarIndex
    if (this.checkContinueDownload()) {
      this.createDownload(no)
    } else {
      this.checkCompleteWithError()
    }
  }

  private setDownloaded() {
    this.downloaded = downloadStates.downloadedCount()

    // 显示下载进度
    const text = `${this.downloaded} / ${store.result.length}`
    log.log('➡️' + text, 'downloadProgress')

    // 设置总下载进度条
    progressBar.setTotalProgress(this.downloaded)

    store.remainingDownload = store.result.length - this.downloaded

    // 所有文件正常下载完毕（跳过下载的文件也算正常下载）
    // 最后一批仍走正常完成逻辑。中间批次等所有已分配任务结算后才暂停。
    if (
      this.batchEnd !== undefined &&
      this.downloaded === this.batchEnd &&
      this.downloaded < store.result.length &&
      downloadStates.summary().inProgress === 0
    ) {
      this.pauseDownload('batch-checkpoint')
      return
    }
    if (this.downloaded === store.result.length) {
      log.persistentRefresh('downloadProgress')
      log.success('✅' + lang.transl('_下载完毕'))
      // 输出空字符串，起到占据一个空行的效果，使得日志看起来更清晰
      log.log('')

      window.setTimeout(() => {
        // 延后触发下载完成的事件。因为下载完成事件是由上游事件（跳过下载，或下载成功事件）派生的，如果这里不延迟触发，可能导致其他模块先接收到下载完成事件，后接收到上游事件。
        EVT.fire('downloadComplete')
      }, 0)
      this.reset()
    }

    this.checkCompleteWithError()
  }

  // 设置下载线程数量
  private setDownloadThread() {
    const setThread = settings.downloadThread
    if (
      setThread < 1 ||
      setThread > Config.downloadThreadMax ||
      isNaN(setThread)
    ) {
      // 如果数值非法，则重设为默认值
      this.thread = Config.downloadThreadMax
      setSetting('downloadThread', Config.downloadThreadMax)
    } else {
      this.thread = setThread // 设置为用户输入的值
    }

    // 如果剩余任务数量少于下载线程数
    if (store.result.length - this.downloaded < this.thread) {
      this.thread = store.result.length - this.downloaded
    }

    // 重设下载进度条
    progressBar.reset(this.thread, this.downloaded)
  }

  /** 保持原生重试延迟，在新下载实例接管后才结束旧尝试的诊断。 */
  private async saveFileError(data: DonwloadSuccessData) {
    if (this.pause || this.stop) {
      return false
    }

    if (data.diagnosticId) {
      downloadDiagnostics.enter(data.diagnosticId, 'page-save-retry-pending', {
        browserDownloadId: data.browserDownloadId,
      })
    }
    const task = this.taskList[data.id]
    if (task?.outcome) {
      const recorded = await this.settleOutcome(
        task,
        'browser-save-failed',
        () => {}
      )
      if (!recorded) return false
    }
    await Utils.sleep(3000)
    if (!task || this.taskList[data.id] !== task || this.pause || this.stop)
      return false
    delete this.taskList[data.id]
    this.activeCount--
    // 复位这个任务的状态
    downloadStates.setState(task.index, -1)
    // 建立下载任务，再次下载它
    if (data.diagnosticId) assetAttemptEvidence.saveRetry(data.diagnosticId)
    const started = this.createDownload(task.progressBarIndex)
    if (started && data.diagnosticId) {
      downloadDiagnostics.finish(data.diagnosticId, 'page-save-retry-started', {
        browserDownloadId: data.browserDownloadId,
      })
    }
    return started
  }

  /** 先结算副产物和历史，再派发成功和修改位图；失败保留当前任务且不自动重试。 */
  private async completeSavedFile(data: DonwloadSuccessData) {
    const task = this.taskList[data.id]
    if (
      !task ||
      task.completion ||
      (task.diagnosticId && task.diagnosticId !== data.diagnosticId)
    )
      return
    task.completion = 'pending'
    try {
      const result = store.result[task.index]
      if (!result || result.id !== data.id)
        throw new Error('Download completion position changed')
      const current = () =>
        !this.stop &&
        task.completion === 'pending' &&
        this.taskList[data.id] === task &&
        store.result[task.index] === result &&
        getAutomationQueueIdentity() === task.queueIdentity &&
        assetVersionKey(result) === task.versionDigest &&
        downloadStates.states[task.index] === 0 &&
        this.pauseReason !== 'native-completion-failed'
      if (data.diagnosticId)
        downloadDiagnostics.enter(
          data.diagnosticId,
          'page-download-result-received',
          {
            browserDownloadId: data.browserDownloadId,
          }
        )
      URL.revokeObjectURL(data.blobURLFront)
      await completeDownload(
        result,
        data,
        current,
        task.run,
        task.outcome
          ? async (blob, key) => {
              await task.outcome!.save(blob, key, 'auxiliary')
            }
          : undefined
      )
      if (task.outcome) await task.outcome.finish('complete')
      if (!current()) throw new Error('Download completion ownership changed')
      EVT.fire('downloadSuccess', data)
      if (!current() || !this.downloadOrSkipAFile(data, true))
        throw new Error('Download completion advancement rejected')
      if (data.diagnosticId)
        downloadDiagnostics.finish(
          data.diagnosticId,
          'page-download-complete',
          {
            browserDownloadId: data.browserDownloadId,
          }
        )
    } catch (error) {
      task.completion = 'failed'
      console.error('原生下载完成结算失败，保留未完成位置', error)
      if (this.taskList[data.id] === task)
        this.pauseDownload('native-completion-failed')
    }
  }

  /** 跳过、取消和失败在推进或重试之前持久化；迟到的回复不能作用于新槽位。 */
  private async settleOutcome(
    task: TaskList[string],
    reason: OutcomeReason,
    settled: () => void | boolean
  ) {
    if (task.completion) {
      if (task.outcomeReason === reason) return false
      if (task.completion === 'pending') {
        task.completion = 'failed'
        this.pauseDownload('native-outcome-failed')
      }
      return false
    }
    task.completion = 'pending'
    task.outcomeReason = reason
    const result = store.result[task.index]
    const current = () =>
      result &&
      !this.stop &&
      task.completion === 'pending' &&
      this.taskList[result.id] === task &&
      store.result[task.index] === result &&
      getAutomationQueueIdentity() === task.queueIdentity &&
      assetVersionKey(result) === task.versionDigest &&
      downloadStates.states[task.index] === 0
    try {
      if (!current() || !task.outcome)
        throw new Error('Native outcome ownership changed')
      await task.outcome.finish(reason)
      if (!current()) throw new Error('Native outcome ownership changed')
      if (settled() === false)
        throw new Error('Native outcome advancement rejected')
      return true
    } catch (error) {
      task.completion = 'failed'
      console.error('原生结果未确认，保留未完成位置', error)
      if (result && this.taskList[result.id] === task)
        this.pauseDownload('native-outcome-failed')
      return false
    }
  }

  /** 在所有完成屏障结束后修改原生位图；跳过仍保留其独立结果事件。 */
  private downloadOrSkipAFile(
    data: DonwloadSuccessData | DonwloadSkipData,
    settled = false
  ) {
    const task = this.taskList[data.id]
    if (!task || (task.diagnosticId && task.diagnosticId !== data.diagnosticId))
      return false
    if (task.completion && (!settled || task.completion !== 'pending'))
      return false
    try {
      // 更改这个任务状态为“已完成”
      downloadStates.setState(task.index, 1)
      EVT.fire('downloadPositionSettled')
      delete this.taskList[data.id]
      this.activeCount--

      // 统计已下载数量
      this.setDownloaded()

      if (this.capacityDrain) {
        void this.checkCompleteWithError()
        return true
      }

      // 是否继续下载
      const no = task.progressBarIndex
      if (this.checkContinueDownload()) {
        this.createDownload(no)
      }
      return true
    } catch (error) {
      // 捕获推进任务时的异常，避免任务卡住却没有提示
      console.error('downloadOrSkipAFile 执行出错', error)
      return false
    }
  }

  // 当一个文件下载成功或失败之后，检查是否还有后续下载任务
  private checkContinueDownload() {
    // 如果没有全部下载完毕
    if (this.downloaded < store.result.length) {
      // 如果任务已停止
      if (this.pause || this.stop) {
        return false
      }
      // 如果已完成的数量 加上 线程中未完成的数量，仍然没有达到文件总数，继续添加任务
      if (this.downloaded + this.thread - 1 < store.result.length) {
        return true
      } else {
        return false
      }
    } else {
      return false
    }
  }

  /** 查找并建立下载；返回是否已将任务交给新的 Download 实例。 */
  private createDownload(progressBarIndex: number) {
    if (this.capacityDrain) {
      void this.checkCompleteWithError()
      return false
    }
    if (this.batchEnd !== undefined) {
      const counts = downloadStates.summary()
      if (counts.completed + counts.inProgress >= this.batchEnd) {
        void this.checkCompleteWithError()
        return false
      }
    }
    const index = downloadStates.getFirstDownloadItem()
    if (index === undefined) {
      // 当已经没有需要下载的作品时，检查是否带着错误完成了下载
      // 如果下载过程中没有出错，就不会执行到这个分支
      this.checkCompleteWithError()
      return false
    } else {
      const workData = store.result[index]
      const task: TaskList[string] = {
        index,
        progressBarIndex,
        queueIdentity: getAutomationQueueIdentity(),
        versionDigest: assetVersionKey(workData),
        run: getAutomationCommandBindings().token,
      }
      this.taskList[workData.id] = task
      this.activeCount++
      try {
        task.outcome = nativeOutcomes.capture(
          index,
          workData,
          () => this.taskList[workData.id] === task
        )
      } catch (error) {
        task.completion = 'failed'
        console.error('原生结果队列绑定失败', error)
        this.pauseDownload('native-outcome-failed')
        return false
      }
      const argument: downloadArgument = {
        isCurrent: () => this.taskList[workData.id] === task,
        id: workData.id,
        result: workData,
        index: index,
        progressBarIndex: progressBarIndex,
        taskBatch: this.taskBatch,
        outcome: task.outcome,
        custodySaved: task.outcome
          ? async (data) => {
              if (
                this.taskList[workData.id] !== task ||
                data.diagnosticId !== task.diagnosticId
              )
                throw new Error('Native custody completion owner changed')
              await this.completeSavedFile(data)
            }
          : undefined,
      }

      // 建立下载
      task.diagnosticId = new Download(
        progressBarIndex,
        argument,
        index
      ).diagnosticId
      return true
    }
  }

  // 在有下载出错的情况下，是否已经完成了下载
  private async checkCompleteWithError() {
    if (this.capacityDrain) {
      if (this.activeCount === 0) {
        // 原生失败槽位通常到下一轮才复位；资源暂停必须先形成无活动写入的边界。
        // 仅复位已通过 retireFailedTask 持久化结果的槽位，不掩盖未知活动状态。
        const errors = new Set(this.errorIdList)
        if (
          Object.keys(this.taskList).length ||
          downloadStates.states.some(
            (state, index) =>
              state === 0 && !errors.has(store.result[index]?.id)
          )
        ) {
          this.pauseDownload('native-outcome-failed')
          return
        }
        let changed = false
        downloadStates.states.forEach((state, index) => {
          if (state === 0) {
            downloadStates.setState(index, -1)
            changed = true
          }
        })
        if (changed) EVT.fire('downloadPositionSettled')
        this.pauseDownload('storage-budget')
      }
      return
    }
    if (
      !this.pause &&
      !this.stop &&
      states.downloading &&
      this.errorIdList.length > 0 &&
      this.downloaded + this.errorIdList.length ===
        (this.batchEnd ?? store.result.length)
    ) {
      // 进入暂停状态，等待一段时间后自动开始下载，重试下载出错的文件
      const taskBatch = this.taskBatch
      this.pauseDownload('retry-errors')
      log.log(lang.transl('_稍后会重试下载失败的文件'))
      await Utils.sleep(2000)
      // 用户/自动化暂停、停止或队列替换后，旧重试不能启动当前队列。
      if (
        this.pause &&
        this.pauseReason === 'retry-errors' &&
        !this.stop &&
        this.taskBatch === taskBatch
      ) {
        this.startDownload(this.batchEnd)
      }
    }
  }

  private reset() {
    this.capacityDrain = false
    this.batchEnd = undefined
    this.activeCount = 0
    this.taskList = {}
    this.pause = false
    this.pauseReason = null
    this.stop = false
    this.errorIdList = []
    this.downloaded = 0
  }

  private showDownloadArea() {
    this.wrapper.style.display = 'block'
  }

  private hideDownloadArea() {
    this.wrapper.style.display = 'none'
  }

  private showResultBtns() {
    this.resultBtns.exportJSON.style.display = 'flex'
    this.resultBtns.exportCSV.style.display = 'flex'
  }

  private hideResultBtns() {
    this.resultBtns.exportJSON.style.display = 'none'
    this.resultBtns.exportCSV.style.display = 'none'
  }
}

new DownloadControl()
