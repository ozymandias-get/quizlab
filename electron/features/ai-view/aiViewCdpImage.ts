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
 * Hedef kimliği: dosya girişi yalnızca doğrulanmış composer'ın kapsamında
 * aranır (`composerToken` etiketi). Kapsam dışında aday seçilmez; kapsam
 * içinde en yüksek puanlı tek aday yoksa (eşitlik) işlem `not_started`
 * döner — rastgele seçim yapılmaz ve eski pano yolu güvenle denenebilir.
 *
 * Kabul kanıtı: `change` olayı tek başına yeterli değildir. Aynı composer'da
 * önceden sayılan ek göstergeleri (img/attachment öğeleri ve dosya adı
 * çipi) başlangıç sayısına göre artmalı ya da dosya adı görünmelidir.
 * Kimlik tabanlı yeni blob önizleme de kanıt sayılır: öğe kimlikleri
 * başlangıç listesiyle karşılaştırılır, toplam ek sayısı başlangıca göre
 * artar ve bu girişin `change` olayı görülür; mevcut ek sayısı azalmışsa
 * sonuç yine uncertain'dır. Kanıt yoksa submit ve fallback yapılmaz.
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
  fileName: string
): string {
  return `(() => {
    const PROBE_KEY = '__quizlabCdpProbe_${probeToken}';
    const TAG_ATTR = 'data-quizlab-cdp-file';
    const containers = ${JSON.stringify(COMPOSER_CONTAINER_SELECTORS)};
    const attachmentSelector = ${JSON.stringify(ATTACHMENT_SELECTOR)};
    const composerToken = ${composerToken ? JSON.stringify(composerToken) : 'null'};
    const fileName = ${JSON.stringify(fileName)};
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
    // Kapsam: composer'in en yakin kabi. Aday yoksa ebeveyn zincirinde icten
    // disa genisletilir; ilk adayli kapsamda tek en iyi aday sarti aranir,
    // esitlikte daha disa cikilmadan belirsiz olarak reddedilir.
    const scopes = [];
    const pushScope = (root) => {
      if (root && !isDocumentRoot(root) && !scopes.includes(root)) scopes.push(root);
    };
    if (composerEl) {
      try { pushScope(composerEl.closest(containers)); } catch (_) {}
      // Ata zinciri: bazı siteler composer'ı form'un derinliklerinde grid/
      // fieldset sarmalayıcılarıyla sarar; form kapsamına ulaşmak için
      // sınır geniştir ama durma noktası formun kendisidir — belge geneli
      // (BODY/HTML) kapsamı asla hedeflenmez, composer dışı aday seçilemez.
      let node = composerEl.parentElement;
      for (let depth = 0; node && depth < 24; depth++) {
        if (isDocumentRoot(node)) break;
        pushScope(node);
        if (node.tagName === 'FORM') break;
        node = node.parentElement;
      }
    }
    // Kapsam çözülemediyse belge geneline düşülmez; hedef kanıtlanmadı sayılır
    // ve çağıran güvenli yola (clipboard fallback) döner.
    if (!scopes.length) return { found: false, reason: 'composer_scope_missing' };
    const acceptsImage = (input) => {
      const accept = (input.getAttribute('accept') || '').toLowerCase();
      if (!accept) return true;
      const tokens = accept.split(',').map((t) => t.trim()).filter(Boolean);
      return tokens.some((t) =>
        t === 'image/*' || t === '*/*' || t.startsWith('image/')
        || /\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/.test(t));
    };
    const countAttachments = (root) => {
      try { return root.querySelectorAll(attachmentSelector).length; } catch (_) { return 0; }
    };
    let chosen = null;
    let scopeRoot = null;
    let totalCandidates = 0;
    for (const scope of scopes) {
      const candidates = Array.from(scope.querySelectorAll('input[type="file"]'))
        .filter((el) => !el.disabled && acceptsImage(el));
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
        try {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) score += 5;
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
      filesAtChange: 0,
      mutations: 0,
      baselineAttachments,
      // Kimlik tabanlı kanıt: başlangıç ek öğeleriyle aynı kapsam ve aynı
      // öğe kimlikleri karşılaştırılır; genel sayı artışı tek başına yetmez.
      baselineElements: [],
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
    try { probe.baselineElements = Array.from(scopeRoot.querySelectorAll(attachmentSelector)); } catch (_) {}
    const handler = () => {
      probe.change += 1;
      try { probe.filesAtChange = probe.filesAtChange || chosen.files.length; } catch (_) {}
    };
    probe.handler = handler;
    window[PROBE_KEY] = probe;
    chosen.addEventListener('change', handler);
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
        try { return (scopeRoot.textContent || '').includes(fileName); } catch (_) { return false; }
      })()
    };
})()`
}

function probeStateExpression(
  probeToken: string,
  composerToken: string | undefined,
  fileName: string
): string {
  return `(() => {
    const probe = window['__quizlabCdpProbe_${probeToken}'];
    let el = document.querySelector('input[type="file"][data-quizlab-cdp-file="${probeToken}"]');
    const composerToken = ${composerToken ? JSON.stringify(composerToken) : 'null'};
    const fileName = ${JSON.stringify(fileName)};
    const attachmentSelector = ${JSON.stringify(ATTACHMENT_SELECTOR)};
    const containers = ${JSON.stringify(COMPOSER_CONTAINER_SELECTORS)};
    // BODY/HTML ve ötesi kapsam değildir: yeniden oluşturma sonrası çözümleme
    // de belge geneline düşmez.
    const isDocumentRoot = (node) => !node || node === document.body || node === document.documentElement;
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
        if (composerEl) {
          const container = composerEl.closest(containers);
          if (container && !isDocumentRoot(container)) scopeRoot = container;
          else if (composerEl.parentElement && !isDocumentRoot(composerEl.parentElement)) {
            scopeRoot = composerEl.parentElement;
          }
        }
      }
      if (!scopeRoot && el) {
        const container = el.closest(containers);
        if (container && !isDocumentRoot(container)) scopeRoot = container;
        else if (el.parentElement && !isDocumentRoot(el.parentElement)) {
          scopeRoot = el.parentElement;
        }
      }
    } catch (_) {}
    // Çerçeve giriş öğesini de yenilediyse kapsam içindeki tek görsel
    // kabul eden girişi yeniden etiketle (probe sayacı korunur). Kapsam
    // yoksa belge genelinde arama yapılmaz.
    if (!el && probe && scopeRoot) {
      try {
        const acceptOk = (input) => {
          const accept = (input.getAttribute('accept') || '').toLowerCase();
          return !accept || accept.split(',').some((t) => t.trim() === 'image/*' || t.trim().startsWith('image/'));
        };
        const candidates = Array.from(scopeRoot.querySelectorAll('input[type="file"]'))
          .filter((candidate) => !candidate.disabled && acceptOk(candidate));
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
        const baseline = probe && Array.isArray(probe.baselineElements) ? probe.baselineElements : [];
        const isFileLinked = (node) => {
          const alt = node.getAttribute('alt') || '';
          const title = node.getAttribute('title') || '';
          const text = node.textContent || '';
          let dataText = '';
          try { dataText = Object.values(node.dataset || {}).join(' '); } catch (_) {}
          return alt.includes(fileName) || title.includes(fileName)
            || text.includes(fileName) || dataText.includes(fileName);
        };
        const fresh = current.filter((node) => !baseline.includes(node));
        newAttachments = fresh.length;
        fileLinkedNewAttachments = fresh.filter(isFileLinked).length;
        newBlobAttachments = fresh.filter((node) => node.tagName === 'IMG').length;
        lostAttachments = baseline.filter(
          (node) => !node.isConnected || !scopeRoot.contains(node)
        ).length;
      } catch (_) {}
    }
    let files = 0;
    if (el) { try { files = el.files ? el.files.length : 0; } catch (_) {} }
    let filenamePresent = false;
    if (scopeRoot) {
      try { filenamePresent = (scopeRoot.textContent || '').includes(fileName); } catch (_) {}
    }
    return {
      ready: Boolean(probe && el && scopeRoot),
      change: probe ? probe.change : 0,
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
        probeFileInputExpression(probeToken, composerToken, fileName)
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
          probeStateExpression(probeToken, composerToken, fileName)
        )) as
          | {
              ready?: boolean
              change?: number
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
          // oluştururken öğe anlık kopup geri yerleşebilir ya da eşdeğer
          // yeni düğümle değişebilir. Kimlik kopması tek başına veto
          // değildir; ek sayısındaki azalma kalıcı kaybın göstergesidir
          // (bu gönderimin dosyalarının kalıcılığı ayrıca pipeline'da
          // dosya adıyla submit öncesi denetlenir).
          hasAttachmentLoss = state.attachments < baselineAttachments
          // Kimlik tabanlı kanıt: yeni ek bu dosyayla ilişkili olmalı
          // (dosya adı referansı) ya da benzersiz dosya adı sonradan görünmeli.
          const hasFileLinkedNew = (state.fileLinkedNewAttachments ?? 0) > 0
          const hasNewFilename = state.filenamePresent === true && !baselineFilenamePresent
          // Kimlik tabanlı kanıt: başlangıç listesinde olmayan yeni blob
          // önizleme + toplam ek sayısının başlangıca göre artması +
          // bu girişin change olayı birlikte istenir. Genel sayı artışı
          // tek başına değildir (yeni öğe kimliği şartı var); yalnızca
          // yeniden oluşturma değişimi (sayı artmadan kimlik yenilenmesi)
          // kanıt sayılmaz. `files` şartı aranmaz: bazı çerçeveler change
          // işleyicisinde girişi hemen temizler. Kayıp varsa aşağıdaki
          // attachment_lost vetosu kanıtı her durumda uncertain'a çevirir.
          const hasIdentifiedNewBlob =
            (state.newBlobAttachments ?? 0) > 0 && state.attachments > baselineAttachments
          const hasEvidenceKind = hasFileLinkedNew || hasNewFilename || hasIdentifiedNewBlob
          if ((state.change ?? 0) > 0 && hasEvidenceKind) {
            hasAttachmentEvidence = true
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
    try {
      await session.evaluate(cleanupProbeExpression(probeToken))
    } catch {
      // Belge değiştiyse prob zaten yok olmuştur; temizlik en iyi çabadır.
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
