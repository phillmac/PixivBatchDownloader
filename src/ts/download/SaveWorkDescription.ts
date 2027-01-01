import { EVT } from '../EVT'
import { store } from '../store/Store'
import { fileName } from '../FileName'
import { Result } from '../store/StoreType'
import { settings } from '../setting/Settings'
import { Utils } from '../utils/Utils'
import { Tools } from '../Tools'
import { lang } from '../Language'
import { log } from '../Log'
import { toast } from '../Toast'
import { SendDownload } from './SendDownload'
import { nameRuleManager } from '../setting/NameRuleManager'
import { workSidecarKey } from './WorkSidecarSource'
import type { AuxiliaryHandoff } from './CustodyProducer'
import { exportCustody } from './ExportCustody'

// 为每个作品创建一个 txt 文件，保存这个作品的简介
class SaveWorkDescription {
  constructor() {
    this.bindEvents()
  }

  /** 仅在当前队列保留已提交的作品版本；多个页面共享同一副产物。 */
  private savedIds = new Set<string>()
  /** 同一作品的并发页面等待同一个保存承诺，不启动第二份副产物。 */
  private pending = new Map<string, Promise<boolean | void>>()
  private hasLinkRegexp = /https?:\/\//

  /** 原生运行完成或重新开始时释放版本缓存，汇总仍使用原有抓取事件。 */
  private bindEvents() {
    // 当开始新的抓取时，清空保存的 id 列表
    for (const event of [
      EVT.list.crawlStart,
      EVT.list.downloadStart,
      EVT.list.downloadComplete,
    ]) {
      window.addEventListener(event, () => this.savedIds.clear())
    }

    window.addEventListener(EVT.list.crawlComplete, () => {
      void exportCustody.track(async () => {
        await Utils.sleep(50)
        await this.summary()
      })
    })
  }

  /** 如果所有作品类型都没有选中，就不需要保存简介 */
  private allWorkTypeUnchecked(): boolean {
    return (
      settings.saveDescriptionType0 === false &&
      settings.saveDescriptionType1 === false &&
      settings.saveDescriptionType2 === false &&
      settings.saveDescriptionType3 === false
    )
  }

  /** 根据作品类型，决定是否要保存它的简介 */
  private checkNeedSave(type: 0 | 1 | 2 | 3): boolean {
    switch (type) {
      case 0:
        return settings.saveDescriptionType0
      case 1:
        return settings.saveDescriptionType1
      case 2:
        return settings.saveDescriptionType2
      case 3:
        return settings.saveDescriptionType3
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
      pending = this.saveOne(data, check, handoff)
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
  private async saveOne(
    data: Result,
    check: () => void,
    handoff?: AuxiliaryHandoff
  ) {
    if (!settings.saveWorkDescription || !settings.saveEachDescription) {
      return
    }

    if (this.allWorkTypeUnchecked()) {
      return
    }

    if (data.description === '') {
      return
    }

    if (this.checkNeedSave(data.type) === false) {
      return
    }

    // 生成文件
    const desc = Utils.htmlToText(Tools.replaceATag(data.description))
    const blob = new Blob([desc], {
      type: 'text/plain',
    })

    // 如果简介里含有外链，则在文件名最后添加 links 标记
    const hasLink = this.hasLinkRegexp.test(desc)
    const namePart1 = this.createFileName(data)
    const fileName = `${namePart1}-${lang.transl('_简介')}${
      hasLink ? '-links' : ''
    }.txt`

    await SendDownload.noReply(
      blob,
      fileName,
      Tools.chooseDownloadMethod(!settings.rememberTheLastSaveLocation),
      undefined,
      check,
      handoff
    )
    return true
  }

  /**抓取完毕后，把所有简介汇总到一个文件里 */
  private async summary() {
    if (!settings.saveWorkDescription || !settings.summarizeDescription) {
      return
    }

    if (this.allWorkTypeUnchecked()) {
      return
    }

    if (store.resultMeta.length === 0) {
      return
    }

    // 生成文件内容
    const noLinkContent: string[] = []
    const hasLinkContent: string[] = []

    // 从 resultMeta 生成每个作品的简介数据（而不是从而 result 生成）
    // 因为 resultMeta 里每个作品只有一条数据，而 result 里可能有多条。使用 resultMeta 不需要去重
    for (const result of store.resultMeta) {
      if (result.description === '') {
        continue
      }

      if (this.checkNeedSave(result.type) === false) {
        continue
      }

      // 每条结果生成两条文本：
      // 1. 文件名
      // 2. 简介
      const namePart1 = this.createFileName(result)
      const desc = Utils.htmlToText(Tools.replaceATag(result.description))

      const hasLink = this.hasLinkRegexp.test(desc)
      if (hasLink) {
        hasLinkContent.push('links-' + namePart1)
        hasLinkContent.push('\n\n')
        hasLinkContent.push(desc)
        hasLinkContent.push('\n\n')
        hasLinkContent.push('----------')
        hasLinkContent.push('\n\n')
      } else {
        noLinkContent.push(namePart1)
        noLinkContent.push('\n\n')
        noLinkContent.push(desc)
        noLinkContent.push('\n\n')
        noLinkContent.push('----------')
        noLinkContent.push('\n\n')
      }
    }

    if (hasLinkContent.length === 0 && noLinkContent.length === 0) {
      return
    }

    // 判断带外链和不带外链的简介谁在文章末尾，然后移除最后多余的换行和分隔符
    const removeLastString =
      hasLinkContent.length > 0 ? hasLinkContent : noLinkContent
    removeLastString.splice(removeLastString.length - 2, 2)

    // 放在上下两部分中间的字符，起到分割作用
    const center: string[] = []
    if (hasLinkContent.length > 0) {
      center.push('links section')
      center.push('\n\n')
      center.push('----------')
      center.push('\n\n')
    }

    // 生成文件
    // 不带外链的简介放在文件前面，带有外链的简介放在后面
    // 因为这个功能是有人赞助让我添加的，所以要按照他要求的格式做
    const blob = new Blob(noLinkContent.concat(center, hasLinkContent), {
      type: 'text/plain',
    })

    // 设置 TXT 的文件名
    let txtName = ''
    const name = lang.transl('_简介汇总')
    const title = Utils.replaceUnsafeStr(Tools.getPageTitle())
    const time = Tools.formatDateTimeInFilename(store.crawlCompleteTime)
    // 在文件名里添加时间戳可以避免同名文件覆盖

    // 检查这些作品是否属于同一个画师
    const firstUser = store.resultMeta[0].userId
    const notAllSame = store.resultMeta.some(
      (result) => result.userId !== firstUser
    )
    // 如果不是同一个画师，则将汇总文件直接保存到下载目录里
    if (notAllSame) {
      txtName = `${name}-${title}-${time}.txt`
    } else {
      // 如果是同一个画师
      // 在文件名里添加画师名字
      const result = store.resultMeta[0]
      const type = result.type === 3 ? 'novel' : 'artwork'
      txtName = `${name}-user ${result.user}-${title}-${time}.txt`
      const array = nameRuleManager.getRule(type).split('/')
      array.pop() // 去掉最后的文件名部分，只保留文件夹部分
      let folder = ''
      // 倒序遍历 array
      // 如果命名规则里含有使用 {user} 建立的文件夹，则把文件保存到这个文件夹里
      for (let i = array.length - 1; i >= 0; i--) {
        const part = array[i]
        // 如果某个部分含有 {user} 则停止，并提取截止到这里的路径
        // 例如对于命名规则 pixiv/{user}-{user_id}/{id}-{title}
        // 会保存 pixiv/{user}-{user_id}/ 这个路径
        if (part.includes('{user')) {
          folder = array.slice(0, i + 1).join('/')
          folder += '/' // 补上最后的 /
          break
        }
      }
      if (folder) {
        // 把命名规则中含 {user} 的文件夹片段渲染成实际的文件夹路径
        // 这里使用与 fileName.createFileName 相同的渲染流程，因此渲染结果
        // 与下载的图片文件实际所在的文件夹一致。例如命名规则
        // pixiv/{user}-{user_id}/{id}-{title} 会渲染为 pixiv/画师名-画师id
        const path = fileName.createFolderPath(result, folder)
        if (path) {
          // 在 txt 文件之前添加文件夹路径
          txtName = `${path}/${txtName}`
        }
      }
    }

    await SendDownload.noReply(
      blob,
      txtName,
      Tools.chooseDownloadMethod(!settings.rememberTheLastSaveLocation)
    )
    const msg = `✅${lang.transl('_保存作品的简介2')}: ${lang.transl(
      '_汇总到一个文件'
    )}`
    log.success(msg)
    toast.success(msg)
  }

  /**返回该作品的文件名（不含后缀名），并且把 id 字符串替换为数字 id */
  private createFileName(data: Result) {
    // 生成文件名
    // 元数据文件需要和它对应的图片/小说文件的路径相同，文件名相似，这样它们才能在资源管理器里排在一起，便于查看

    // 生成这个数据的路径和文件名
    const _fileName = fileName.createFileName(data)
    // 取出后缀名之前的部分
    const index = _fileName.lastIndexOf('.')
    let part1 = _fileName.substring(0, index)

    // 把 id 字符串换成数字 id，这是为了去除 id 后面可能存在的序号，如 p0
    if (!settings.zeroPadding) {
      // 但如果用户启用了在序号前面填充 0，则不替换 id，因为文件名里的 id 后面可能带多个 0，如 p000，用 idNum 去替换的话替换不了后面两个 0
      part1 = part1.replace(data.id, data.idNum.toString())
    }

    return part1
  }
}

/** 由原生完成屏障调用；其余抓取事件仍使用同一实例。 */
export const saveWorkDescription = new SaveWorkDescription()
