import { EVT } from './EVT'
import { lang } from './Language'
import { toast } from './Toast'
import { Tools } from './Tools'
import { Utils } from './utils/Utils'
import { settings } from './setting/Settings'
import { exportCustody } from './download/ExportCustody'

export interface RecordItem {
  html: string
  level: number
  key: string
}

class ExportLog {
  constructor() {
    const clearRecordEvents = [EVT.list.clearLog]
    clearRecordEvents.forEach((evt) => {
      window.addEventListener(evt, () => {
        this.record = []
        this.units = 0
        this.evicted = 0
      })
    })

    // 虽然导出日志的时机设置可以选择“抓取完毕”或者“下载完毕”其中之一，但有些任务可能不会触发对应的事件，或者与用户的预期不符。所以在必要时，可以触发此事件来导出日志，它不会判断导出时机的设置。
    // 目前这个事件是为了处理合并系列小说的任务。合并系列小说有时只会触发抓取完毕的事件，有时甚至不会触发这个事件。有些用户以为合并完成就算是下载完毕，所以选择了“下载完毕”的时机，结果没有导出日志。所以我针对性处理一下。
    window.addEventListener(EVT.list.exportLogsTiming, () => {
      if (settings.exportLog) {
        void exportCustody.track(() => this.export())
      }
    })

    window.addEventListener(EVT.list.forceExportLogs, () => {
      void exportCustody.track(() => this.export(true))
    })

    window.addEventListener(EVT.list.crawlComplete, () => {
      if (settings.exportLog && settings.exportLogTiming === 'crawlComplete') {
        void exportCustody.track(() => this.export())
      }
    })

    window.addEventListener(EVT.list.downloadComplete, () => {
      if (
        settings.exportLog &&
        settings.exportLogTiming === 'downloadComplete'
      ) {
        void exportCustody.track(() => this.export())
      }
    })
  }

  private record: RecordItem[] = []
  /** 同时限制记录数和 UTF-16 字符数。 */
  private units = 0
  /** 导出时说明省略行数，避免截断日志被误作完整记录。 */
  private evicted = 0

  public push(data: RecordItem) {
    if (data.key) {
      const index = this.record.findIndex((item) => item.key === data.key)
      if (index !== -1) {
        const old = this.record.splice(index, 1)[0]
        this.units -= old.html.length + old.key.length
      }
    }
    const length = data.html.length + data.key.length
    if (length > 1024 * 1024) {
      this.evicted++
      return
    }
    while (this.record.length >= 2000 || this.units + length > 1024 * 1024) {
      const old = this.record.shift()!
      this.units -= old.html.length + old.key.length
      this.evicted++
    }
    this.record.push(data)
    this.units += length
  }

  /** 当持久化一条日志时，在记录里找到对应的条目，将其 key 清空。这样之后可以再次添加相同 key 的日志 */
  public unsetKey(key: string) {
    const index = this.record.findIndex((item) => item.key === key)
    if (index !== -1) {
      this.units -= key.length
      this.record[index].key = ''
    }
  }

  /**导出日志。手动导出时忽略自动导出的筛选设置 */
  private async export(force = false) {
    const logs: string[] = []
    if (this.evicted)
      logs.push(
        '<p>Older or oversized log entries omitted: ' + this.evicted + '</p>'
      )
    for (const record of this.record) {
      let html = ''
      if (force || (record.level !== 3 && settings.exportLogNormal)) {
        html = record.html
      }
      if (force || (record.level === 3 && settings.exportLogError)) {
        html = record.html
      }

      // 检查排除的关键字
      if (html) {
        let shouldExport = true
        if (
          !force &&
          settings.exportLog &&
          settings.exportLogExclude.length > 0
        ) {
          let checkStr = html
          // 如果含有作品链接，则只检查链接后面的部分。这是为了避免因作品 id 中包含要排除的关键字而导致错误的排除
          if (html.includes('<a href')) {
            const array = html.split('</a>')
            checkStr = array[array.length - 1]
          }
          const index = settings.exportLogExclude.findIndex((val) => {
            return checkStr.includes(val)
          })
          shouldExport = index === -1
        }
        if (shouldExport) {
          logs.push(html)
        }
      }
    }

    if (logs.length === 0) {
      return
    }

    const fileName = `log-${Utils.replaceUnsafeStr(
      Tools.getPageTitle()
    )}-${Tools.formatDateTimeInFilename()}.html`

    const content = `<!DOCTYPE html>
        <html>
        <body>
        <div id="logWrap">
        ${logs.join('\n')}
        </div>
        </body>
        </html>`

    const blob = new Blob([content], {
      type: 'text/html',
    })
    const url = URL.createObjectURL(blob)
    await Utils.downloadFile(url, fileName, blob)

    toast.success(lang.transl('_导出日志成功'), {
      position: 'center',
    })
  }
}

const exportLog = new ExportLog()
export { exportLog }
