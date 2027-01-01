import { store } from '../store/Store'
import { Result } from '../store/StoreType'
import { settings } from '../setting/Settings'
import { EVT } from '../EVT'
import { getAutomationQueueIdentity } from './AutomationCommandBindings'

/** 只索引当前原生队列的现有对象，不累计旧队列或复制所有作品载荷。 */
let sourceIndex:
  | {
      queue: string
      meta: Result[]
      results: Result[]
      metaLength: number
      resultLength: number
      sources: Map<string, Result>
    }
  | undefined

for (const event of [
  EVT.list.crawlStart,
  EVT.list.resultChange,
  EVT.list.resume,
  EVT.list.downloadComplete,
]) {
  window.addEventListener(event, () => {
    sourceIndex = undefined
  })
}

/** 默认关闭副产物时不扫描、索引或复制队列；与两种生产者的开关一致。 */
function needsSidecar(data: Result) {
  const metaTypes = [
    settings.saveMetaType0,
    settings.saveMetaType1,
    settings.saveMetaType2,
    settings.saveMetaType3,
  ]
  const descriptionTypes = [
    settings.saveDescriptionType0,
    settings.saveDescriptionType1,
    settings.saveDescriptionType2,
    settings.saveDescriptionType3,
  ]
  return (
    (metaTypes[data.type] &&
      (settings.saveMetaFormatTXT || settings.saveMetaFormatJSON)) ||
    (settings.saveWorkDescription &&
      settings.saveEachDescription &&
      descriptionTypes[data.type] &&
      data.description !== '')
  )
}

/** 同一作品版本的页面共享副产物；不合并不同日期、类型或原图路径。 */
export function workSidecarKey(data: Result) {
  const original =
    data.type === 0 || data.type === 1
      ? data.original.replace(
          `${data.idNum}_p${data.index}.`,
          `${data.idNum}_p0.`
        )
      : data.original
  return JSON.stringify([data.idNum, data.type, data.uploadDate, original])
}

/** 在第一个异步提交前固定作品级数据，保留原有元数据来源和恢复队列的稳定顺序。 */
export function captureWorkSidecar(result: Result): Result | undefined {
  if (!needsSidecar(result)) return
  const key = workSidecarKey(result)
  const queue = getAutomationQueueIdentity()
  if (
    !sourceIndex ||
    sourceIndex.queue !== queue ||
    sourceIndex.meta !== store.resultMeta ||
    sourceIndex.results !== store.result ||
    sourceIndex.metaLength !== store.resultMeta.length ||
    sourceIndex.resultLength !== store.result.length
  ) {
    const sources = new Map<string, Result>()
    for (const list of [store.resultMeta, store.result]) {
      for (const item of list) {
        const itemKey = workSidecarKey(item)
        if (!sources.has(itemKey)) sources.set(itemKey, item)
      }
    }
    sourceIndex = {
      queue,
      meta: store.resultMeta,
      results: store.result,
      metaLength: store.resultMeta.length,
      resultLength: store.result.length,
      sources,
    }
  }
  const source = sourceIndex.sources.get(key) ?? result
  if (workSidecarKey(source) !== key)
    throw new Error('Work sidecar source changed')
  return structuredClone(source)
}
