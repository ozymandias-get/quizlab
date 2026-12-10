/**
 * Renderer tarafındaki dar CDP aktarım istemcisi.
 *
 * Sonuç disiplini (fallback güvenliği):
 * - Çağrı **hiç başlamadıysa** (köprü yok, view kimliği yok) `null` döner;
 *   hedefe dokunulmadığı kesindir, çağıran eski yola düşebilir.
 * - Çağrı başladıktan sonra yanıt kaybı, exception ya da geçersiz sonuç
 *   `uncertain` sayılır: içerik uygulanmış olabilir, otomatik fallback ve
 *   submit yasaktır. IPC hatasını `null`'a çevirmek mükerrer içerik üretirdi.
 *
 * Composer kimliği: Odak betiği Sihirli Seçici ile çözülmüş öğeyi odakladıktan
 * sonra bu istemci öğeye rastgele bir kimlik etiketi bırakır. CDP işlemi
 * yalnızca etiketli öğeyi hedefler; odak çalınırsa ya da öğe yenilenirse
 * main process `not_started` döner ve başka bir alana yazılmaz.
 */
import type { AiContentController } from '@shared-core/types/aiContent'
import type { AiViewCdpTransferResult } from '@shared-core/types/aiView'

import { getElectronApi } from '@shared/lib/electronApi'
import { reportSuppressedError } from '@shared/lib/logger'

export type CdpTransferOutcome = AiViewCdpTransferResult

const KNOWN_STATUSES: ReadonlySet<string> = new Set([
  'applied',
  'not_started',
  'partial',
  'uncertain',
  'unsupported'
])

const COMPOSER_TAG_ATTRIBUTE = 'data-quizlab-cdp-composer'

let composerTokenCounter = 0

function nextComposerToken(): string {
  composerTokenCounter = (composerTokenCounter + 1) % 1_000_000
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${composerTokenCounter.toString(36)}`
  return `qz${randomPart.replaceAll('-', '')}`.slice(0, 64)
}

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
 * Odak betiğinin **az önce** çözdüğü composer öğesini etiketler.
 *
 * Kimlik her çağrıda yenilenir ve gönderime bağlanır: önce sayfadaki tüm eski
 * etiketler temizlenir, sonra yalnızca o an odaklı (betikle çözülmüş) öğe
 * düzenlenebilir bir alan ise yeni etiketle işaretlenir. Eski etiketlenmiş
 * bir öğe asla yeniden kullanılmaz; SPA değişimi ya da DOM yenilenmesi varsa
 * odaklı öğe zaten yeni çözülmüş öğedir. Etiketleme başarısızsa `null`: CDP
 * yolu hiç denenmez ve eski yol güvenli kalır.
 */
export async function tagFocusedComposer(content: AiContentController): Promise<string | null> {
  const token = nextComposerToken()
  const script = `(() => {
    const attribute = ${JSON.stringify(COMPOSER_TAG_ATTRIBUTE)};
    document.querySelectorAll('[' + attribute + ']').forEach((node) => {
      node.removeAttribute(attribute);
    });
    const el = document.activeElement;
    if (!el || el === document.body || !el.isConnected) return null;
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return null;
    el.setAttribute(attribute, ${JSON.stringify(token)});
    return ${JSON.stringify(token)};
  })()`
  try {
    const result = await content.executeJavaScript(script)
    return typeof result === 'string' && result.length > 0 ? result : null
  } catch (error) {
    reportSuppressedError('cdpTransfer.tagComposer', { cause: error })
    return null
  }
}

/** Gönderim sonunda bu gönderime ait composer kimlik etiketini temizler. */
export async function clearComposerTag(
  content: AiContentController,
  composerToken: string
): Promise<void> {
  const script = `(() => {
    const attribute = ${JSON.stringify(COMPOSER_TAG_ATTRIBUTE)};
    document.querySelectorAll('[' + attribute + '="' + ${JSON.stringify(composerToken)} + '"]')
      .forEach((node) => node.removeAttribute(attribute));
    return true;
  })()`
  try {
    await content.executeJavaScript(script)
  } catch (error) {
    reportSuppressedError('cdpTransfer.clearComposerTag', { cause: error })
  }
}

function uncertainOutcome(reason: string): CdpTransferOutcome {
  return { status: 'uncertain', reason }
}

function toOutcome(result: unknown): CdpTransferOutcome {
  if (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as { status?: unknown }).status === 'string' &&
    KNOWN_STATUSES.has((result as { status: string }).status)
  ) {
    return result as CdpTransferOutcome
  }
  return uncertainOutcome('ipc_result_invalid')
}

/**
 * Odaklanmış composer'a CDP ile metin ekler. Köprü/yoksa `null` (hiç
 * başlanmadı); çağrı başladıysa her zaman kanıtlı bir sonuç veya
 * `uncertain` döner.
 */
export async function applyTextViaCdp(
  content: AiContentController,
  text: string,
  append: boolean,
  composerToken?: string
): Promise<CdpTransferOutcome | null> {
  const applyText = cdpTextApi()
  const viewId = content.viewId
  if (!viewId || typeof applyText !== 'function') return null
  try {
    const result = await applyText({
      viewId,
      text,
      append,
      ...(composerToken ? { composerToken } : {})
    })
    return toOutcome(result)
  } catch (error) {
    reportSuppressedError('cdpTransfer.applyText', { cause: error })
    return uncertainOutcome('ipc_outcome_unknown')
  }
}

export async function applyImageViaCdp(
  content: AiContentController,
  imageDataUrl: string,
  composerToken?: string
): Promise<CdpTransferOutcome | null> {
  const applyImage = cdpImageApi()
  const viewId = content.viewId
  if (!viewId || typeof applyImage !== 'function') return null
  try {
    const result = await applyImage({
      viewId,
      imageDataUrl,
      ...(composerToken ? { composerToken } : {})
    })
    return toOutcome(result)
  } catch (error) {
    reportSuppressedError('cdpTransfer.applyImage', { cause: error })
    return uncertainOutcome('ipc_outcome_unknown')
  }
}

/**
 * Geçici dosya kirasını bırakır; dosyanın yaşam döngüsü main process'tedir.
 * `consumed` yalnızca site dosyayı tüketip yükleme hazır olduğu kanıtlandıysa
 * gönderilir; diğer durumlarda kira muhafazakâr yaşam döngüsünü sürdürür.
 */
export async function releaseCdpUpload(
  uploadToken: string,
  disposition?: 'consumed'
): Promise<void> {
  const release = getElectronApi()?.aiView?.releaseCdpUpload
  if (typeof release !== 'function') return
  try {
    await release({ uploadToken, ...(disposition === 'consumed' ? { disposition } : {}) })
  } catch (error) {
    reportSuppressedError('cdpTransfer.releaseUpload', { cause: error })
  }
}
