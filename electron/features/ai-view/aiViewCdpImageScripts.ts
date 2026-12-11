import { COMPOSER_CONTAINER_SELECTORS } from '../../../shared/constants/composerSelectors.js'
import { CDP_COMPOSER_TAG_ATTRIBUTE } from './aiViewCdpTextScripts.js'

/**
 * Sayfa içinde çalıştırılan CDP dosya-girişi keşif ve doğrulama betikleri.
 * Ana süreç CDP oturum yönetiminden (`aiViewCdpImage.ts`) ayrı tutulur.
 */

/**
 * Ek göstergesi sayacı: yalnızca blob/data kaynaklı görseller ve attachment
 * işaretli öğeler sayılır. Genel `img` sayısı (avatar, ikon, logo) kanıt değildir.
 */
const ATTACHMENT_SELECTOR =
  'img[src^="blob:"], img[src^="data:"], [data-testid*="attachment" i], [class*="attachment" i], [data-attachment]'

/**
 * Ek kimliği (sayfa betiği): DOM düğümü kimliği ve sırası yerine içerik
 * kanıtı. Kararlı kanıt (data: özeti/etiket/metin) ve geçici yapısal
 * kanıt iki katmana ayrılır; kimlikler sayfa içinde kalır.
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

export interface FileInputProbe {
  found?: boolean
  ambiguous?: boolean
  composerTokenMissing?: boolean
  baselineAttachments?: number
  /** Probe anındaki değer; kanıt yalnızca sonradan ortaya çıkmasıdır. */
  fileNamePresent?: boolean
  candidateCount?: number
}

export function probeFileInputExpression(
  probeToken: string,
  composerToken: string | undefined,
  fileName: string,
  mimeType: string,
  fileExtension: string
): string {
  const containerSelectorString = COMPOSER_CONTAINER_SELECTORS.join(', ')
  return `(() => {
    const PROBE_KEY = '__quizlabCdpProbe_${probeToken}';
    const TAG_ATTR = 'data-quizlab-cdp-file';
    const containers = ${JSON.stringify(containerSelectorString)};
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

export function probeStateExpression(
  probeToken: string,
  composerToken: string | undefined,
  fileName: string,
  mimeType: string,
  fileExtension: string
): string {
  const containerSelectorString = COMPOSER_CONTAINER_SELECTORS.join(', ')
  return `(() => {
    const probe = window['__quizlabCdpProbe_${probeToken}'];
    let el = document.querySelector('input[type="file"][data-quizlab-cdp-file="${probeToken}"]');
    const composerToken = ${composerToken ? JSON.stringify(composerToken) : 'null'};
    const fileName = ${JSON.stringify(fileName)};
    const expectedMime = ${JSON.stringify(mimeType)};
    const expectedExt = ${JSON.stringify(fileExtension)};
    const attachmentSelector = ${JSON.stringify(ATTACHMENT_SELECTOR)};
    const containers = ${JSON.stringify(containerSelectorString)};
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
        // ekin iç düğümleri (önizleme, kaldırma) ayrı kanıt üretmez.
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

export function cleanupProbeExpression(probeToken: string): string {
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
