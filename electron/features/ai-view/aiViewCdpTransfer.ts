import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { WebContents } from 'electron'

import type {
  AiViewCdpImageRequest,
  AiViewCdpTextRequest,
  AiViewCdpTransferResult
} from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import { getManagedAiView, liveUrlOf, type ManagedAiView, views } from './aiViewState.js'
import { isUrlTrustedForTarget } from './aiViewTargets.js'

/**
 * Native CDP aktarım motoru (dar kapsamlı).
 *
 * Metin `Input.insertText`, görsel `DOM.setFileInputFiles` ile aktarılır;
 * sistem panosu bu yolda hiç kullanılmaz. Renderer bu modüle komut veya
 * dosya yolu gönderemez: hedef yalnızca kayıt defterindeki `viewId` ile
 * bulunur, görsel baytları veri URL'si olarak gelir ve geçici dosya burada,
 * rastgele bir dizin altında oluşturulur.
 *
 * Sonuç sözleşmesi fallback güvenliğini taşır:
 * - `applied`   içerik yerleşti ve aynı belgede doğrulandı.
 * - `not_started`/`unsupported` hedefe hiçbir şey uygulanmadı; eski DOM/pano
 *   yolu güvenle denenebilir.
 * - `partial`   hedef kısmen değişti; tekrar mükerrer içerik üretir.
 * - `uncertain` aktarım denendi ama uygulanıp uygulanmadığı kanıtlanamadı;
 *   otomatik tekrar ve submit yasaktır.
 *
 * Her işlem, işlem öncesi yakalanan belge kimliği (`generation:revision`)
 * ve origin ile kilitlenir. Navigasyon, detach veya yok olma işlem ortasında
 * gerçekleşirse sonuç kanıt durumuna göre `uncertain` olur; asla "başarılı"
 * sayılmaz.
 */

type CdpDebugger = WebContents['debugger']

const MAX_IMAGE_BYTES = 32 * 1024 * 1024
/** Site dosyayı okumuş olsa bile kira bırakımı bu süreden önce silmez. */
export const CDP_UPLOAD_MIN_LIFETIME_MS = 120_000
/** Hiç bırakılmasa bile geçici dosyanın yaşayabileceği en uzun süre. */
export const CDP_UPLOAD_TTL_MS = 15 * 60_000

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

/** Aktif belge kilidi: hedef kimliği, belge sürümü ve origin birlikte tutulur. */
interface DocumentGuard {
  entry: ManagedAiView
  documentToken: string
  origin: string
}

interface UploadLease {
  token: string
  viewId: string
  filePath: string
  directory: string
  createdAt: number
  deleteTimer: NodeJS.Timeout | null
}

const uploads = new Map<string, UploadLease>()
const operationTails = new Map<string, Promise<void>>()

function documentTokenOf(entry: ManagedAiView): string {
  return `${entry.generation}:${entry.documentRevision}`
}

function isGuardCurrent(guard: DocumentGuard): boolean {
  const { entry } = guard
  if (views.get(entry.viewId) !== entry) return false
  if (entry.webContents.isDestroyed()) return false
  if (documentTokenOf(entry) !== guard.documentToken) return false
  let origin: string
  try {
    origin = new URL(liveUrlOf(entry)).origin
  } catch {
    return false
  }
  return origin === guard.origin
}

type GuardResult = { ok: true; guard: DocumentGuard } | { ok: false; reason: string }

function captureGuard(viewId: string): GuardResult {
  const entry = getManagedAiView(viewId)
  if (!entry) return { ok: false, reason: 'view_not_found' }
  const url = liveUrlOf(entry)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'invalid_url' }
  }
  if (parsed.protocol !== 'https:' || !isUrlTrustedForTarget(entry.target, url)) {
    return { ok: false, reason: 'untrusted_origin' }
  }
  return {
    ok: true,
    guard: { entry, documentToken: documentTokenOf(entry), origin: parsed.origin }
  }
}

/** Aynı görünüme gelen CDP işlemlerini serileştirir; oturum asla çakışmaz. */
function enqueueForView<T>(viewId: string, run: () => Promise<T>): Promise<T> {
  const previous = operationTails.get(viewId) ?? Promise.resolve()
  const settled = previous.then(run, run)
  const tail = settled.then(
    () => undefined,
    () => undefined
  )
  operationTails.set(viewId, tail)
  void tail.then(() => {
    if (operationTails.get(viewId) === tail) operationTails.delete(viewId)
  })
  return settled
}

interface DebuggerSession {
  debugger: CdpDebugger
  /** DevTools zaten bağlıysa oturum bizim değildir ve biz detach etmeyiz. */
  attachedByUs: boolean
  /** İşlem sırasında detach oldu mu? */
  wasDetached: boolean
  dispose: () => void
}

function acquireDebugger(webContents: WebContents): DebuggerSession {
  const webContentsDebugger = webContents.debugger
  let wasDetached = false
  const onDetach = () => {
    wasDetached = true
  }
  webContentsDebugger.on('detach', onDetach)
  let attachedByUs = false
  if (!webContentsDebugger.isAttached()) {
    webContentsDebugger.attach()
    attachedByUs = true
  }
  return {
    debugger: webContentsDebugger,
    attachedByUs,
    get wasDetached() {
      return wasDetached
    },
    dispose: () => {
      webContentsDebugger.removeListener('detach', onDetach)
      if (attachedByUs) {
        try {
          if (webContentsDebugger.isAttached()) webContentsDebugger.detach()
        } catch (error) {
          Logger.warn('[AiViewCdp] debugger detach failed:', error)
        }
      }
    }
  }
}

async function evaluate(session: DebuggerSession, expression: string): Promise<unknown> {
  const result = (await session.debugger.sendCommand('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  })) as { result?: { value?: unknown }; exceptionDetails?: unknown } | undefined
  if (result?.exceptionDetails) throw new Error('cdp_evaluate_failed')
  return result?.result?.value
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** `baseHelpers.normalizeForCompare` ile aynı normalizasyon (main tarafı aynası). */
export function normalizeTextForCompare(value: string): string {
  return value
    .normalize('NFC')
    .replaceAll(/[\u200B-\u200D\uFEFF\u2060]/g, '')
    .replaceAll(/[\s\u00A0]+/g, ' ')
    .trim()
}

function foldEditorPunctuation(value: string): string {
  return value
    .replaceAll(/[\u2018-\u201B]/g, "'")
    .replaceAll(/[\u201C-\u201D]/g, '"')
    .replaceAll('…', '...')
    .replaceAll(/[\u2010-\u2015\u2212]/g, '-')
    .replaceAll(/[\u00A0\u2007\u202F]/g, ' ')
}

function normalizeForEditorFold(value: string): string {
  return normalizeTextForCompare(foldEditorPunctuation(value))
}

type PlacementState = 'verified' | 'partial' | 'ambiguous' | 'unchanged'

interface PlacementVerdict {
  state: PlacementState
  delta: number
}

function classifyPlacement(
  actual: string,
  before: string,
  expectedNormalized: string,
  appendMode: boolean
): PlacementVerdict {
  const delta = actual.length - before.length
  const hasChanged = actual !== before
  const isFullyPresent = actual.includes(expectedNormalized)
  if (appendMode) {
    const beforeIndex = before ? actual.indexOf(before) : 0
    const hasAppended =
      beforeIndex >= 0 && actual.slice(beforeIndex + before.length).includes(expectedNormalized)
    if (hasAppended) return { state: 'verified', delta }
    if (!hasChanged) return { state: isFullyPresent ? 'ambiguous' : 'unchanged', delta }
    return { state: 'partial', delta }
  }
  const hasPreviousGone = !before || !actual.includes(before) || expectedNormalized.includes(before)
  if (isFullyPresent && hasChanged && hasPreviousGone) return { state: 'verified', delta }
  if (!hasChanged) {
    if (actual === expectedNormalized) return { state: 'verified', delta }
    return { state: 'unchanged', delta }
  }
  return { state: 'partial', delta }
}

/** Sıkı karşılaştırma tutmazsa editör katlamasıyla ikinci (yalnız kabul yönünde) geçiş. */
function relaxedPlacement(
  strict: PlacementVerdict,
  actualRaw: string,
  beforeRaw: string,
  expectedRaw: string,
  appendMode: boolean
): PlacementVerdict {
  if (strict.state === 'verified') return strict
  const actual = normalizeForEditorFold(actualRaw)
  const before = normalizeForEditorFold(beforeRaw)
  const expected = normalizeForEditorFold(expectedRaw)
  if (!expected || !actual.includes(expected)) return strict
  const delta = actual.length - before.length
  if (appendMode) {
    const beforeIndex = before ? actual.indexOf(before) : 0
    if (beforeIndex >= 0 && actual.slice(beforeIndex + before.length).includes(expected)) {
      return { state: 'verified', delta }
    }
    return strict
  }
  const hasPreviousGone = !before || !actual.includes(before) || expected.includes(before)
  if (actual !== before && hasPreviousGone) return { state: 'verified', delta }
  if (actual === before && actual === expected) return { state: 'verified', delta }
  return strict
}

interface FieldSnapshot {
  kind: 'field' | 'editable' | 'other'
  variants: string[]
}

const READ_FIELD_EXPRESSION = `(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { kind: 'other', variants: [] };
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return { kind: 'other', variants: [] };
    if (isField) return { kind: 'field', variants: [String(el.value || '')] };
    let inner = '';
    try { inner = typeof el.innerText === 'string' ? el.innerText : (el.textContent || ''); }
    catch (_) { inner = el.textContent || ''; }
    const text = el.textContent || '';
    return { kind: 'editable', variants: inner && inner !== text ? [inner, text] : [text] };
})()`

function prepareFieldExpression(appendMode: boolean): string {
  return `(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { kind: 'other', variants: [] };
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return { kind: 'other', variants: [] };
    try { el.focus(); } catch (_) {}
    const appendMode = ${appendMode ? 'true' : 'false'};
    if (isField) {
      const value = String(el.value || '');
      try {
        if (appendMode) el.setSelectionRange(value.length, value.length);
        else el.setSelectionRange(0, value.length);
      } catch (_) {}
      return { kind: 'field', variants: [value] };
    }
    let inner = '';
    try { inner = typeof el.innerText === 'string' ? el.innerText : (el.textContent || ''); }
    catch (_) { inner = el.textContent || ''; }
    const text = el.textContent || '';
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      if (appendMode) range.collapse(false);
      if (selection) { selection.removeAllRanges(); selection.addRange(range); }
    } catch (_) {}
    return { kind: 'editable', variants: inner && inner !== text ? [inner, text] : [text] };
})()`
}

function toFieldSnapshot(value: unknown): FieldSnapshot {
  if (
    typeof value === 'object' &&
    value !== null &&
    ((value as FieldSnapshot).kind === 'field' ||
      (value as FieldSnapshot).kind === 'editable' ||
      (value as FieldSnapshot).kind === 'other')
  ) {
    const snapshot = value as FieldSnapshot
    return {
      kind: snapshot.kind,
      variants: Array.isArray(snapshot.variants)
        ? snapshot.variants.filter((entry): entry is string => typeof entry === 'string')
        : []
    }
  }
  return { kind: 'other', variants: [] }
}

const TEXT_VERIFY_DELAYS_MS = [0, 50, 120, 250] as const

async function applyTextViaCdpUnlocked(
  request: AiViewCdpTextRequest
): Promise<AiViewCdpTransferResult> {
  const captured = captureGuard(request.viewId)
  if (!captured.ok) return { status: 'not_started', reason: captured.reason }
  const { guard } = captured
  const appendMode = request.append === true

  let session: DebuggerSession
  try {
    session = acquireDebugger(guard.entry.webContents)
  } catch (error) {
    Logger.warn('[AiViewCdp] debugger attach failed:', error)
    return { status: 'unsupported', reason: 'debugger_attach_failed' }
  }

  try {
    if (!isGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    let before: FieldSnapshot
    try {
      before = toFieldSnapshot(await evaluate(session, prepareFieldExpression(appendMode)))
    } catch {
      return { status: 'not_started', reason: 'composer_probe_failed' }
    }
    if (before.kind === 'other') {
      return { status: 'not_started', reason: 'composer_not_focused' }
    }
    if (!isGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    const beforePrimary = before.variants[0] ?? ''
    const payload =
      appendMode && beforePrimary.trim().length > 0 ? `\n\n${request.text}` : request.text

    let hasInsertAttempted = false
    let hasInsertFailed = false
    try {
      hasInsertAttempted = true
      await session.debugger.sendCommand('Input.insertText', { text: payload })
    } catch (error) {
      hasInsertFailed = true
      Logger.warn('[AiViewCdp] Input.insertText failed:', error)
    }

    // Yerleşme kanıtı aynı kilit altında aranır. Belge değiştiyse okuma yeni
    // belgeye aittir ve kanıt sayılmaz: sonuç belirsiz kalır.
    let verdict: PlacementVerdict | null = null
    let hasDocumentChanged = false
    for (const delayMs of TEXT_VERIFY_DELAYS_MS) {
      if (delayMs > 0) await sleep(delayMs)
      if (!isGuardCurrent(guard) || session.wasDetached) {
        hasDocumentChanged = true
        break
      }
      let current: FieldSnapshot
      try {
        current = toFieldSnapshot(await evaluate(session, READ_FIELD_EXPRESSION))
      } catch {
        continue
      }
      if (current.kind === 'other') continue
      const expectedNormalized = normalizeTextForCompare(request.text)
      let best: PlacementVerdict | null = null
      const rank: Record<PlacementState, number> = {
        unchanged: 0,
        ambiguous: 1,
        partial: 2,
        verified: 3
      }
      for (let index = 0; index < current.variants.length; index++) {
        const actualRaw = current.variants[index] ?? ''
        const beforeRaw = before.variants[index] ?? beforePrimary
        const actual = normalizeTextForCompare(actualRaw)
        const beforeNormalized = normalizeTextForCompare(beforeRaw)
        const strict = classifyPlacement(actual, beforeNormalized, expectedNormalized, appendMode)
        const relaxed = relaxedPlacement(strict, actualRaw, beforeRaw, request.text, appendMode)
        const candidate = relaxed.state === 'verified' ? relaxed : strict
        if (candidate.state === 'verified') {
          best = candidate
          break
        }
        if (!best || rank[candidate.state] > rank[best.state]) best = candidate
      }
      verdict = best
      if (verdict?.state === 'verified') break
      if (verdict?.state === 'partial') {
        // Kısa teyit penceresi: editörün son durumu gecikebilir.
        await sleep(80)
        continue
      }
    }

    if (hasDocumentChanged) {
      return {
        status: 'uncertain',
        verifyResult: verdict?.state ?? null,
        verifyDelta: verdict?.delta ?? null,
        reason: 'document_changed_during_transfer'
      }
    }
    if (verdict?.state === 'verified') {
      return { status: 'applied', verifyResult: 'verified', verifyDelta: verdict.delta }
    }
    if (verdict?.state === 'partial') {
      return { status: 'partial', verifyResult: 'partial', verifyDelta: verdict.delta }
    }
    if (verdict?.state === 'unchanged' && !hasInsertFailed) {
      // Alan hiç değişmedi: hedefe hiçbir şey uygulanmadı, fallback güvenlidir.
      return {
        status: 'not_started',
        verifyResult: 'unchanged',
        verifyDelta: verdict.delta,
        reason: 'insert_not_applied'
      }
    }
    if (verdict?.state === 'ambiguous') {
      return {
        status: 'uncertain',
        verifyResult: 'ambiguous',
        verifyDelta: verdict.delta,
        reason: 'placement_ambiguous'
      }
    }
    // Komut hata verdi ya da okuma hiç kanıt üretemedi ve deneme yapıldı.
    return {
      status: hasInsertAttempted ? 'uncertain' : 'not_started',
      verifyResult: verdict?.state ?? null,
      verifyDelta: verdict?.delta ?? null,
      reason: hasInsertFailed ? 'insert_command_failed' : 'verify_unavailable'
    }
  } finally {
    session.dispose()
  }
}

export function applyTextViaCdp(request: AiViewCdpTextRequest): Promise<AiViewCdpTransferResult> {
  return enqueueForView(request.viewId, () => applyTextViaCdpUnlocked(request))
}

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

async function deleteLease(lease: UploadLease): Promise<void> {
  if (lease.deleteTimer) {
    clearTimeout(lease.deleteTimer)
    lease.deleteTimer = null
  }
  uploads.delete(lease.token)
  await rm(lease.directory, { recursive: true, force: true }).catch((error) => {
    Logger.warn('[AiViewCdp] temp upload cleanup failed:', error)
  })
}

function scheduleLeaseDeletion(lease: UploadLease, delayMs: number): void {
  if (lease.deleteTimer) clearTimeout(lease.deleteTimer)
  lease.deleteTimer = setTimeout(
    () => {
      void deleteLease(lease)
    },
    Math.max(0, delayMs)
  )
  lease.deleteTimer.unref?.()
}

function registerUploadLease(viewId: string, filePath: string, directory: string): UploadLease {
  const lease: UploadLease = {
    token: randomUUID(),
    viewId,
    filePath,
    directory,
    createdAt: Date.now(),
    deleteTimer: null
  }
  uploads.set(lease.token, lease)
  // Kira hiç bırakılmasa bile en geç TTL'de silinir (garantili temizlik).
  scheduleLeaseDeletion(lease, CDP_UPLOAD_TTL_MS)
  return lease
}

/**
 * Kira bırakımı: dosya hemen silinmez. Site arka planda okuyabilir; erken
 * silme gönderimi bozardı. En az yaşam süresi dolduysa şimdi, dolmadıysa
 * dolacağı anda silinir. View yok olduğunda `cleanupCdpUploadsForView`
 * beklemeden siler çünkü okuyucu artık yoktur.
 */
export function releaseCdpUpload(uploadToken: string): boolean {
  const lease = uploads.get(uploadToken)
  if (!lease) return false
  const elapsedMs = Date.now() - lease.createdAt
  scheduleLeaseDeletion(lease, Math.max(0, CDP_UPLOAD_MIN_LIFETIME_MS - elapsedMs))
  return true
}

export function cleanupCdpUploadsForView(viewId: string): void {
  // `deleteLease` eşzamanlı kısmı kaydı sildiği için canlı yineleme güvenlidir.
  for (const lease of uploads.values()) {
    if (lease.viewId === viewId) void deleteLease(lease)
  }
}

export function cleanupAllCdpUploads(): void {
  for (const lease of uploads.values()) void deleteLease(lease)
}

const COMPOSER_CONTAINER_SELECTORS =
  '[data-composer-body], [data-composer-input], [data-composer-layout], [data-composer-footer], [data-testid*="composer" i], [data-testid*="prompt" i], [class*="composer" i], form, [role="form"]'

/**
 * Dosya girişini bulur, etiketler ve değişiklik sayacı kurar. Siteye özel
 * seçici yoktur: kabul özniteliği görsel kabul eden, etkin olmayan ve
 * composer kabuğuna (yoksa belgeye) en yakın girdi puanlanır.
 */
function probeFileInputExpression(probeToken: string): string {
  return `(() => {
    const PROBE_KEY = '__quizlabCdpProbe_${probeToken}';
    const TAG_ATTR = 'data-quizlab-cdp-file';
    const containers = ${JSON.stringify(COMPOSER_CONTAINER_SELECTORS)};
    const active = document.activeElement;
    const activeContainer = (() => {
      if (!active || !active.closest) return null;
      try { return active.closest(containers); } catch (_) { return null; }
    })();
    const composerOf = (el) => {
      if (!el || !el.closest) return null;
      try { return el.closest(containers); } catch (_) { return null; }
    };
    const acceptsImage = (input) => {
      const accept = (input.getAttribute('accept') || '').toLowerCase();
      if (!accept) return true;
      const tokens = accept.split(',').map((t) => t.trim()).filter(Boolean);
      return tokens.some((t) =>
        t === 'image/*' || t === '*/*' || t.startsWith('image/')
        || /\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/.test(t));
    };
    const candidates = Array.from(document.querySelectorAll('input[type="file"]'))
      .filter((el) => !el.disabled && acceptsImage(el));
    let chosen = null;
    let bestScore = -1;
    for (const el of candidates) {
      let score = 0;
      const container = composerOf(el);
      if (container && activeContainer && container === activeContainer) score += 50;
      else if (container) score += 25;
      if (active && el.form && active.form && el.form === active.form) score += 40;
      const accept = (el.getAttribute('accept') || '').toLowerCase();
      if (accept.includes('image')) score += 10;
      if (el.multiple) score += 2;
      if (score > bestScore) { bestScore = score; chosen = el; }
    }
    if (!chosen) return { found: false };
    chosen.setAttribute(TAG_ATTR, '${probeToken}');
    const container = composerOf(chosen) || chosen.closest('body') || document.body;
    const previewBaseline = container ? container.querySelectorAll('img').length : 0;
    const probe = { change: 0, input: 0, filesAtChange: 0, previewBaseline, handler: null };
    const handler = () => {
      probe.change += 1;
      try { probe.filesAtChange = probe.filesAtChange || chosen.files.length; } catch (_) {}
    };
    probe.handler = handler;
    window[PROBE_KEY] = probe;
    chosen.addEventListener('change', handler);
    return { found: true, previewBaseline, candidateCount: candidates.length };
})()`
}

function probeStateExpression(probeToken: string): string {
  return `(() => {
    const probe = window['__quizlabCdpProbe_${probeToken}'];
    const el = document.querySelector('input[type="file"][data-quizlab-cdp-file="${probeToken}"]');
    if (!probe || !el) return { ready: false, change: 0, input: 0, files: 0, previews: 0 };
    let previews = probe.previewBaseline;
    try {
      const container = el.closest(${JSON.stringify(COMPOSER_CONTAINER_SELECTORS)}) || document.body;
      previews = container ? container.querySelectorAll('img').length : 0;
    } catch (_) {}
    let files = 0;
    try { files = el.files ? el.files.length : 0; } catch (_) {}
    return {
      ready: true,
      change: probe.change,
      input: probe.input,
      files: Math.max(files, probe.filesAtChange || 0),
      previews
    };
})()`
}

function cleanupProbeExpression(probeToken: string): string {
  return `(() => {
    const probe = window['__quizlabCdpProbe_${probeToken}'];
    const el = document.querySelector('input[type="file"][data-quizlab-cdp-file="${probeToken}"]');
    if (el) {
      try { el.removeAttribute('data-quizlab-cdp-file'); } catch (_) {}
      if (probe && probe.handler) {
        try { el.removeEventListener('change', probe.handler); } catch (_) {}
      }
    }
    try { delete window['__quizlabCdpProbe_${probeToken}']; } catch (_) {}
    return true;
})()`
}

const IMAGE_VERIFY_POLLS = 20
const IMAGE_VERIFY_INTERVAL_MS = 100

async function applyImageViaCdpUnlocked(
  request: AiViewCdpImageRequest
): Promise<AiViewCdpTransferResult> {
  const decoded = decodeImageDataUrl(request.imageDataUrl)
  if (!decoded) return { status: 'unsupported', reason: 'invalid_image' }

  const captured = captureGuard(request.viewId)
  if (!captured.ok) return { status: 'not_started', reason: captured.reason }
  const { guard } = captured

  let session: DebuggerSession
  try {
    session = acquireDebugger(guard.entry.webContents)
  } catch (error) {
    Logger.warn('[AiViewCdp] debugger attach failed:', error)
    return { status: 'unsupported', reason: 'debugger_attach_failed' }
  }

  const probeToken = randomUUID().replaceAll('-', '')
  let directory: string | null = null
  let filePath: string | null = null
  let lease: UploadLease | null = null
  let hasSetAttempted = false

  try {
    if (!isGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    await session.debugger.sendCommand('DOM.enable', {})
    let probe: { found?: boolean; previewBaseline?: number } = {}
    try {
      probe = (await evaluate(session, probeFileInputExpression(probeToken))) as typeof probe
    } catch {
      return { status: 'not_started', reason: 'file_input_probe_failed' }
    }
    if (!probe?.found) {
      return { status: 'not_started', reason: 'file_input_not_found' }
    }

    try {
      const documentResult = (await session.debugger.sendCommand('DOM.getDocument', {
        depth: 1
      })) as { root?: { nodeId?: number } } | undefined
      const rootNodeId = documentResult?.root?.nodeId
      if (typeof rootNodeId !== 'number') throw new Error('cdp_document_missing')
      const selectorResult = (await session.debugger.sendCommand('DOM.querySelector', {
        nodeId: rootNodeId,
        selector: `input[type="file"][data-quizlab-cdp-file="${probeToken}"]`
      })) as { nodeId?: number } | undefined
      if (typeof selectorResult?.nodeId !== 'number' || selectorResult.nodeId === 0) {
        return { status: 'not_started', reason: 'file_input_node_missing' }
      }

      if (!isGuardCurrent(guard) || session.wasDetached) {
        return { status: 'not_started', reason: 'document_changed' }
      }

      directory = join(tmpdir(), 'quizlab-cdp-uploads', randomUUID())
      filePath = join(directory, `image.${MIME_TO_EXTENSION[decoded.mimeType] ?? 'bin'}`)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await writeFile(filePath, decoded.bytes, { mode: 0o600 })

      hasSetAttempted = true
      await session.debugger.sendCommand('DOM.setFileInputFiles', {
        files: [filePath],
        nodeId: selectorResult.nodeId
      })
    } catch (error) {
      Logger.warn('[AiViewCdp] DOM.setFileInputFiles failed:', error)
      if (!hasSetAttempted) {
        return { status: 'not_started', reason: 'file_input_setup_failed' }
      }
      return { status: 'uncertain', reason: 'set_files_command_failed' }
    }

    let hasEvidence = false
    let hasDocumentChanged = false
    for (let poll = 0; poll < IMAGE_VERIFY_POLLS; poll++) {
      if (poll > 0) await sleep(IMAGE_VERIFY_INTERVAL_MS)
      if (!isGuardCurrent(guard) || session.wasDetached) {
        hasDocumentChanged = true
        break
      }
      try {
        const state = (await evaluate(session, probeStateExpression(probeToken))) as
          { ready?: boolean; change?: number; files?: number; previews?: number } | undefined
        if (state?.ready && ((state.change ?? 0) > 0 || (state.files ?? 0) > 0)) {
          hasEvidence = true
          break
        }
        if (
          state?.ready &&
          typeof probe.previewBaseline === 'number' &&
          (state.previews ?? 0) > probe.previewBaseline
        ) {
          hasEvidence = true
          break
        }
      } catch {
        // Okuma yarışı: bir sonraki turda yeniden denenir.
      }
    }

    if (filePath && directory) {
      lease = registerUploadLease(request.viewId, filePath, directory)
      filePath = null
      directory = null
    }

    if (hasDocumentChanged) {
      return {
        status: 'uncertain',
        ...(lease ? { uploadToken: lease.token } : {}),
        reason: 'document_changed_during_transfer'
      }
    }
    if (hasEvidence) {
      return {
        status: 'applied',
        verifyResult: 'verified',
        ...(lease ? { uploadToken: lease.token } : {})
      }
    }
    return {
      status: 'uncertain',
      verifyResult: 'unverified',
      ...(lease ? { uploadToken: lease.token } : {}),
      reason: 'upload_not_observed'
    }
  } finally {
    try {
      await evaluate(session, cleanupProbeExpression(probeToken))
    } catch {
      // Belge değiştiyse prob zaten yok olmuştur; temizlik en iyi çabadır.
    }
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
    session.dispose()
  }
}

export function applyImageViaCdp(request: AiViewCdpImageRequest): Promise<AiViewCdpTransferResult> {
  return enqueueForView(request.viewId, () => applyImageViaCdpUnlocked(request))
}
