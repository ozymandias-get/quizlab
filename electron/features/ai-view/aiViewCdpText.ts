import type { AiViewCdpTextRequest, AiViewCdpTransferResult } from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import {
  acquireCdpDebugger,
  captureDocumentGuard,
  type CdpDebuggerSession,
  CdpSessionUnverifiedError,
  cdpSleep,
  enqueueCdpForView,
  isDocumentGuardCurrent
} from './aiViewCdpSession.js'

/**
 * CDP metin aktarımı (`Input.insertText`).
 *
 * Hedef yalnızca kimlik etiketli composer öğesidir (`composerToken`): odak
 * betiği Sihirli Seçici ile çözdüğü öğeyi etiketler, bu modül her okumada
 * aynı öğeyi bulur. Öğe yenilenmişse ya da odak başka yere gitmişse işlem
 * `not_started` döner; asla rastgele bir `activeElement`'e yazılmaz.
 * Token verilmeyen doğrudan çağrılarda eski `activeElement` davranışı korunur.
 *
 * Yerleşme kanıtı, DOM yolundaki `verifyTextPlacement` ile aynı
 * sınıflandırmayı kullanır: tam içerik + taslak korunumu.
 */

export const CDP_COMPOSER_TAG_ATTRIBUTE = 'data-quizlab-cdp-composer'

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
  /** Kalıcı düğüm kimliği; okumalar aynı düğüme pinlenir (klon karışmaz). */
  nodeId: string | null
}

function resolveFieldExpression(
  composerToken: string | undefined,
  composerNodeId?: string | null
): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  const nodeLiteral = composerNodeId ? JSON.stringify(composerNodeId) : 'null'
  return `(() => {
    const token = ${tokenLiteral};
    const expectedNodeId = ${nodeLiteral};
    let el = null;
    if (expectedNodeId) {
      el = document.querySelector('[data-quizlab-cdp-node="' + expectedNodeId + '"]');
      if (el && token && el.getAttribute('${CDP_COMPOSER_TAG_ATTRIBUTE}') !== token) el = null;
    } else if (token) {
      el = document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]');
    } else {
      el = document.activeElement;
    }
    if (!el || !el.isConnected || el === document.body) return { kind: 'other', variants: [], nodeId: null };
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return { kind: 'other', variants: [], nodeId: null };
    const nodeId = el.getAttribute('data-quizlab-cdp-node');
    if (isField) return { kind: 'field', variants: [String(el.value || '')], nodeId };
    let inner = '';
    try { inner = typeof el.innerText === 'string' ? el.innerText : (el.textContent || ''); }
    catch (_) { inner = el.textContent || ''; }
    const text = el.textContent || '';
    return { kind: 'editable', variants: inner && inner !== text ? [inner, text] : [text], nodeId };
})()`
}

function prepareFieldExpression(appendMode: boolean, composerToken: string | undefined): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  return `(() => {
    const token = ${tokenLiteral};
    const el = token
      ? document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]')
      : document.activeElement;
    if (!el || !el.isConnected || el === document.body) return { kind: 'other', variants: [], nodeId: null };
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return { kind: 'other', variants: [], nodeId: null };
    try { el.focus(); } catch (_) {}
    const appendMode = ${appendMode ? 'true' : 'false'};
    const nodeId = el.getAttribute('data-quizlab-cdp-node');
    if (isField) {
      const value = String(el.value || '');
      try {
        if (appendMode) el.setSelectionRange(value.length, value.length);
        else el.setSelectionRange(0, value.length);
      } catch (_) {}
      return { kind: 'field', variants: [value], nodeId };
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
    return { kind: 'editable', variants: inner && inner !== text ? [inner, text] : [text], nodeId };
})()`
}

/**
 * Ekleme anında doğru composer'ın gerçekten odakta olduğunu doğrular.
 * `Input.insertText` hedef öğe almaz; odaklı öğeye yazar. Kontrol ile komut
 * arasındaki pencere milisaniyeler mertebesindedir ve sonrasındaki yanlış
 * hedef taraması artığı kapatır.
 */
function focusCheckExpression(
  composerToken: string | undefined,
  composerNodeId?: string | null
): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  const nodeLiteral = composerNodeId ? JSON.stringify(composerNodeId) : 'null'
  return `(() => {
    const __quizlabFocusCheck = true;
    void __quizlabFocusCheck;
    const token = ${tokenLiteral};
    const expectedNodeId = ${nodeLiteral};
    let el = null;
    if (expectedNodeId) {
      el = document.querySelector('[data-quizlab-cdp-node="' + expectedNodeId + '"]');
      if (el && token && el.getAttribute('${CDP_COMPOSER_TAG_ATTRIBUTE}') !== token) el = null;
    } else if (token) {
      el = document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]');
    } else {
      el = document.activeElement;
    }
    return { focused: Boolean(el && el.isConnected && el === document.activeElement) };
})()`
}

async function evaluateFocusMoved(
  session: CdpDebuggerSession,
  composerToken: string | undefined,
  composerNodeId: string | null
): Promise<boolean> {
  try {
    const focusState = (await session.evaluate(
      focusCheckExpression(composerToken, composerNodeId)
    )) as { focused?: unknown } | undefined
    return focusState?.focused !== true
  } catch {
    return true
  }
}

/**
 * Metnin yanlışlıkla başka bir alana yazılıp yazılmadığını tarar. Yalnızca
 * token'lı modda anlamlıdır; tokensuz modda aktif öğe hedef sayılır.
 */
function payloadElsewhereExpression(
  composerToken: string | undefined,
  composerNodeId: string | null,
  payload: string
): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  const nodeLiteral = composerNodeId ? JSON.stringify(composerNodeId) : 'null'
  return `(() => {
    const __quizlabPayloadScan = true;
    void __quizlabPayloadScan;
    const normalize = (value) => String(value || '')
      .normalize('NFC')
      .replace(/[\\u200B-\\u200D\\uFEFF\\u2060]/g, '')
      .replace(/[\\s\\u00A0]+/g, ' ')
      .trim();
    const needle = normalize(${JSON.stringify(payload)});
    if (!needle) return { elsewhere: false };
    const token = ${tokenLiteral};
    const expectedNodeId = ${nodeLiteral};
    let tokenEl = null;
    if (expectedNodeId) {
      tokenEl = document.querySelector('[data-quizlab-cdp-node="' + expectedNodeId + '"]');
      if (tokenEl && token && tokenEl.getAttribute('${CDP_COMPOSER_TAG_ATTRIBUTE}') !== token) tokenEl = null;
    } else if (token) {
      tokenEl = document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]');
    }
    const activeNow = document.activeElement;
    const candidates = [];
    const collect = (root) => {
      root.querySelectorAll('textarea, input, [contenteditable="true"], [role="textbox"]')
        .forEach((el) => { if (candidates.length < 500) candidates.push(el); });
      root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) collect(el.shadowRoot); });
    };
    collect(document);
    let scanned = 0;
    for (const el of candidates) {
      if (el === tokenEl) continue;
      if (!tokenEl && el === activeNow) continue;
      if (++scanned > 200) break;
      let text = '';
      try {
        text = 'value' in el ? String(el.value || '') : (el.innerText || el.textContent || '');
      } catch (_) { continue; }
      if (normalize(text).includes(needle)) return { elsewhere: true };
    }
    return { elsewhere: false };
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
        : [],
      nodeId: typeof snapshot.nodeId === 'string' ? snapshot.nodeId : null
    }
  }
  return { kind: 'other', variants: [], nodeId: null }
}

const PLACEMENT_STATE_RANK: Record<PlacementState, number> = {
  unchanged: 0,
  ambiguous: 1,
  partial: 2,
  verified: 3
}

function classifyFieldSnapshot(
  current: FieldSnapshot,
  before: FieldSnapshot,
  text: string,
  appendMode: boolean
): PlacementVerdict | null {
  if (current.kind === 'other') return null
  const expectedNormalized = normalizeTextForCompare(text)
  const beforePrimary = before.variants[0] ?? ''
  let best: PlacementVerdict | null = null
  for (let index = 0; index < current.variants.length; index++) {
    const actualRaw = current.variants[index] ?? ''
    const beforeRaw = before.variants[index] ?? beforePrimary
    const actual = normalizeTextForCompare(actualRaw)
    const beforeNormalized = normalizeTextForCompare(beforeRaw)
    const strict = classifyPlacement(actual, beforeNormalized, expectedNormalized, appendMode)
    const relaxed = relaxedPlacement(strict, actualRaw, beforeRaw, text, appendMode)
    const candidate = relaxed.state === 'verified' ? relaxed : strict
    if (candidate.state === 'verified') return candidate
    if (!best || PLACEMENT_STATE_RANK[candidate.state] > PLACEMENT_STATE_RANK[best.state]) {
      best = candidate
    }
  }
  return best
}

async function cleanupComposerTag(
  session: CdpDebuggerSession,
  composerToken: string | undefined
): Promise<void> {
  if (!composerToken) return
  try {
    await session.evaluate(
      `(() => {
        const el = document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="${composerToken}"]');
        if (el) el.removeAttribute('${CDP_COMPOSER_TAG_ATTRIBUTE}');
        return true;
      })()`
    )
  } catch {
    // Belge değiştiyse etiket zaten yok olmuştur; temizlik en iyi çabadır.
  }
}

const TEXT_VERIFY_DELAYS_MS = [0, 50, 120, 250] as const

async function applyTextViaCdpUnlocked(
  request: AiViewCdpTextRequest
): Promise<AiViewCdpTransferResult> {
  const captured = captureDocumentGuard(request.viewId, request.expectedUrl)
  if (!captured.ok) return { status: 'not_started', reason: captured.reason }
  const { guard } = captured
  const appendMode = request.append === true
  const composerToken = request.composerToken

  let session: CdpDebuggerSession
  try {
    session = acquireCdpDebugger(guard.entry.webContents, request.viewId)
  } catch (error) {
    Logger.warn('[AiViewCdp] debugger attach failed:', error)
    return { status: 'unsupported', reason: 'debugger_attach_failed' }
  }

  try {
    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    let before: FieldSnapshot
    try {
      before = toFieldSnapshot(
        await session.evaluate(prepareFieldExpression(appendMode, composerToken))
      )
    } catch (error) {
      if (error instanceof CdpSessionUnverifiedError) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'composer_probe_failed' }
    }
    if (before.kind === 'other') {
      return {
        status: 'not_started',
        reason: composerToken ? 'composer_token_not_found' : 'composer_not_focused'
      }
    }
    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    const composerNodeId = before.nodeId

    // Ekleme anı kontrolü: odak başka öğedeyse insert hiç denenmez.
    if (await evaluateFocusMoved(session, composerToken, composerNodeId)) {
      return { status: 'not_started', reason: 'focus_moved_before_insert' }
    }

    const beforePrimary = before.variants[0] ?? ''
    const payload =
      appendMode && beforePrimary.trim().length > 0 ? `\n\n${request.text}` : request.text

    let hasInsertAttempted = false
    let hasInsertFailed = false
    try {
      hasInsertAttempted = true
      await session.sendCommand('Input.insertText', { text: payload })
    } catch (error) {
      hasInsertFailed = true
      Logger.warn('[AiViewCdp] Input.insertText failed:', error)
    }

    // Yerleşme kanıtı aynı kilit ve aynı öğe kimliği altında aranır.
    let verdict: PlacementVerdict | null = null
    let hasDocumentChanged = false
    for (const delayMs of TEXT_VERIFY_DELAYS_MS) {
      if (delayMs > 0) await cdpSleep(delayMs)
      if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
        hasDocumentChanged = true
        break
      }
      let current: FieldSnapshot
      try {
        current = toFieldSnapshot(
          await session.evaluate(resolveFieldExpression(composerToken, composerNodeId))
        )
      } catch {
        continue
      }
      verdict = classifyFieldSnapshot(current, before, request.text, appendMode)
      if (verdict?.state === 'verified') break
      if (verdict?.state === 'partial') {
        // Kısa teyit penceresi: editörün son durumu gecikebilir.
        await cdpSleep(80)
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

    // Yanlış hedef taraması: metin başka bir alanda bulunduysa sonuç asla
    // güvenli fallback sayılmaz. Tarama yapılamazsa da `unchanged` kanıtı
    // tek başına fallback açmaz (aşağıda uncertain'a düşürülür).
    let hasElsewhere = false
    let hasScanFailed = false
    if (hasInsertAttempted) {
      try {
        const scan = (await session.evaluate(
          payloadElsewhereExpression(composerToken, composerNodeId, payload)
        )) as { elsewhere?: unknown } | undefined
        if (scan?.elsewhere === true) hasElsewhere = true
        else if (scan?.elsewhere !== false) hasScanFailed = true
      } catch {
        hasScanFailed = true
      }
    }
    if (hasElsewhere) {
      return {
        status: 'uncertain',
        verifyResult: verdict?.state ?? null,
        verifyDelta: verdict?.delta ?? null,
        reason: 'insert_landed_elsewhere'
      }
    }
    if (verdict?.state === 'verified') {
      return { status: 'applied', verifyResult: 'verified', verifyDelta: verdict.delta }
    }
    if (verdict?.state === 'partial') {
      return { status: 'partial', verifyResult: 'partial', verifyDelta: verdict.delta }
    }
    if (verdict?.state === 'unchanged' && !hasInsertFailed) {
      if (hasScanFailed) {
        // Yanlış hedef taranmadan "hiçbir şey olmadı" denemez.
        return {
          status: 'uncertain',
          verifyResult: 'unchanged',
          verifyDelta: verdict.delta,
          reason: 'elsewhere_scan_unavailable'
        }
      }
      // Aktarım sırasında odak taşındıysa yanlış hedef kesin dışlanamaz.
      if (await evaluateFocusMoved(session, composerToken, composerNodeId)) {
        return {
          status: 'uncertain',
          verifyResult: 'unchanged',
          verifyDelta: verdict.delta,
          reason: 'focus_moved_during_transfer'
        }
      }
      // Gecikmeli uygulama kanıtı: editörün geç işlemesi için ek bekleme
      // sonrası aynı düğüm yeniden okunur; o noktada bile değişmediyse
      // fallback güvenlidir.
      await cdpSleep(700)
      if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
        return {
          status: 'uncertain',
          verifyResult: 'unchanged',
          verifyDelta: verdict.delta,
          reason: 'document_changed_during_transfer'
        }
      }
      if (await evaluateFocusMoved(session, composerToken, composerNodeId)) {
        return {
          status: 'uncertain',
          verifyResult: 'unchanged',
          verifyDelta: verdict.delta,
          reason: 'focus_moved_during_transfer'
        }
      }
      let delayedVerdict: PlacementVerdict | null = null
      try {
        const current = toFieldSnapshot(
          await session.evaluate(resolveFieldExpression(composerToken, composerNodeId))
        )
        delayedVerdict = classifyFieldSnapshot(current, before, request.text, appendMode)
      } catch {
        delayedVerdict = null
      }
      if (delayedVerdict?.state === 'verified') {
        return { status: 'applied', verifyResult: 'verified', verifyDelta: delayedVerdict.delta }
      }
      if (delayedVerdict?.state === 'partial') {
        return { status: 'partial', verifyResult: 'partial', verifyDelta: delayedVerdict.delta }
      }
      if (delayedVerdict?.state !== 'unchanged') {
        return {
          status: 'uncertain',
          verifyResult: delayedVerdict?.state ?? null,
          verifyDelta: delayedVerdict?.delta ?? null,
          reason: 'delayed_verify_unavailable'
        }
      }
      // Gecikme sonrası ikinci tarama: geç inen içerik başka alana gittiyse
      // unchanged tek başına fallback kanıtı değildir.
      let hasDelayedElsewhere = false
      let hasDelayedScanFailed = false
      try {
        const scan = (await session.evaluate(
          payloadElsewhereExpression(composerToken, composerNodeId, payload)
        )) as { elsewhere?: unknown } | undefined
        hasDelayedElsewhere = scan?.elsewhere === true
        hasDelayedScanFailed = scan?.elsewhere !== false
      } catch {
        hasDelayedScanFailed = true
      }
      if (hasDelayedElsewhere) {
        return {
          status: 'uncertain',
          verifyResult: 'unchanged',
          verifyDelta: verdict.delta,
          reason: 'insert_landed_elsewhere'
        }
      }
      if (hasDelayedScanFailed) {
        return {
          status: 'uncertain',
          verifyResult: 'unchanged',
          verifyDelta: verdict.delta,
          reason: 'elsewhere_scan_unavailable'
        }
      }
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
    return {
      status: hasInsertAttempted ? 'uncertain' : 'not_started',
      verifyResult: verdict?.state ?? null,
      verifyDelta: verdict?.delta ?? null,
      reason: hasInsertFailed ? 'insert_command_failed' : 'verify_unavailable'
    }
  } finally {
    await cleanupComposerTag(session, composerToken)
    await session.dispose()
  }
}

export function applyTextViaCdp(request: AiViewCdpTextRequest): Promise<AiViewCdpTransferResult> {
  return enqueueCdpForView(request.viewId, () => applyTextViaCdpUnlocked(request))
}
