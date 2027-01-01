import { Result } from '../store/StoreType'
import { AssetAttempt } from './AssetAttemptEvidence'
import { NativeOutcomeAttempt } from './NativeOutcomes'
import { OutcomeReason } from './QueueOutcomeProtocol'

export interface TaskList {
  [id: string]: {
    index: number
    progressBarIndex: number
    diagnosticId?: string
    /** 在请求之前绑定原生队列、运行和资产版本，不在收到保存结果时重新认领。 */
    queueIdentity: string
    versionDigest: string
    run: string
    /** 原生完成屏障只处理一次结果；失败后保留任务，不能因重复消息再次保存。 */
    completion?: 'pending' | 'failed'
    /** 显式 custody 队列在 GET 前保留本次尝试，并在位图前提交结果。 */
    outcome?: NativeOutcomeAttempt
    /** 重复的同类终止通知共享结果，不再次推进或提交。 */
    outcomeReason?: OutcomeReason
  }
}

export interface downloadArgument {
  id: string
  result: Result
  /** 异步返回时确认原任务仍占有此槽。 */
  isCurrent?: () => boolean
  index: number
  progressBarIndex: number
  taskBatch: number
  /** 普通手动流程保持原状；受监督的 custody 队列需要持久结果屏障。 */
  outcome?: NativeOutcomeAttempt
  /** 仅由受保护的原图保存调用；传统 worker 消息不能冒充主机封存。 */
  custodySaved?: (data: DonwloadSuccessData) => Promise<void>
}

// 前台向后台发送的任务信息
// 根据浏览器和是否处于隐私窗口内，后台保存文件时，所使用的数据不同：
// 在 Firefox 浏览器里，后台接收 blob，生成 URL 然后下载
// 在 Chrome 浏览器的主窗口里，使用前台生成的 Blob URL 下载
// 在 Chrome 浏览器的隐私窗口里，使用前台生成的 dataURL 下载
export interface SendToBackEndData {
  msg: string
  fileName: string
  /**作品 id*/
  id: string
  taskBatch: number
  diagnosticId?: string
  /** 有界、无内容字段的尝试快照，仅用于诊断。 */
  attemptEvidence?: AssetAttempt
  blob?: Blob
  /**blobURL 必定有值 */
  blobURL: string
  dataURL?: string
  /** 当存在同名文件时，后台脚本默认会覆写。如果有必要的话，可以指定其他处理方式 */
  conflictAction?: 'uniquify' | 'overwrite' | 'prompt'
}

// 浏览器下载时每个任务的信息
export interface DonwloadSuccessData {
  /** 前台生成的 blob URL */
  blobURLFront: string
  /** 后台也可能会生成 blob URL（主要是在 Firefox 浏览器里） */
  blobURLBack: string
  /** 作品 id */
  id: string
  tabId: number
  uuid: boolean
  diagnosticId?: string
  browserDownloadId?: number
  /** 当该标记为 true 时，后台不会向前台返回这个文件的下载结果（即不会向前台发送消息）  */
  noReply?: boolean
  /** 浏览器实际保存这个文件时使用的文件名，这可能和前台传递的文件名不同 */
  browserSetFilename?: string
}

export interface DonwloadSkipData {
  id: string
  /** 用于在控制器确认跳过推进后结束对应的诊断任务。 */
  diagnosticId?: string
  type?: Result['type']
  reason:
    | 'duplicate'
    | 'size'
    | 'color'
    | 'widthHeight'
    | '404'
    | 'cached404'
    | '500'
    | 'excludedType'
}

// 所有任务的信息
export interface DonwloadListData {
  [key: number]: DonwloadSuccessData | null
}

// 下载完成后返回的信息
export interface DownloadedMsg {
  msg: string
  data: DonwloadSuccessData
  err?: string
}
