import { EVT } from '../EVT'
import { Tools } from '../Tools'
import { store } from '../store/Store'
import { lang } from '../Language'
import { Utils } from '../utils/Utils'
import { toast } from '../Toast'
import { log } from '../Log'
import { exportCustody } from './ExportCustody'

class ExportResult {
  constructor() {
    this.bindEvents()
  }

  /** 在生成 JSON 的首次异步步骤之前登记导出屏障。 */
  private bindEvents() {
    window.addEventListener(EVT.list.exportResult, () => {
      void exportCustody.track(() => this.output())
    })
  }

  /** 每个分块等待本地交接，全部确认后才显示成功。 */
  private async output() {
    if (store.result.length === 0) {
      toast.error(lang.transl('_没有可用的抓取结果'))
      return
    }

    const resultList = await Utils.json2BlobSafe(store.result)
    for (const result of resultList) {
      await Utils.downloadFile(
        result.url,
        `result-total ${result.total}-${Utils.replaceUnsafeStr(
          Tools.getPageTitle()
        )}-${Tools.formatDateTimeInFilename(store.crawlCompleteTime)}.json`,
        result.blob
      )
    }

    const msg = lang.transl('_导出成功')
    log.success(msg)
    toast.success(msg)
  }
}

new ExportResult()
