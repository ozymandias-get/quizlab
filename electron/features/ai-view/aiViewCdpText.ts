import type { AiViewCdpTextRequest, AiViewCdpTransferResult } from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import {
  acquireCdpDebugger,
  captureDocumentGuard,
  type CdpDebuggerSession,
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
}

function resolveFieldExpression(composerToken: string | undefined): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  return `(() => {
    const token = ${tokenLiteral};
    const el = token
      ? document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]')
      : document.activeElement;
    if (!el || !el.isConnected || el === document.body) return { kind: 'other', variants: [] };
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
}

function prepareFieldExpression(appendMode: boolean, composerToken: string | undefined): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  return `(() => {
    const token = ${tokenLiteral};
    const el = token
      ? document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]')
      : document.activeElement;
    if (!el || !el.isConnected || el === document.body) return { kind: 'other', variants: [] };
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
  const captured = captureDocumentGuard(request.viewId)
  if (!captured.ok) return { status: 'not_started', reason: captured.reason }
  const { guard } = captured
  const appendMode = request.append === true
  const composerToken = request.composerToken

  let session: CdpDebuggerSession
  try {
    session = acquireCdpDebugger(guard.entry.webContents)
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
    } catch {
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
        current = toFieldSnapshot(await session.evaluate(resolveFieldExpression(composerToken)))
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
    return {
      status: hasInsertAttempted ? 'uncertain' : 'not_started',
      verifyResult: verdict?.state ?? null,
      verifyDelta: verdict?.delta ?? null,
      reason: hasInsertFailed ? 'insert_command_failed' : 'verify_unavailable'
    }
  } finally {
    await cleanupComposerTag(session, composerToken)
    session.dispose()
  }
}

export function applyTextViaCdp(request: AiViewCdpTextRequest): Promise<AiViewCdpTransferResult> {
  return enqueueCdpForView(request.viewId, () => applyTextViaCdpUnlocked(request))
}
