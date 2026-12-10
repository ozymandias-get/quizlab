/**
 * Renderer tarafındaki dar CDP aktarım istemcisi.
 *
 * Pipeline'lar bu yardımcı üzerinden main process'teki kanıtlı aktarım
 * sözleşmesini çağırır. Köprü yoksa, view kimliği yoksa veya çağrı hata
 * verirse `null` döner; bu, CDP denendiği anlamına gelmez ve çağıran eski
 * DOM/pano yoluna hiçbir şey uygulanmamış olarak düşebilir. Bir sonuç
 * nesnesi döndüğünde onun `status` alanı fallback kararının tek kaynağıdır.
 */
import type { AiContentController } from '@shared-core/types/aiContent'
import type { AiViewCdpTransferResult } from '@shared-core/types/aiView'

import { getElectronApi } from '@shared/lib/electronApi'
import { reportSuppressedError } from '@shared/lib/logger'

export type CdpTransferOutcome = AiViewCdpTransferResult

function cdpTextApi() {
  return getElectronApi()?.aiView?.applyTextViaCdp
}

function cdpImageApi() {
  return getElectronApi()?.aiView?.applyImageViaCdp
}

export function canUseCdpText(content: AiContentController): boolean {
  return (
    typeof content.viewId === 'string' &&
    content.viewId.length > 0 &&
    typeof cdpTextApi() === 'function'
  )
}

export function canUseCdpImage(content: AiContentController): boolean {
  return (
    typeof content.viewId === 'string' &&
    content.viewId.length > 0 &&
    typeof cdpImageApi() === 'function'
  )
}

/**
 * Odaklanmış composer'a CDP ile metin ekler. Köprü yoksa `null`; aksi halde
 * main process'in kanıtlı sonucu. IPC hataları yutulur ve `null` sayılır:
 * çağrı ulaşmadıysa hedefe dokunulmadığı varsayılabilir, ulaştıysa main
 * process sonucu zarf içinde döndürür.
 */
export async function applyTextViaCdp(
  content: AiContentController,
  text: string,
  append: boolean
): Promise<CdpTransferOutcome | null> {
  const applyText = cdpTextApi()
  const viewId = content.viewId
  if (!viewId || typeof applyText !== 'function') return null
  try {
    const result = await applyText({ viewId, text, append })
    return result && typeof result.status === 'string' ? result : null
  } catch (error) {
    reportSuppressedError('cdpTransfer.applyText', { cause: error })
    return null
  }
}

export async function applyImageViaCdp(
  content: AiContentController,
  imageDataUrl: string
): Promise<CdpTransferOutcome | null> {
  const applyImage = cdpImageApi()
  const viewId = content.viewId
  if (!viewId || typeof applyImage !== 'function') return null
  try {
    const result = await applyImage({ viewId, imageDataUrl })
    return result && typeof result.status === 'string' ? result : null
  } catch (error) {
    reportSuppressedError('cdpTransfer.applyImage', { cause: error })
    return null
  }
}

/** Geçici dosya kirasını bırakır; main process en az yaşam süresini kendisi korur. */
export async function releaseCdpUpload(uploadToken: string): Promise<void> {
  const release = getElectronApi()?.aiView?.releaseCdpUpload
  if (typeof release !== 'function') return
  try {
    await release({ uploadToken })
  } catch (error) {
    reportSuppressedError('cdpTransfer.releaseUpload', { cause: error })
  }
}
