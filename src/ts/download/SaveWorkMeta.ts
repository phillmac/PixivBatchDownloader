import { EVT } from '../EVT'
import { fileName } from '../FileName'
import { Result } from '../store/StoreType'
import { settings } from '../setting/Settings'
import { Utils } from '../utils/Utils'
import { Tools } from '../Tools'
import { SendDownload } from './SendDownload'
import { workSidecarKey } from './WorkSidecarSource'
import type { AuxiliaryHandoff } from './CustodyProducer'

// 为每个作品创建一个单独的文件，保存这个作品的元数据
class SaveWorkMeta {
  constructor() {
    this.bindEvents()
  }

  // 已经保存了元数据的作品的 id
  // 一个作品里可能有多张图片，所以可能触发多次下载完成事件。这里保存作品 id 来避免重复保存元数据文件
  /** 仅在当前队列保留已提交的作品版本；多个页面共享同一副产物。 */
  private savedIds = new Set<string>()
  /** 同一作品的并发页面等待同一个保存承诺，不启动第二份副产物。 */
  private pending = new Map<string, Promise<boolean | void>>()

  private readonly CRLF = '\n' // txt 文件中使用的换行符

  /** 原生运行完成或重新开始时释放版本缓存；旧承诺仍检查原槽位所有权。 */
  private bindEvents() {
    // 当开始新的抓取，以及下载完毕时，清空保存的 id 列表
    const resetIdsEvt = [
      EVT.list.crawlStart,
      EVT.list.downloadStart,
      EVT.list.downloadComplete,
    ]
    resetIdsEvt.forEach((evt) => {
      window.addEventListener(evt, () => {
        this.savedIds.clear()
      })
    })
  }

  // 添加一项元数据
  // 在 name 和 value 后面添加换行符
  private addMeta(name: string, value: string) {
    return `${name}${this.CRLF}${value}${this.CRLF.repeat(2)}`
  }

  private getWorkURL(data: Result) {
    return `https://www.pixiv.net/${data.type === 3 ? 'n' : 'i'}/${data.idNum}`
  }

  private joinTags(tags: String[]) {
    const format = tags.map((tag) => '#' + tag)
    return format.join(this.CRLF)
  }

  // 根据作品类型判断是否需要保存它的元数据
  private checkNeedSave(type: 0 | 1 | 2 | 3): boolean {
    switch (type) {
      case 0:
        return settings.saveMetaType0
      case 1:
        return settings.saveMetaType1
      case 2:
        return settings.saveMetaType2
      case 3:
        return settings.saveMetaType3
      default:
        return false
    }
  }

  /** 原生控制器等待副产物提交；失败不登记完成，后续恢复保留明确的未完成位置。 */
  public async saveFor(
    data: Result,
    check: () => void,
    run = '',
    handoff?: AuxiliaryHandoff
  ) {
    check()
    const key = JSON.stringify([run, !!handoff, workSidecarKey(data)])
    if (this.savedIds.has(key)) return
    let pending = this.pending.get(key)
    if (!pending) {
      pending = this.saveMeta(data, check, handoff)
      this.pending.set(key, pending)
    }
    try {
      const submitted = await pending
      check()
      if (submitted) this.savedIds.add(key)
    } finally {
      if (this.pending.get(key) === pending) this.pending.delete(key)
    }
  }

  /** 使用完成屏障固定的作品级快照，不随页面完成顺序或后续队列替换改变。 */
  private async saveMeta(
    data: Result,
    check: () => void,
    handoff?: AuxiliaryHandoff
  ) {
    // 如果所有类型的作品都不需要保存元数据
    if (
      !settings.saveMetaType0 &&
      !settings.saveMetaType1 &&
      !settings.saveMetaType2 &&
      !settings.saveMetaType3
    ) {
      return
    }

    if (!settings.saveMetaFormatTXT && !settings.saveMetaFormatJSON) {
      return
    }

    if (this.checkNeedSave(data.type) === false) {
      return
    }

    // 生成文件名
    // 元数据文件需要和它对应的图片/小说文件的路径相同，文件名相似，这样它们才能在资源管理器里排在一起，便于查看

    // 生成这个数据的路径和文件名
    const _fileName = fileName.createFileName(data)
    // 取出后缀名之前的部分
    const index = _fileName.lastIndexOf('.')
    let part1 = _fileName.substring(0, index)

    if (!settings.zeroPadding) {
      // 把 id 字符串换成数字 id，这是为了去除 id 后面可能存在的序号，如 p0
      // 但如果用户启用了在序号前面填充 0，则不替换 id，因为文件名里的 id 后面可能带多个 0，如 p000，用 idNum 去替换的话替换不了后面两个 0
      part1 = part1.replace(data.id, data.idNum.toString())
    }
    // 拼接出元数据文件的文件名，不包含后缀名
    const metaFileName = `${part1}-meta`

    await this.saveTXT(data, metaFileName, check, handoff)
    await this.saveJSON(data, metaFileName, check, handoff)
    return true
  }

  /** 等待当前格式提交，并把失败传回原生完成屏障。 */
  private async saveTXT(
    data: Result,
    metaFileName: string,
    check: () => void,
    handoff?: AuxiliaryHandoff
  ) {
    if (!settings.saveMetaFormatTXT) {
      return
    }

    const fileContent: string[] = []
    fileContent.push(this.addMeta('ID', data.idNum.toString()))
    fileContent.push(this.addMeta('URL', this.getWorkURL(data)))
    if (data.type !== 3) {
      fileContent.push(this.addMeta('Original', data.original))
    }
    fileContent.push(this.addMeta('Thumbnail', data.thumb))
    fileContent.push(
      this.addMeta('xRestrict', Tools.getXRestrictText(data.xRestrict)!)
    )

    const checkAITag = data.tags.includes('AI生成')
    fileContent.push(
      this.addMeta(
        'AI',
        Tools.getAITypeTextEnglish(checkAITag ? 2 : data.aiType || 0)
      )
    )
    fileContent.push(this.addMeta('User', data.user))
    fileContent.push(this.addMeta('UserID', data.userId))
    fileContent.push(this.addMeta('Title', data.title))
    fileContent.push(
      this.addMeta(
        'Description',
        Utils.htmlToText(Tools.replaceATag(data.description))
      )
    )
    fileContent.push(this.addMeta('Tags', this.joinTags(data.tags)))
    if (data.type !== 3) {
      fileContent.push(
        this.addMeta('Size', `${data.fullWidth} x ${data.fullHeight}`)
      )
    }
    fileContent.push(this.addMeta('Bookmark', data.bmk.toString()))
    fileContent.push(this.addMeta('Date', data.date))

    // 保存文件
    const blob = new Blob(fileContent, {
      type: 'text/plain',
    })
    await SendDownload.noReply(
      blob,
      metaFileName + '.txt',
      Tools.chooseDownloadMethod(!settings.rememberTheLastSaveLocation),
      undefined,
      check,
      handoff
    )
  }

  /** 等待当前格式提交，并把失败传回原生完成屏障。 */
  private async saveJSON(
    data: Result,
    metaFileName: string,
    check: () => void,
    handoff?: AuxiliaryHandoff
  ) {
    if (!settings.saveMetaFormatJSON) {
      return
    }

    // 保存文件
    const blob = Utils.json2Blob(data)
    await SendDownload.noReply(
      blob,
      metaFileName + '.json',
      Tools.chooseDownloadMethod(!settings.rememberTheLastSaveLocation),
      undefined,
      check,
      handoff
    )
  }
}

/** 由原生完成屏障调用；其余抓取事件仍使用同一实例。 */
export const saveWorkMeta = new SaveWorkMeta()
