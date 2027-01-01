import { Result } from '../store/StoreType'
import { settings } from '../setting/Settings'
import { custodyDigest } from './CustodyProtocol'

/** 有序断点和完成屏障使用同一组版本字段；不导出到聚合诊断。 */
export function assetVersionFields(result: Result) {
  return [
    result.id,
    result.type,
    result.original,
    result[settings.imageSize],
    result.ext,
    result.uploadDate,
  ]
}

/** 槽位只保存有界摘要，不把原始 URL 增加到任务诊断中。 */
export function assetVersionKey(result: Result) {
  return custodyDigest({ asset: JSON.stringify(assetVersionFields(result)) })
}
