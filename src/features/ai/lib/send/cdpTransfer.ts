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
 * Composer kimliği: Odak betiği, Sihirli Seçici ile çözdüğü öğeyi aynı betik
 * içinde gönderime özgü kimlikle etiketler ve sonucu doğrular. CDP işlemi
 * yalnızca etiketli öğeyi hedefler; öğe yenilenirse main process
 * `not_started` döner ve başka bir alana yazılmaz.
 */
import { CDP_COMPOSER_TAG_ATTRIBUTE } from '@shared-core/constants/composerSelectors'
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

let composerTokenCounter = 0

/**
 * Gönderim başına benzersiz composer kimliği üretir. Kimlik, odak betiğine
 * taşınır; betik çözdüğü öğeyi aynı betik içinde bu kimlikle etiketler ve
 * sonucu doğrular. Ayrı bir `activeElement` okumasıyla hedef tahmin edilmez.
 */
export function createComposerToken(): string {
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

/** Gönderim sonunda bu gönderime ait composer kimlik etiketlerini temizler. */
export async function clearComposerTag(
  content: AiContentController,
  composerToken: string,
  composerNodeId?: string | null
): Promise<void> {
  const script = `(() => {
    const attribute = ${JSON.stringify(CDP_COMPOSER_TAG_ATTRIBUTE)};
    document.querySelectorAll('[' + attribute + '="' + ${JSON.stringify(composerToken)} + '"]')
      .forEach((node) => node.removeAttribute(attribute));
    ${composerNodeId ? `document.querySelectorAll('[data-quizlab-cdp-node="' + ${JSON.stringify(composerNodeId)} + '"]').forEach((node) => node.removeAttribute('data-quizlab-cdp-node'));` : ''}
    return true;
  })()`
  try {
    await content.executeJavaScript(script)
  } catch (error) {
    reportSuppressedError('cdpTransfer.clearComposerTag', { cause: error })
  }
}

/**
 * Hedefin artık geçerli olmadığı terminal nedenler. Bunlarda DOM/clipboard
 * fallback'i yeni belgeye/hedefe yazabilir; fallback, prompt ve submit
 * engellenir. Sıradan uyumsuzluk nedenleri (`insert_not_applied`,
 * `file_input_not_found` vb.) bu kümede değildir.
 */
const TERMINAL_CDP_REASONS: ReadonlySet<string> = new Set([
  'url_changed',
  'document_changed',
  'view_not_found',
  'invalid_url',
  'untrusted_origin',
  'composer_token_not_found'
])

export function isTerminalCdpReason(reason: string | undefined): boolean {
  return reason !== undefined && TERMINAL_CDP_REASONS.has(reason)
}

/** Sonuç terminal hedef değişimi mi (fallback açılamaz)? */
export function isTerminalCdpResult(result: CdpTransferOutcome | null): boolean {
  return Boolean(
    result &&
    (result.status === 'not_started' || result.status === 'unsupported') &&
    isTerminalCdpReason(result.reason)
  )
}

/**
 * Submit öncesi süreklilik kanıtı: aynı composer düğümü hâlâ belgede ve
 * URL başlangıçtakiyle aynı. Düğüm kimliği eksikse kanıt yoktur ve kontrol
 * başarısız sayılır; CDP uygulanmış gönderimde kimliksiz devam edilmez.
 */
export async function isComposerContinuityIntact(
  content: AiContentController,
  composerNodeId: string | null,
  expectedUrl?: string
): Promise<boolean> {
  if (!composerNodeId) return false
  if (expectedUrl && content.getURL?.() && content.getURL() !== expectedUrl) return false
  try {
    return (
      (await content.executeJavaScript(
        `(() => { const __quizlabContinuityCheck = true; void __quizlabContinuityCheck; const el = document.querySelector('[data-quizlab-cdp-node="${composerNodeId}"]'); return Boolean(el && el.isConnected); })()`
      )) === true
    )
  } catch {
    return false
  }
}

/**
 * Kabul edilmiş eklerin composer kapsamında hâlâ durduğunu doğrular.
 *
 * Kanıt, composer'ın işlevsel sınırı içindeki **gerçek ek köklerinden** okunur;
 * kaldırma düğmesi, yükleme yer tutucusu veya composer'daki ilgisiz metin tek
 * başına kalıcılık sayılmaz. Site dosya adını yeniden yazabilir: ChatGPT büyük
 * PNG'leri WebP'ye çevirip uzantıyı (ve bazen kopya sonekini) değiştiriyor. Bu
 * yüzden eşleşme tam ad yerine **dosya kökü** üzerinden ve birebir yapılır;
 * kısmi kimlik eşleşmesi yanlış başarı üretmez. Kök, aktarıma özgü rastgele
 * kimliği taşır.
 *
 * Bu kontrol yüklemenin tamamlanmasını değil, ekin hâlâ orada olduğunu ölçer;
 * yükleme hazırlığı CDP aktarım sonucu ve submit-ready aşamasının işidir.
 */
const CDP_COMPOSER_SCOPE_SELECTORS =
  '[data-composer-body], [data-composer-input], [data-composer-layout], [data-composer-footer], [data-testid*="composer" i], [data-testid*="prompt" i], [class*="composer" i], form, [role="form"]'

const CDP_ATTACHMENT_SELECTOR =
  'img[src^="blob:"], img[src^="data:"], [data-testid*="attachment" i], [class*="attachment" i], [data-attachment]'

function attachmentFileStem(name: string): string {
  const base = name.trim().replaceAll('\\', '/').split('/').at(-1) ?? ''
  const match = /([^\s/\\]+?)\.([a-z0-9]{1,8})(?=[\s)\].,;:]|$)/i.exec(base)
  if (!match) return ''
  const stem = match[1].replace(/\(\d+\)$/, '').toLowerCase()
  return stem.length >= 6 && /[a-z]/i.test(stem) ? stem : ''
}

export async function hasAttachmentsPersisted(
  content: AiContentController,
  composerNodeId: string | null,
  fileNames: string[],
  blobOnlyCount = 0
): Promise<boolean> {
  if (!composerNodeId || (fileNames.length === 0 && blobOnlyCount <= 0)) return true
  const stems = [...new Set(fileNames.map(attachmentFileStem).filter(Boolean))]
  if (stems.length === 0 && blobOnlyCount <= 0) return false
  const script = `(() => {
    const __quizlabAttachmentCheck = true;
    void __quizlabAttachmentCheck;
    const names = ${JSON.stringify(stems)};
    const expectedBlobCount = ${JSON.stringify(Math.max(0, blobOnlyCount))};
    const node = document.querySelector('[data-quizlab-cdp-node="' + ${JSON.stringify(composerNodeId)} + '"]');
    if (!node) return false;
    const attachmentSelector = ${JSON.stringify(CDP_ATTACHMENT_SELECTOR)};
    const containers = ${JSON.stringify(CDP_COMPOSER_SCOPE_SELECTORS)};
    const isDocumentRoot = (candidate) =>
      !candidate || candidate === document.body || candidate === document.documentElement;
    // CDP görsel motoruyla aynı sınır: en yakın composer kapsayıcısı ile
    // formun dıştaki ucu. Belge köküne asla taşınmaz.
    const boundaryScopeFor = (rootEl) => {
      if (!rootEl) return null;
      try {
        const container = rootEl.closest(containers);
        const form = rootEl.closest('form');
        const c = container && !isDocumentRoot(container) ? container : null;
        const f = form && !isDocumentRoot(form) ? form : null;
        if (c && f) return c.contains(f) ? c : f;
        if (c || f) return c || f;
        return rootEl.parentElement && !isDocumentRoot(rootEl.parentElement)
          ? rootEl.parentElement
          : null;
      } catch (_) { return null; }
    };
    const scope = boundaryScopeFor(node);
    if (!scope) return false;
    const nodes = Array.from(scope.querySelectorAll(attachmentSelector));
    if (!nodes.length) return false;
    const nodeSet = new Set(nodes);
    // Yalnızca en dıştaki ek kökleri; iç önizleme/kaldırma düğümleri ayrı
    // kanıt üretmez.
    const roots = nodes.filter((candidate) => {
      let parent = candidate.parentElement;
      while (parent && parent !== scope) {
        if (nodeSet.has(parent)) return false;
        parent = parent.parentElement;
      }
      return true;
    });
    const isControl = (el) => {
      try {
        return el.matches('button, [role="button"], a[href], input, select, textarea');
      } catch (_) { return false; }
    };
    const fileStems = (value) => {
      const stems = [];
      const pattern = /([^\\s/\\\\]+?)\\.([a-z0-9]{1,8})(?=[\\s)\\].,;:]|$)/gi;
      const text = String(value || '');
      let match;
      while ((match = pattern.exec(text))) {
        const stem = match[1].replace(/\\(\\d+\\)$/, '');
        if (stem.length >= 6 && /[a-z]/i.test(stem)) stems.push(stem.toLowerCase());
      }
      return stems;
    };
    const labelOf = (el) => {
      let dataText = '';
      try { dataText = Object.values(el.dataset || {}).join(' '); } catch (_) {}
      return [
        el.getAttribute('alt') || '',
        el.getAttribute('title') || '',
        el.getAttribute('aria-label') || '',
        dataText,
        el.textContent || ''
      ].join(' ');
    };
    // Bir kontrol (örn. "ekini kaldır" düğmesi) yalnızca kendi etiketi tam
    // olarak dosya adından oluşuyorsa gerçek ek çipi sayılabilir; eylem
    // metni taşıyan ikon-only kontrol kanıt değildir. Görünür metni olan
    // kontrol gerçek etiket çipidir (dosya adı + boyut/tür olabilir).
    const isActionControl = (el, text, foundStems) => {
      if (!isControl(el)) return false;
      if (!foundStems.length) return true;
      if (String(el.textContent || '').trim().length > 0) return false;
      const remainder = String(text || '').replace(
        /([^\\s/\\\\]+?)\\.([a-z0-9]{1,8})(?=[\\s)\\].,;:]|$)/gi,
        ' '
      );
      return /[a-z]/i.test(remainder);
    };
    const collectRootStems = (root) => {
      const found = new Set();
      const ownText = labelOf(root);
      const ownStems = fileStems(ownText);
      if (ownStems.length && !isActionControl(root, ownText, ownStems)) {
        for (const stem of ownStems) found.add(stem);
      }
      let scanned = 0;
      for (const el of root.querySelectorAll('*')) {
        if (++scanned > 500) break;
        if (isControl(el)) continue;
        for (const stem of fileStems(labelOf(el))) found.add(stem);
      }
      return found;
    };
    const hasBlobImage = (root) => {
      try {
        return (
          root.matches('img[src^="blob:"], img[src^="data:"]') ||
          Boolean(root.querySelector('img[src^="blob:"], img[src^="data:"]'))
        );
      } catch (_) {
        return false;
      }
    };
    const available = new Set();
    let blobPreviewCount = 0;
    for (const root of roots) {
      const rootStems = collectRootStems(root);
      for (const stem of rootStems) available.add(stem);
      if (rootStems.size === 0 && hasBlobImage(root)) blobPreviewCount += 1;
    }
    const allNamedPresent = names.every((name) => available.has(name));
    return allNamedPresent && blobPreviewCount >= expectedBlobCount;
  })()`
  try {
    return (await content.executeJavaScript(script)) === true
  } catch {
    return false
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
  composerToken?: string,
  expectedUrl?: string
): Promise<CdpTransferOutcome | null> {
  const applyText = cdpTextApi()
  const viewId = content.viewId
  if (!viewId || typeof applyText !== 'function') return null
  try {
    const result = await applyText({
      viewId,
      text,
      append,
      ...(composerToken ? { composerToken } : {}),
      ...(expectedUrl ? { expectedUrl } : {})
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
  composerToken?: string,
  expectedUrl?: string
): Promise<CdpTransferOutcome | null> {
  const applyImage = cdpImageApi()
  const viewId = content.viewId
  if (!viewId || typeof applyImage !== 'function') return null
  try {
    const result = await applyImage({
      viewId,
      imageDataUrl,
      ...(composerToken ? { composerToken } : {}),
      ...(expectedUrl ? { expectedUrl } : {})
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
