import { Result } from '../store/StoreType'
import { DonwloadSuccessData } from './DownloadType'
import { downloadRecord } from './DownloadRecord'
import { saveWorkMeta } from './SaveWorkMeta'
import { saveWorkDescription } from './SaveWorkDescription'
import { captureWorkSidecar } from './WorkSidecarSource'
import type { AuxiliaryHandoff } from './CustodyProducer'

/** 复用原生副产物和历史模块；所有必要的异步步骤结束后才允许推进原生位置。 */
export async function completeDownload(
  result: Result,
  data: DonwloadSuccessData,
  current: () => boolean,
  run: string,
  handoff?: AuxiliaryHandoff
) {
  const check = () => {
    if (!current() || result.id !== data.id || data.uuid)
      throw new Error('Download completion ownership changed')
  }
  check()
  const sidecar = captureWorkSidecar(result)
  if (sidecar) {
    await saveWorkMeta.saveFor(sidecar, check, run, handoff)
    check()
    await saveWorkDescription.saveFor(sidecar, check, run, handoff)
    check()
  }
  await downloadRecord.commitResult(result, data.diagnosticId)
  check()
}
