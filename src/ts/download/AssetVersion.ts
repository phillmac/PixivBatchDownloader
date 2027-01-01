import { Result } from '../store/StoreType'
import { settings } from '../setting/Settings'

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
