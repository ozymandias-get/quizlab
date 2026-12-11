import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'

import type {
  AiViewCdpImageRequest,
  AiViewCdpTransferResult
} from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import {
  acquireCdpDebugger,
  captureDocumentGuard,
  type CdpDebuggerSession,
  cdpSleep,
  enqueueCdpForView,
  isDocumentGuardCurrent,
  isSessionUnverified
} from './aiViewCdpSession.js'
import { CDP_COMPOSER_TAG_ATTRIBUTE } from './aiViewCdpText.js'
import {
  cdpUploadDirectory,
  type RegisteredUpload,
  registerUploadLease
} from './aiViewCdpUploads.js'

/**
 * CDP görsel aktarımı (`DOM.setFileInputFiles`).
 *
 * Hedef kimliği: dosya girişi yalnızca doğrulanmış composer'ın sınır
 * kapsamında aranır (`composerToken` etiketi; sınır, composer'ın en yakın
 * composer kapsayıcısının ve formunun dıştaki ucudur). Geniş üst
 * kapsayıcılara taşılmaz; aday, aktarılacak dosyanın MIME/uzantısıyla
 * `accept` uyumu sağlayanlar arasından yapısal ilişki puanıyla seçilir.
 * Eşitlikte işlem `not_started` döner — rastgele seçim yapılmaz ve eski
 * pano yolu güvenle denenebilir.
 *
 * Kabul kanıtı: `change` olayı tek başına yeterli değildir. Bu girişin
 * dosyayı (benzersiz aktarım adı) ya da okunabilir eşleşmeyen dosya
 * olmaksızın değişimi görmesi, başlangıç ek parmak izlerinde olmayan yeni
 * bir ek (dosya-adı bağlantılı ya da yeni blob önizleme) ve ek sayısının
 * artışı birlikte istenir. Önceki eklerin korunması katmanlı kimlikle
 * doğrulanır: kararlı kanıt (data: kaynağı/etiket/metin) ve yalnızca
 * etiketsiz eklerde kullanılan zayıf yapısal kanıt (tür + bilinen
 * boyut). Düğüm kimliğinin re-render ile değişmesi, blob URL'sinin
 * yenilenmesi, boyutun yüklemeyle dolması veya sunucunun dosya adını
 * yeniden yazması (PNG -> WebP, kopya soneki) kayıp sayılmaz; kimlik
 * gerçekten kaybolduysa toplam sayı aynı kalsa da sonuç `uncertain`dır.
 * Yükleme yer tutucusundaki kaldırma düğmesi ek kanıtı sayılmaz.
 * Kanıt yoksa submit ve fallback yapılmaz.
 */

const MAX_IMAGE_BYTES = 32 * 1024 * 1024

const IMAGE_DATA_URL_PATTERN =
  /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon));base64,([A-Za-z0-9+/=\s]+)$/

const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico'
}

const COMPOSER_CONTAINER_SELECTORS =
  '[data-composer-body], [data-composer-input], [data-composer-layout], [data-composer-footer], [data-testid*="composer" i], [data-testid*="prompt" i], [class*="composer" i], form, [role="form"]'

/**
 * Ek göstergesi sayacı: yalnızca blob/data kaynaklı görseller ve attachment
 * işaretli öğeler sayılır. Genel `img` sayısı (avatar, ikon, logo) kanıt değildir.
 */
const ATTACHMENT_SELECTOR =
  'img[src^="blob:"], img[src^="data:"], [data-testid*="attachment" i], [class*="attachment" i], [data-attachment]'

/**
 * Ek kimliği (sayfa betiği): DOM düğümü kimliği ve sırası yerine içerik
 * kanıtı. İki katman ayrılır:
 *
 * - Kararlı kanıt (`keys`): data: URL özeti (yeniden oluşturmada değişmez),
 *   alt/aria-label/dataset ve görünen metin (dosya adı çipi). Bunlar aynı
 *   ekte yeniden oluşturmada korunur; gerçekten kaybolursa eşleşmez.
 * - Geçici kanıt: blob URL'si, `naturalWidth/Height` ve sınıf adı. Blob
 *   URL'si yenilenebilir, boyutlar görsel yüklenirken 0'dan gerçek değere
 *   döner, sınıf yükleme durumunu yansıtır. Bunlar yalnızca *zayıf*
 *   eşleşmede kullanılır: etiketi olmayan eski bir ek, bu yüzden kayıp
 *   sayılmaz. Boyutlardan biri bilinmiyorsa eşleşme engellenmez.
 *
 * `title` kasten dışlanır: hover/geçici metadata; ayrıca DOM düğümü
 * değişse bile aynı görselin yeniden oluşturulması kanıtı bozulmamalıdır.
 * Kimlikler sayfa içinde kalır, main tarafa içerik taşınmaz.
 */
const ATTACHMENT_IDENTITY_FN = `
    const quizlabDigestText = (value) => {
      const text = String(value || '');
      if (text.length <= 300) return text;
      let hash = 5381;
      const step = Math.max(1, Math.floor(text.length / 512));
      for (let i = 0; i < text.length; i += step) {
        hash = (((hash << 5) + hash) ^ text.charCodeAt(i)) >>> 0;
      }
      return text.length + ':' + hash.toString(36) + ':' + text.slice(0, 64) + ':' + text.slice(-64);
    };
    const quizlabLabelText = (value) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, 300);
    // Dosya adı kökleri: sunucu büyük görselleri yeniden kodlarken uzantıyı
    // (PNG -> WebP) ve kopya sonekini değiştirebilir. Kök korunuyorsa aynı
    // ek yeniden adlandırılmış sayılır; rastgele aktarım kimliği kökte kalır.
    // Bir etiket birden fazla dosya adı taşıyabilir; hepsi çıkarılır ki
    // aktarım kimliği ikinci/sonraki adda olsa da eşleşsin.
    const quizlabFileStems = (value) => {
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
    const quizlabAttachmentIdentity = (node) => {
      try {
        const img = node.tagName === 'IMG'
          ? node
          : (node.querySelector ? node.querySelector('img') : null);
        let src = '';
        if (img) { try { src = img.getAttribute('src') || img.src || ''; } catch (_) { src = ''; } }
        const isBlob = /^blob:/i.test(src);
        // data: URL önizlemesi yeniden oluşturmada aynı kalır: kararlı.
        const sourceKey = src && !isBlob ? 's:' + quizlabDigestText(src) : '';
        let dataText = '';
        try { dataText = Object.values(node.dataset || {}).join(' '); } catch (_) { dataText = ''; }
        const labelText = quizlabLabelText([
          node.getAttribute('alt') || '',
          node.getAttribute('aria-label') || '',
          dataText
        ].join(' '));
        const nodeText = quizlabLabelText(node.textContent || '');
        const fileStems = [
          ...new Set([...quizlabFileStems(labelText), ...quizlabFileStems(nodeText)])
        ];
        const keys = [];
        if (sourceKey && labelText) keys.push('sl:' + sourceKey + '|' + labelText);
        if (labelText) keys.push('l:' + labelText);
        if (sourceKey) keys.push(sourceKey);
        if (nodeText) keys.push('t:' + nodeText);
        // Uzantı/kopya soneki değişimine dayanıklı dosya kökleri. Yalnızca
        // yeterince uzun ve harf içeren kökler anahtar olur; "1.png" gibi
        // genel adlar yanlış eşleşme üretmez.
        for (const fileStem of fileStems) keys.push('f:' + fileStem);
        const nw = img ? (img.naturalWidth || 0) : 0;
        const nh = img ? (img.naturalHeight || 0) : 0;
        const dims = nw > 0 && nh > 0 ? nw + 'x' + nh : '';
        // Zayıf kimlik yalnızca yapısal: sınıf adı yükleme durumuyla değişir.
        const weak = (node.tagName || '') + '|' + (img ? 'img' : 'node') + '|' + dims;
        const blobKey = isBlob ? quizlabDigestText(src) : '';
        return { keys, weak, full: keys.join('~') + '||' + weak + '||' + blobKey };
      } catch (_) {
        return { keys: [], weak: '', full: '' };
      }
    };
    const quizlabWeakCompatible = (a, b) => {
      if (!a || !b) return false;
      const pa = a.split('|');
      const pb = b.split('|');
      if (pa[0] !== pb[0]) return false;
      // Bir ek yüklenirken medya düğümü henüz yoktur; aynı kapsayıcı sonradan
      // <img> içerebilir. Bu geçiş kayıp değildir: kimliksiz (etiketsiz) eski
      // eklerde yapısal eşleşme medya varlığı farkını tolere eder.
      const hasMedia = (kind) => kind === 'img';
      if (pa[1] !== pb[1] && !(hasMedia(pa[1]) || hasMedia(pb[1]))) return false;
      // Boyut bir tarafta henüz bilinmiyorsa (görsel yükleniyor) eşleşmeyi
      // engelleme; iki taraf da biliniyorsa farklı boyut gerçek değişimdir.
      if (pa[2] && pb[2] && pa[2] !== pb[2]) return false;
      return true;
    };`

/**
 * `accept` uyumu gerçek aktarılacak dosya üzerinden değerlendirilir:
 * genel `image/*` ya da uzantı listesi değil, bu dosyanın MIME türü ve
 * uzantısı eşleşmelidir (`image/jpeg` için `.jpeg`/`.jpg` denktir).
 */
const ACCEPT_MATCHES_FILE_FN = `
    const acceptMatchesFile = (input) => {
      const accept = (input.getAttribute('accept') || '').toLowerCase();
      if (!accept) return true;
      const tokens = accept.split(',').map((t) => t.trim()).filter(Boolean);
      return tokens.some((t) => {
        if (t === '*/*' || t === 'image/*' || t === expectedMime) return true;
        if (t === 'image/jpg' && expectedMime === 'image/jpeg') return true;
        if (t.startsWith('image/')) return false;
        if (t.startsWith('.')) {
          const ext = t.slice(1);
          return ext === expectedExt
            || (expectedExt === 'jpg' && ext === 'jpeg')
            || (expectedExt === 'jpeg' && ext === 'jpg');
        }
        return false;
      });
    };`

interface DecodedImage {
  mimeType: string
  bytes: Buffer
}

function matchesImageSignature(mimeType: string, bytes: Buffer): boolean {
  if (bytes.length < 12) return false
  switch (mimeType) {
    case 'image/png':
      return bytes
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/gif':
      return bytes.subarray(0, 6).toString('ascii').startsWith('GIF8')
    case 'image/webp':
      return (
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP'
      )
    case 'image/bmp':
      return bytes.subarray(0, 2).toString('ascii') === 'BM'
    case 'image/avif':
      return bytes.subarray(4, 8).toString('ascii') === 'ftyp'
    case 'image/x-icon':
    case 'image/vnd.microsoft.icon':
      return bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1
    default:
      return false
  }
}

/** Veri URL'sini mime, boyut ve sihirli baytlarla doğrular. Hata = hiçbir şey uygulanmadı. */
export function decodeImageDataUrl(imageDataUrl: string): DecodedImage | null {
  const match = IMAGE_DATA_URL_PATTERN.exec(imageDataUrl)
  if (!match) return null
  const mimeType = match[1].toLowerCase()
  const base64 = match[2].replaceAll(/\s+/g, '')
  if (base64.length % 4 === 1) return null
  let bytes: Buffer
  try {
    bytes = Buffer.from(base64, 'base64')
  } catch {
    return null
  }
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null
  if (!matchesImageSignature(mimeType, bytes)) return null
  return { mimeType, bytes }
}

interface FileInputProbe {
  found?: boolean
  ambiguous?: boolean
  composerTokenMissing?: boolean
  baselineAttachments?: number
  /** Probe anındaki değer; kanıt yalnızca sonradan ortaya çıkmasıdır. */
  fileNamePresent?: boolean
  candidateCount?: number
}

function probeFileInputExpression(
  probeToken: string,
  composerToken: string | undefined,
  fileName: string,
  mimeType: string,
  fileExtension: string
): string {
  return `(() => {
    const PROBE_KEY = '__quizlabCdpProbe_${probeToken}';
    const TAG_ATTR = 'data-quizlab-cdp-file';
    const containers = ${JSON.stringify(COMPOSER_CONTAINER_SELECTORS)};
    const attachmentSelector = ${JSON.stringify(ATTACHMENT_SELECTOR)};
    const composerToken = ${composerToken ? JSON.stringify(composerToken) : 'null'};
    const fileName = ${JSON.stringify(fileName)};
    const expectedMime = ${JSON.stringify(mimeType)};
    const expectedExt = ${JSON.stringify(fileExtension)};
    ${ATTACHMENT_IDENTITY_FN}
    ${ACCEPT_MATCHES_FILE_FN}
    const resolveComposer = () => {
      if (composerToken) {
        return document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + composerToken + '"]');
      }
      return document.activeElement;
    };
    const composerEl = resolveComposer();
    if (composerToken && !composerEl) return { found: false, composerTokenMissing: true };
    // BODY/HTML ve ötesi kapsam değildir: belge geneli dosya girişi araması
    // (profil fotoğrafı, sayfa formu vb.) asla yapılmaz.
    const isDocumentRoot = (node) => !node || node === document.body || node === document.documentElement;
    // Kapsam sınırı: composer'ın en yakın composer kapsayıcısı ile en
    // yakın formundan dışta (daha üstte) olanı. İkisi de aynı ata
    // zincirindedir; dıştaki, composer bölgesinin işlevsel sınırını verir.
    // Arama bu sınırın içindeki atalarla sınırlıdır — sınırın ötesine
    // (profil fotoğrafı, başka form/composer girişleri) taşılmaz. Sınır
    // yoksa yalnızca ebeveyn kapsamı savunulabilir en dar bölgedir.
    const nearestNonRoot = (selector) => {
      try {
        const node = composerEl ? composerEl.closest(selector) : null;
        return node && !isDocumentRoot(node) ? node : null;
      } catch (_) { return null; }
    };
    const composerContainer = nearestNonRoot(containers);
    const composerForm = nearestNonRoot('form');
    let boundary = null;
    if (composerContainer && composerForm) {
      boundary = composerContainer.contains(composerForm) ? composerContainer : composerForm;
    } else {
      boundary = composerContainer || composerForm;
    }
    // Kapsamlar içten dışa: ilk adaylı kapsamda tek en iyi aday şartı
    // aranır, eşitlikte daha dışa çıkılmadan belirsiz olarak reddedilir.
    const scopes = [];
    const pushScope = (root) => {
      if (root && !isDocumentRoot(root) && !scopes.includes(root)) scopes.push(root);
    };
    if (composerEl) {
      if (boundary && boundary !== composerEl) {
        let node = composerEl.parentElement;
        while (node && !isDocumentRoot(node)) {
          pushScope(node);
          if (node === boundary) break;
          node = node.parentElement;
        }
        pushScope(boundary);
      } else if (composerEl.parentElement && !isDocumentRoot(composerEl.parentElement)) {
        // Sınır composer'ın kendisi (metin kutusu kapsayıcı sınıfını
        // taşıyor) ya da hiç sınır yok: savunulabilir en dar bölge
        // ebeveyndir.
        pushScope(composerEl.parentElement);
      }
    }
    // Kapsam çözülemediyse belge geneline düşülmez; hedef kanıtlanmadı sayılır
    // ve çağıran güvenli yola (clipboard fallback) döner.
    if (!scopes.length) return { found: false, reason: 'composer_scope_missing' };
    const countAttachments = (root) => {
      try { return root.querySelectorAll(attachmentSelector).length; } catch (_) { return 0; }
    };
    let chosen = null;
    let scopeRoot = null;
    let totalCandidates = 0;
    for (const scope of scopes) {
      const candidates = Array.from(scope.querySelectorAll('input[type="file"]'))
        .filter((el) => !el.disabled && acceptMatchesFile(el));
      totalCandidates = candidates.length;
      if (!candidates.length) continue;
      let bestScore = -1;
      let bestCount = 0;
      let scopeChosen = null;
      for (const el of candidates) {
        let score = 0;
        const accept = (el.getAttribute('accept') || '').toLowerCase();
        if (accept.includes('image')) score += 10;
        // Kabul özgüllüğü: yalnızca görsel kabul eden giriş, genel ek
        // girişinden (image+video vb.) önce gelir; eşitlikte hâlâ
        // belirsiz olarak reddedilir, rastgele seçim yapılmaz.
        const acceptTokens = accept.split(',').map((t) => t.trim()).filter(Boolean);
        const isImageOnlyAccept = acceptTokens.length > 0 && acceptTokens.every((t) =>
          t === 'image/*' || t.startsWith('image/')
          || /\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/.test(t));
        if (isImageOnlyAccept) score += 4;
        if (acceptTokens.includes('image/*')) score += 2;
        if (el.multiple) score += 2;
        // Yapısal ilişki: adayın en yakın kapsayıcısı/formu composer ile
        // aynıysa işlevsel bağ güçlenir. Görünürlük puanlanmaz: composer
        // girişleri çoğunlukla gizlidir, görünür yabancı girişin öne
        // geçmesi yanlış hedef üretirdi.
        try {
          const candidateContainer = el.closest(containers);
          if (candidateContainer && composerContainer && candidateContainer === composerContainer) score += 6;
          const candidateForm = el.closest('form');
          if (candidateForm && composerForm && candidateForm === composerForm) score += 4;
        } catch (_) {}
        if (score > bestScore) { bestScore = score; bestCount = 1; scopeChosen = el; }
        else if (score === bestScore) { bestCount += 1; }
      }
      if (bestCount > 1) return { found: false, ambiguous: true, candidateCount: candidates.length };
      chosen = scopeChosen;
      scopeRoot = scope;
      break;
    }
    if (!chosen) return { found: false, candidateCount: totalCandidates };
    chosen.setAttribute(TAG_ATTR, '${probeToken}');
    const baselineAttachments = countAttachments(scopeRoot);
    const probe = {
      change: 0,
      matchedChange: 0,
      foreignChange: 0,
      filesAtChange: 0,
      mutations: 0,
      baselineAttachments,
      // Koruma kanıtı: başlangıç eklerinin kararlı/zayıf kimlikleri. Düğüm
      // kimliği yerine kimlik karşılaştırılır; re-render ile düğümü
      // yenilenen, yüklenirken boyutu değişen ya da blob URL'si yenilenen
      // ama içeriği korunan ek kayıp sayılmaz.
      baselineElements: [],
      baselineIdentities: [],
      scopeRoot,
      // Çerçeve kapsamı yeniden oluşturursa aynı derinlikten yeniden bulunur.
      scopeDepthFromInput: (() => {
        let depth = 0;
        let node = chosen;
        while (node && node !== scopeRoot && node.parentElement) { depth += 1; node = node.parentElement; }
        return depth;
      })(),
      handler: null,
      observer: null
    };
    try {
      probe.baselineElements = Array.from(scopeRoot.querySelectorAll(attachmentSelector));
      probe.baselineIdentities = probe.baselineElements.map(quizlabAttachmentIdentity);
    } catch (_) {}
    // Dosya-kanıtı kaydı: olay anında girişin dosyaları okunabiliyorsa
    // benzersiz aktarım adıyla eşleşme aranır. Çerçeve dosyaları olaydan
    // hemen sonra temizlerse eşleşme görülemez; o durumda yabancı dosya
    // da kaydedilmez ve genel change kanıtı (aşağıda) devreye girer.
    const recordFiles = () => {
      try {
        const files = chosen.files ? Array.from(chosen.files) : [];
        if (!files.length) return;
        probe.filesAtChange = Math.max(probe.filesAtChange, files.length);
        if (files.some((file) => file && file.name === fileName)) probe.matchedChange += 1;
        else probe.foreignChange += 1;
      } catch (_) {}
    };
    const handler = () => {
      probe.change += 1;
      recordFiles();
    };
    probe.handler = handler;
    probe.inputHandler = recordFiles;
    window[PROBE_KEY] = probe;
    chosen.addEventListener('change', handler);
    chosen.addEventListener('input', recordFiles);
    try {
      const observer = new MutationObserver(() => { probe.mutations += 1; });
      observer.observe(scopeRoot, { childList: true, subtree: true });
      probe.observer = observer;
    } catch (_) {}
    return {
      found: true,
      baselineAttachments,
      candidateCount: totalCandidates,
      fileNamePresent: (() => {
        try {
          const expectedStems = quizlabFileStems(fileName);
          if (!expectedStems.length) return (scopeRoot.textContent || '').includes(fileName);
          const presentStems = quizlabFileStems(scopeRoot.textContent || '');
          return expectedStems.some((stem) => presentStems.includes(stem));
        } catch (_) { return false; }
      })()
    };
})()`
}

function probeStateExpression(
  probeToken: string,
  composerToken: string | undefined,
  fileName: string,
  mimeType: string,
  fileExtension: string
): string {
  return `(() => {
    const probe = window['__quizlabCdpProbe_${probeToken}'];
    let el = document.querySelector('input[type="file"][data-quizlab-cdp-file="${probeToken}"]');
    const composerToken = ${composerToken ? JSON.stringify(composerToken) : 'null'};
    const fileName = ${JSON.stringify(fileName)};
    const expectedMime = ${JSON.stringify(mimeType)};
    const expectedExt = ${JSON.stringify(fileExtension)};
    const attachmentSelector = ${JSON.stringify(ATTACHMENT_SELECTOR)};
    const containers = ${JSON.stringify(COMPOSER_CONTAINER_SELECTORS)};
    ${ATTACHMENT_IDENTITY_FN}
    ${ACCEPT_MATCHES_FILE_FN}
    // BODY/HTML ve ötesi kapsam değildir: yeniden oluşturma sonrası çözümleme
    // de belge geneline düşmez.
    const isDocumentRoot = (node) => !node || node === document.body || node === document.documentElement;
    // İlk keşifle aynı sınır kuralı: en yakın composer kapsayıcısı ile
    // formun dıştaki ucu; hiçbiri yoksa ebeveyn. Yeniden keşif de belge
    // geneline ya da rastgele bir üst kapsayıcıya taşmaz.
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
    // Aynı kapsam: probe kurulumunda kaydedilen kök kullanılır; çerçeve
    // yeniden oluşturduysa aynı derinlikten, belge köküne varmadan yeniden
    // bulunur.
    let scopeRoot = probe && probe.scopeRoot && probe.scopeRoot.isConnected && !isDocumentRoot(probe.scopeRoot)
      ? probe.scopeRoot
      : null;
    try {
      if (!scopeRoot && el && probe && typeof probe.scopeDepthFromInput === 'number') {
        let node = el;
        for (let d = 0; d < probe.scopeDepthFromInput && node && node.parentElement; d++) {
          if (isDocumentRoot(node.parentElement)) break;
          node = node.parentElement;
        }
        if (!isDocumentRoot(node)) scopeRoot = node;
      }
      if (!scopeRoot) {
        const composerEl = composerToken
          ? document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + composerToken + '"]')
          : null;
        scopeRoot = boundaryScopeFor(composerEl);
      }
      if (!scopeRoot && el) {
        scopeRoot = boundaryScopeFor(el);
      }
    } catch (_) {}
    // Çerçeve giriş öğesini de yenilediyse kapsam içindeki aktarılacak
    // dosyayla uyumlu tek girişi yeniden etiketle (probe sayacı korunur).
    // Kabul kuralı ilk keşifle aynıdır. Kapsam yoksa belge genelinde
    // arama yapılmaz.
    if (!el && probe && scopeRoot) {
      try {
        const candidates = Array.from(scopeRoot.querySelectorAll('input[type="file"]'))
          .filter((candidate) => !candidate.disabled && acceptMatchesFile(candidate));
        if (candidates.length === 1) {
          el = candidates[0];
          el.setAttribute('data-quizlab-cdp-file', '${probeToken}');
        }
      } catch (_) {}
    }
    let attachments = -1;
    let newAttachments = 0;
    let lostAttachments = 0;
    let fileLinkedNewAttachments = 0;
    let newBlobAttachments = 0;
    if (scopeRoot) {
      try {
        const current = Array.from(scopeRoot.querySelectorAll(attachmentSelector));
        attachments = current.length;
        const expectedStems = quizlabFileStems(fileName);
        const labelOf = (node) => {
          const alt = node.getAttribute('alt') || '';
          const title = node.getAttribute('title') || '';
          const label = node.getAttribute('aria-label') || '';
          const text = node.textContent || '';
          let dataText = '';
          try { dataText = Object.values(node.dataset || {}).join(' '); } catch (_) {}
          return [alt, title, label, dataText, text].join(' ');
        };
        const hasTransferStem = (value) => {
          if (!expectedStems.length) return String(value || '').includes(fileName);
          const stems = quizlabFileStems(value);
          return expectedStems.some((stem) => stems.includes(stem));
        };
        // Kanıt, ekin kendi gövdesinden okunur. Kaldırma düğmesi gibi iç
        // kontroller tek başına ek kanıtı sayılmaz: yükleme yer tutucusunda
        // dosya adı yalnızca "ekini kaldır" düğmesinde görünür.
        const isFileLinkedRoot = (root) => {
          if (hasTransferStem(labelOf(root))) return true;
          const descendants = Array.from(root.querySelectorAll('*'));
          let scanned = 0;
          for (const node of descendants) {
            if (++scanned > 500) break;
            let isControl = false;
            try { isControl = node.matches('button, [role="button"], a[href], input, select, textarea'); } catch (_) {}
            if (isControl) continue;
            if (hasTransferStem(labelOf(node))) return true;
          }
          return false;
        };
        const hasLoadedPreview = (root) => {
          try {
            const img = root.tagName === 'IMG' ? root : root.querySelector('img');
            if (img && (img.getAttribute('src') || img.currentSrc)) return true;
            const bg = (window.getComputedStyle ? window.getComputedStyle(root).backgroundImage : '') || '';
            if (bg.includes('url(')) return true;
          } catch (_) {}
          return false;
        };
        // Kimlik eşleştirme, en güçlü kanıttan zayıfa:
        //   1. tam kimlik (kararlı + geçici kanıt birlikte),
        //   2. kararlı anahtarlar (data: kaynağı, etiket, görünen metin),
        //   3. zayıf yapısal kimlik (etiketsiz eski ek; boyutlardan biri
        //      henüz bilinmiyorsa engellenmez).
        // Eşleşmeyen her başlangıç eki kayıptır; yeni düğüm + aynı içerik
        // kayıp sayılmaz, eski görsel silinip yerine yenisi gelse bile
        // kayıp görünür (toplam sayı aynı kalsa da). Zayıf eşleşme yalnızca
        // etiketi/kaynağı olmayan eklerde kullanılır; kararlı kanıtı olan
        // bir ek zayıf eşleşmeyle "korunmuş" sayılmaz.
        const baselineIdentities = probe && Array.isArray(probe.baselineIdentities)
          ? probe.baselineIdentities
          : null;
        let fresh;
        if (baselineIdentities) {
          const identities = current.map(quizlabAttachmentIdentity);
          const used = new Array(identities.length).fill(false);
          const hasStable = (identity) => Array.isArray(identity.keys) && identity.keys.length > 0;
          const matched = new Array(baselineIdentities.length).fill(false);
          for (let b = 0; b < baselineIdentities.length; b++) {
            const base = baselineIdentities[b];
            if (!base || typeof base !== 'object') continue;
            let index = identities.findIndex(
              (candidate, i) => !used[i] && base.full && candidate.full === base.full
            );
            if (index < 0 && hasStable(base)) {
              for (const key of base.keys) {
                index = identities.findIndex(
                  (candidate, i) => !used[i] && candidate.keys.includes(key)
                );
                if (index >= 0) break;
              }
            }
            if (index >= 0) { used[index] = true; matched[b] = true; }
          }
          // Zayıf geçiş: yalnızca kararlı kanıtı olmayan başlangıç ekleri.
          for (let b = 0; b < baselineIdentities.length; b++) {
            if (matched[b]) continue;
            const base = baselineIdentities[b];
            if (!base || typeof base !== 'object' || hasStable(base) || !base.weak) continue;
            const index = identities.findIndex(
              (candidate, i) => !used[i] && quizlabWeakCompatible(base.weak, candidate.weak)
            );
            if (index >= 0) { used[index] = true; matched[b] = true; }
          }
          fresh = [];
          for (let i = 0; i < current.length; i++) if (!used[i]) fresh.push(current[i]);
          lostAttachments = baselineIdentities.filter(
            (base, index) => !matched[index] && base && typeof base === 'object' && base.full
          ).length;
        } else {
          // Parmak izi kaydı yoksa (savunma): düğüm kimliğine düşülür.
          const baseline = probe && Array.isArray(probe.baselineElements) ? probe.baselineElements : [];
          fresh = current.filter((node) => !baseline.includes(node));
          lostAttachments = baseline.filter(
            (node) => !node.isConnected || !scopeRoot.contains(node)
          ).length;
        }
        // Yalnızca en dıştaki yeni ek düğümleri kanıt olarak sayılır; aynı
        // ekin iç düğümleri (önizleme, kaldırma) ayrı kanıt üretmez. Böylece
        // yükleme yer tutucusundaki kaldırma düğmesi "tamamlandı" sayılmaz ve
        // sonraki aktarımın başlangıç parmak izi geçici durumda yakalanmaz.
        const attachmentRoots = (() => {
          const freshSet = new Set(fresh);
          return fresh.filter((node) => {
            let parent = node.parentElement;
            while (parent && parent !== scopeRoot) {
              if (freshSet.has(parent)) {
                let isAttachment = false;
                try { isAttachment = parent.matches(attachmentSelector); } catch (_) {}
                if (isAttachment) return false;
              }
              parent = parent.parentElement;
            }
            return true;
          });
        })();
        newAttachments = fresh.length;
        fileLinkedNewAttachments = attachmentRoots.filter(isFileLinkedRoot).length;
        newBlobAttachments = attachmentRoots.filter(hasLoadedPreview).length;
      } catch (_) {}
    }
    let files = 0;
    if (el) { try { files = el.files ? el.files.length : 0; } catch (_) {} }
    let filenamePresent = false;
    if (scopeRoot) {
      try {
        const expectedStems = quizlabFileStems(fileName);
        if (expectedStems.length) {
          const presentStems = quizlabFileStems(scopeRoot.textContent || '');
          filenamePresent = expectedStems.some((stem) => presentStems.includes(stem));
        } else {
          filenamePresent = (scopeRoot.textContent || '').includes(fileName);
        }
      } catch (_) {}
    }
    return {
      ready: Boolean(probe && el && scopeRoot),
      change: probe ? probe.change : 0,
      matchedChange: probe ? (probe.matchedChange || 0) : 0,
      foreignChange: probe ? (probe.foreignChange || 0) : 0,
      files: Math.max(files, probe ? (probe.filesAtChange || 0) : 0),
      attachments,
      newAttachments,
      fileLinkedNewAttachments,
      newBlobAttachments,
      lostAttachments,
      filenamePresent,
      mutations: probe ? probe.mutations : 0
    };
})()`
}

function cleanupProbeExpression(probeToken: string): string {
  return `(() => {
    const probe = window['__quizlabCdpProbe_${probeToken}'];
    const el = document.querySelector('input[type="file"][data-quizlab-cdp-file="${probeToken}"]');
    if (probe) {
      if (probe.handler && el) {
        try { el.removeEventListener('change', probe.handler); } catch (_) {}
      }
      if (probe.inputHandler && el) {
        try { el.removeEventListener('input', probe.inputHandler); } catch (_) {}
      }
      if (probe.observer) {
        try { probe.observer.disconnect(); } catch (_) {}
      }
    }
    if (el) {
      try { el.removeAttribute('data-quizlab-cdp-file'); } catch (_) {}
    }
    try { delete window['__quizlabCdpProbe_${probeToken}']; } catch (_) {}
    return true;
})()`
}

const IMAGE_VERIFY_POLLS = 90
const IMAGE_VERIFY_INTERVAL_MS = 100

async function applyImageViaCdpUnlocked(
  request: AiViewCdpImageRequest
): Promise<AiViewCdpTransferResult> {
  const decoded = decodeImageDataUrl(request.imageDataUrl)
  if (!decoded) return { status: 'unsupported', reason: 'invalid_image' }

  const captured = captureDocumentGuard(request.viewId, request.expectedUrl)
  if (!captured.ok) return { status: 'not_started', reason: captured.reason }
  const { guard } = captured
  const composerToken = request.composerToken

  let session: CdpDebuggerSession
  try {
    session = acquireCdpDebugger(guard.entry.webContents, request.viewId)
  } catch (error) {
    Logger.warn('[AiViewCdp] debugger attach failed:', error)
    return { status: 'unsupported', reason: 'debugger_attach_failed' }
  }

  const probeToken = randomUUID().replaceAll('-', '')
  const uploadToken = randomUUID()
  let directory: string | null = null
  let lease: RegisteredUpload | null = null

  try {
    // Önceki bir işlemden kalan çözümlenmemiş timeout: hiçbir mutasyon yok.
    if (isSessionUnverified(request.viewId)) {
      return { status: 'uncertain', reason: 'session_unverified' }
    }
    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    try {
      await session.sendCommand('DOM.enable', {})
    } catch (error) {
      // İlk komut timeout'u da karantina sayılır (instanceof'a güvenilmez).
      if (isSessionUnverified(request.viewId, error)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'dom_enable_failed' }
    }

    // Benzersiz aktarım kimliği dosya adına da işlenir: aynı adlı eski bir
    // ek, yeni aktarımın dosya adı kanıtı olamaz.
    const fileName = `quizlab-${uploadToken.replaceAll('-', '').slice(0, 12)}.${MIME_TO_EXTENSION[decoded.mimeType] ?? 'bin'}`
    const fileExtension = (fileName.split('.').at(-1) || '').toLowerCase()
    directory = cdpUploadDirectory(randomUUID())
    const filePath = `${directory}/${fileName}`
    try {
      await mkdir(directory, { mode: 0o700, recursive: true })
      await writeFile(filePath, decoded.bytes, { mode: 0o600 })
    } catch (error) {
      Logger.warn('[AiViewCdp] temp upload write failed:', error)
      return { status: 'not_started', reason: 'temp_file_failed' }
    }

    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    let probe: FileInputProbe = {}
    try {
      // Probe etiket + dinleyici yazar: mutasyon sayılır.
      probe = (await session.evaluateMutating(
        probeFileInputExpression(
          probeToken,
          composerToken,
          fileName,
          decoded.mimeType,
          fileExtension
        )
      )) as FileInputProbe
    } catch (error) {
      if (isSessionUnverified(request.viewId, error)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'file_input_probe_failed' }
    }
    if (!probe?.found) {
      return {
        status: 'not_started',
        reason: probe?.composerTokenMissing
          ? 'composer_token_not_found'
          : probe?.ambiguous
            ? 'file_input_ambiguous'
            : 'file_input_not_found'
      }
    }

    let nodeId: number
    try {
      const documentResult = (await session.sendCommand('DOM.getDocument', {
        depth: 1
      })) as { root?: { nodeId?: number } } | undefined
      const rootNodeId = documentResult?.root?.nodeId
      if (typeof rootNodeId !== 'number') throw new Error('cdp_document_missing')
      const selectorResult = (await session.sendCommand('DOM.querySelector', {
        nodeId: rootNodeId,
        selector: `input[type="file"][data-quizlab-cdp-file="${probeToken}"]`
      })) as { nodeId?: number } | undefined
      if (typeof selectorResult?.nodeId !== 'number' || selectorResult.nodeId === 0) {
        return { status: 'not_started', reason: 'file_input_node_missing' }
      }
      nodeId = selectorResult.nodeId
    } catch (error) {
      Logger.warn('[AiViewCdp] DOM node lookup failed:', error)
      // Dosya girişi hazırlığı timeout'a uğradıysa fallback açılmaz.
      if (isSessionUnverified(request.viewId, error)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'file_input_setup_failed' }
    }

    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    try {
      await session.sendCommand('DOM.setFileInputFiles', { files: [filePath], nodeId })
    } catch (error) {
      Logger.warn('[AiViewCdp] DOM.setFileInputFiles failed:', error)
      lease = registerUploadLease({
        token: uploadToken,
        viewId: request.viewId,
        filePath,
        directory,
        documentToken: guard.documentToken
      })
      directory = null
      return {
        status: 'uncertain',
        uploadToken: lease.token,
        fileName,
        reason: 'set_files_command_failed'
      }
    }

    // Dosya site tarafından okunuyor olabilir; kira, sonuç ne olursa olsun
    // yaşam döngüsü kurallarına göre tutulur (sabit TTL ile silinmez).
    lease = registerUploadLease({
      token: uploadToken,
      viewId: request.viewId,
      filePath,
      directory,
      documentToken: guard.documentToken
    })
    directory = null

    const baselineAttachments = probe.baselineAttachments ?? 0
    const baselineFilenamePresent = probe.fileNamePresent === true
    let hasAttachmentEvidence = false
    let isBlobPreviewOnly = false
    let hasDocumentChanged = false
    let hasAttachmentLoss = false
    let lastChangeCount = 0
    for (let poll = 0; poll < IMAGE_VERIFY_POLLS; poll++) {
      if (poll > 0) await cdpSleep(IMAGE_VERIFY_INTERVAL_MS)
      if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
        hasDocumentChanged = true
        break
      }
      try {
        // Durum okuması yeniden oluşan girişi yeniden etiketleyebilir.
        const state = (await session.evaluateMutating(
          probeStateExpression(probeToken, composerToken, fileName, decoded.mimeType, fileExtension)
        )) as
          | {
              ready?: boolean
              change?: number
              matchedChange?: number
              foreignChange?: number
              files?: number
              attachments?: number
              newAttachments?: number
              fileLinkedNewAttachments?: number
              newBlobAttachments?: number
              lostAttachments?: number
              filenamePresent?: boolean
            }
          | undefined
        lastChangeCount = state?.change ?? lastChangeCount
        if (state?.ready && typeof state.attachments === 'number') {
          // Kayıp, kalıcı durum üzerinden değerlendirilir: çerçeve yeniden
          // oluştururken ek anlık kaybolup aynı parmak iziyle geri
          // yerleşebilir; düğüm kimliğinin değişmesi tek başına veto
          // değildir. Parmak izi kaybı ya da ek sayısındaki azalma kalıcı
          // kaybın göstergesidir: yeni görsel eskiyi yerine geçse bile
          // toplam sayı aynı kaldığından sayı tek başına yetmez
          // (bu gönderimin dosyalarının kalıcılığı ayrıca pipeline'da
          // dosya adıyla submit öncesi denetlenir).
          hasAttachmentLoss =
            (state.lostAttachments ?? 0) > 0 || state.attachments < baselineAttachments
          // Dosya kanıtı: bu girişin değişimi aktarılan dosyayla eşleşmeli
          // ya da okunabilir yabancı dosya içermemelidir. Çerçeve dosyayı
          // olayda hemen temizlediyse yabancı kayıt da olmaz; genel
          // `change` o durumda kapıyı açar (dosya adı göstermeyen
          // platformların aktarımı bozulmaz). Okunabilir yabancı dosya
          // görüldüyse eşleşme olsa bile kanıt sayılmaz: giriş sonrasında
          // başka dosyayla değiştirilmiş olabilir.
          const matchedChange =
            typeof state.matchedChange === 'number' ? state.matchedChange : (state.change ?? 0)
          const foreignChange = typeof state.foreignChange === 'number' ? state.foreignChange : 0
          const hasFileChangeEvidence =
            foreignChange === 0 && (matchedChange > 0 || (state.change ?? 0) > 0)
          // Ek kökü tabanlı kanıt: yeni ekin kendi gövdesi bu dosyayla
          // ilişkili olmalı (dosya kökü referansı), benzersiz dosya kökü
          // sonradan görünmeli ya da yüklenmiş bir önizleme taşımalı. İç
          // kaldırma düğümleri tek başına kanıt değildir; yükleme yer
          // tutucusu bu yüzden "tamamlandı" sayılmaz ve sonraki aktarımın
          // başlangıç parmak izi geçici durumda yakalanmaz.
          const hasFileLinkedNew = (state.fileLinkedNewAttachments ?? 0) > 0
          const hasNewFilename = state.filenamePresent === true && !baselineFilenamePresent
          // Yüklenmiş yeni önizleme: başlangıç parmak izlerinde olmayan yeni
          // ek kökü + toplam ek sayısının başlangıca göre artması +
          // yukarıdaki dosya değişim kanıtı birlikte istenir; genel sayı
          // artışı tek başına değildir. Yalnızca yeniden oluşturma
          // değişimi (sayı artmadan parmak izi yenilenmesi) kanıt sayılmaz.
          // Kayıp varsa kanıt bu yoklamada kabul edilmez; sonraki
          // yoklamalarda kayıp sürerse sonuç `attachment_lost` olur.
          const hasIdentifiedNewBlob =
            (state.newBlobAttachments ?? 0) > 0 && state.attachments > baselineAttachments
          const hasEvidenceKind = hasFileLinkedNew || hasNewFilename || hasIdentifiedNewBlob
          if (hasFileChangeEvidence && hasEvidenceKind && !hasAttachmentLoss) {
            hasAttachmentEvidence = true
            isBlobPreviewOnly = hasIdentifiedNewBlob && !hasFileLinkedNew && !hasNewFilename
            break
          }
        }
      } catch {
        // Okuma yarışı: bir sonraki turda yeniden denenir. Oturum
        // doğrulanamaz durumdaysa boşuna beklemeyiz.
        if (isSessionUnverified(request.viewId)) break
      }
    }

    if (hasDocumentChanged) {
      return {
        status: 'uncertain',
        uploadToken: lease.token,
        fileName,
        reason: 'document_changed_during_transfer'
      }
    }
    if (hasAttachmentLoss) {
      return {
        status: 'uncertain',
        verifyResult: 'attachment_lost',
        uploadToken: lease.token,
        fileName,
        reason: 'attachment_count_decreased'
      }
    }
    // Oturum doğrulanamaz durumdaysa (timeout) "applied" raporlanmaz; submit
    // kararı bu görünümde güvenli değildir.
    if (isSessionUnverified(request.viewId)) {
      return {
        status: 'uncertain',
        verifyResult: hasAttachmentEvidence ? 'attachment_verified' : 'unverified',
        uploadToken: lease.token,
        fileName,
        reason: 'session_unverified'
      }
    }
    if (hasAttachmentEvidence) {
      return {
        status: 'applied',
        verifyResult: 'attachment_verified',
        ...(isBlobPreviewOnly ? { isBlobPreviewOnly: true } : {}),
        uploadToken: lease.token,
        fileName
      }
    }
    return {
      status: 'uncertain',
      verifyResult: lastChangeCount > 0 ? 'change_without_attachment' : 'unverified',
      uploadToken: lease.token,
      fileName,
      reason: 'upload_not_observed'
    }
  } finally {
    if (!session.wasDetached && !isSessionUnverified(request.viewId)) {
      try {
        await session.evaluate(cleanupProbeExpression(probeToken))
      } catch {
        // Belge değiştiyse prob zaten yok olmuştur; temizlik en iyi çabadır.
      }
    }
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
    await session.dispose()
  }
}

export function applyImageViaCdp(request: AiViewCdpImageRequest): Promise<AiViewCdpTransferResult> {
  return enqueueCdpForView(request.viewId, () => applyImageViaCdpUnlocked(request))
}
