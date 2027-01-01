import { store } from '../store/Store'
import { Result } from '../store/StoreType'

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
export function captureWorkSidecar(result: Result): Result {
  const key = workSidecarKey(result)
  const sameVersion = (item: Result) => workSidecarKey(item) === key
  const source =
    store.resultMeta.find(sameVersion) ??
    store.result.find(sameVersion) ??
    result
  return structuredClone(source)
}
