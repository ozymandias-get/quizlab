import type { AiViewCdpTextRequest, AiViewCdpTransferResult } from '../../../shared/types/aiView.js'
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

/**
 * Tam beklenen içerik: append'te önceki taslak + ayraç + yeni metin,
 * replace'te yalnızca yeni metin. Girdiler normalize edilmiş olduğundan
 * ayraç tek boşluktur (`\n\n` normalize'da tek boşluğa çöker).
 */
function expectedFullContent(before: string, expected: string, appendMode: boolean): string {
  if (!appendMode) return expected
  if (!before) return expected
  if (!expected) return before
  return `${before} ${expected}`
}

function classifyPlacement(
  actual: string,
  before: string,
  expectedNormalized: string,
  appendMode: boolean
): PlacementVerdict {
  const delta = actual.length - before.length
  // Boşluklardan ibaret yükün "uygulandığını" kanıtlayacak içerik yoktur;
  // DOM yolundaki boş-beklenen kapısıyla aynı davranış (`unchanged`).
  if (!expectedNormalized) return { state: 'unchanged', delta }
  // Substring kanıtı kabul edilmez: fazladan ya da yinelenen içerik de
  // "içeriyor" altında verified sayılırdı. Tam içerik birebir eşit olmalı;
  // replace'te alan zaten beklenen metni taşıyorsa değişmemiş olsa da
  // hedef durum sağlanmıştır, append'te eşitlik değişim de gerektirir
  // (beklenen boş değilken tam içerik eskiden uzundur).
  const expectedFull = expectedFullContent(before, expectedNormalized, appendMode)
  if (actual === expectedFull) return { state: 'verified', delta }
  if (actual === before) {
    // Alan hiç değişmedi ve beklenen metin zaten taslağın içindeydi:
    // eklemenin etkisi kanıtlanamaz (`ambiguous`). Aksi hâlde `unchanged`.
    const state = appendMode && before.includes(expectedNormalized) ? 'ambiguous' : 'unchanged'
    return { state, delta }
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
  if (!expected) return strict
  // Katlama da tam içerik eşitliği ister: substring varlığı, fazladan ya da
  // yinelenmiş içeriği gizleyebilirdi.
  const expectedFull = expectedFullContent(before, expected, appendMode)
  if (actual === expectedFull) {
    return { state: 'verified', delta: actual.length - before.length }
  }
  return strict
}

interface FieldSnapshot {
  kind: 'field' | 'editable' | 'other'
  variants: string[]
  /** Kalıcı düğüm kimliği; okumalar aynı düğüme pinlenir (klon karışmaz). */
  nodeId: string | null
  /** Alan hazırlığında gözlenen seçim (yalnızca `field` türünde); odak kontrolü bunu yeniden doğrular. */
  selectionStart: number | null
  selectionEnd: number | null
  /** Contenteditable hazırlığında gözlenen seçim durumu; odak kontrolü bunu yeniden doğrular. */
  editableSelection: 'collapsed-at-end' | 'full' | 'other' | null
}

/**
 * Contenteditable seçim durumunu betik içinde sınıflar. 0 = START_TO_START,
 * 2 = END_TO_END (`Range.compareBoundaryPoints` how sabitleri).
 */
const EDITABLE_SELECTION_STATE_FN = `
    const quizlabEditableSelectionState = (el, appendMode) => {
      try {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) return null;
        const range = selection.getRangeAt(0);
        if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return 'other';
        const contents = document.createRange();
        contents.selectNodeContents(el);
        if (appendMode) {
          const end = document.createRange();
          end.selectNodeContents(el);
          end.collapse(false);
          return range.collapsed && range.compareBoundaryPoints(0, end) === 0
            ? 'collapsed-at-end'
            : 'other';
        }
        return range.compareBoundaryPoints(0, contents) === 0
          && range.compareBoundaryPoints(2, contents) === 0
          ? 'full'
          : 'other';
      } catch (_) { return null; }
    };`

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
    if (isField) return { kind: 'field', variants: [String(el.value || '')], nodeId, selectionStart: null, selectionEnd: null, editableSelection: null };
    let inner = '';
    try { inner = typeof el.innerText === 'string' ? el.innerText : (el.textContent || ''); }
    catch (_) { inner = el.textContent || ''; }
    const text = el.textContent || '';
    return { kind: 'editable', variants: inner && inner !== text ? [inner, text] : [text], nodeId, selectionStart: null, selectionEnd: null, editableSelection: null };
})()`
}

function prepareFieldExpression(appendMode: boolean, composerToken: string | undefined): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  return `(() => {
    const token = ${tokenLiteral};
    const el = token
      ? document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]')
      : document.activeElement;
    if (!el || !el.isConnected || el === document.body) return { kind: 'other', variants: [], nodeId: null, selectionStart: null, selectionEnd: null, editableSelection: null };
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return { kind: 'other', variants: [], nodeId: null, selectionStart: null, selectionEnd: null, editableSelection: null };
    try { el.focus(); } catch (_) {}
    const appendMode = ${appendMode ? 'true' : 'false'};
    ${EDITABLE_SELECTION_STATE_FN}
    const nodeId = el.getAttribute('data-quizlab-cdp-node');
    if (isField) {
      const value = String(el.value || '');
      try {
        if (appendMode) el.setSelectionRange(value.length, value.length);
        else el.setSelectionRange(0, value.length);
      } catch (_) {}
      return {
        kind: 'field',
        variants: [value],
        nodeId,
        selectionStart: typeof el.selectionStart === 'number' ? el.selectionStart : null,
        selectionEnd: typeof el.selectionEnd === 'number' ? el.selectionEnd : null,
        editableSelection: null
      };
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
    return {
      kind: 'editable',
      variants: inner && inner !== text ? [inner, text] : [text],
      nodeId,
      selectionStart: null,
      selectionEnd: null,
      editableSelection: quizlabEditableSelectionState(el, appendMode)
    };
})()`
}

/**
 * Alan hazırlığında gözlenen seçim durumu. Odak kontrolü aynı seçim
 * durumunun hâlâ geçerli olduğunu doğrular: odak aynı öğede kalsa bile
 * seçim/imleç hazırlıktan sonra taşındıysa ekleme yanlış konuma gider.
 * Seçim durumu belirlenemiyorsa (`null`) kontrol yalnızca odağa bakar;
 * yanlış konum sonrasındaki tam-içerik doğrulaması `partial` üretir.
 */
interface FocusExpectation {
  appendMode: boolean
  selectionStart: number | null
  selectionEnd: number | null
  editableSelection: FieldSnapshot['editableSelection']
}

/**
 * Ekleme anında doğru composer'ın gerçekten odakta ve hazırlanan
 * seçimde olduğunu doğrular. `Input.insertText` hedef öğe almaz;
 * odaklı öğeye yazar. Kontrol ile komut arasındaki pencere boyunca
 * odak/seçim yine değişebilir (CDP'nin hedefli insertText'i yoktur);
 * bu kalan yarış, sonrasındaki tam-içerik doğrulaması ve baz-çizgili
 * yanlış-hedef taramasıyla `uncertain`/`partial`a çevrilir — fallback
 * ve submit açılmaz. Yanlış alana yazılmış metin geri alınamaz.
 */
function focusCheckExpression(
  composerToken: string | undefined,
  composerNodeId: string | null | undefined,
  expectation?: FocusExpectation | null
): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  const nodeLiteral = composerNodeId ? JSON.stringify(composerNodeId) : 'null'
  const expectationLiteral = expectation ? JSON.stringify(expectation) : 'null'
  return `(() => {
    const __quizlabFocusCheck = true;
    void __quizlabFocusCheck;
    const token = ${tokenLiteral};
    const expectedNodeId = ${nodeLiteral};
    const expectation = ${expectationLiteral};
    let el = null;
    if (expectedNodeId) {
      el = document.querySelector('[data-quizlab-cdp-node="' + expectedNodeId + '"]');
      if (el && token && el.getAttribute('${CDP_COMPOSER_TAG_ATTRIBUTE}') !== token) el = null;
    } else if (token) {
      el = document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]');
    } else {
      el = document.activeElement;
    }
    const focused = Boolean(el && el.isConnected && el === document.activeElement);
    if (!focused) return { focused, selectionOk: true };
    let selectionOk = true;
    if (expectation) {
      try {
        ${EDITABLE_SELECTION_STATE_FN}
        const tag = el.tagName || '';
        const isField = tag === 'TEXTAREA'
          || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
        if (isField) {
          if (expectation.selectionStart !== null && expectation.selectionStart !== undefined) {
            selectionOk = el.selectionStart === expectation.selectionStart
              && el.selectionEnd === expectation.selectionEnd;
          }
        } else if (expectation.editableSelection === 'collapsed-at-end' || expectation.editableSelection === 'full') {
          selectionOk = quizlabEditableSelectionState(el, expectation.appendMode === true) === expectation.editableSelection;
        }
      } catch (_) { selectionOk = true; }
    }
    return { focused, selectionOk };
})()`
}

async function evaluateFocusMoved(
  session: CdpDebuggerSession,
  composerToken: string | undefined,
  composerNodeId: string | null,
  expectation?: FocusExpectation | null
): Promise<boolean> {
  try {
    const focusState = (await session.evaluate(
      focusCheckExpression(composerToken, composerNodeId, expectation)
    )) as { focused?: unknown; selectionOk?: unknown } | undefined
    return focusState?.focused !== true || focusState?.selectionOk === false
  } catch {
    return true
  }
}

/**
 * Metnin başka alanlarda bulunup bulunmadığını tarar. Aktarım öncesi ve
 * sonrası aynı betikle çağrılır; betik yalnızca alanların kararlı
 * imzalarını ve yükün o alandaki geçiş sayısını döner (alan içerikleri
 * sayfadan çıkmaz). Karşılaştırma main tarafında yapılır: önceden aynı
 * metni taşıyan alan yanlış pozitif üretmez, yükün geçiş sayısı artan
 * alan yanlış hedef sayılır.
 *
 * İmza DOM sırasından bağımsızdır: id/name/placeholder/aria-label/test-id
 * ve etiket türü kullanılır. Araya alan eklenmesi, alan silinmesi ya da
 * sıralama değişmesi iki taramanın eşleşmesini bozmaz. Aynı özniteliklere
 * sahip alanlar tek imzada toplanır (geçiş sayıları toplanır); metin
 * bunların arasında yer değiştirirse toplam değişmediği için bu dar
 * durumda yanlış negatif kalabilir — güvenli yön.
 *
 * Yalnızca token'lı modda anlamlıdır; tokensuz modda aktif öğe hedef
 * sayılır.
 */
function payloadScanExpression(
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
    if (!needle) return { hits: [] };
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
    // Kararlı alan imzası: DOM sırası ve geçici sınıf adları dışarıda.
    const fieldKey = (el) => {
      const tag = el.tagName || '';
      const type = tag === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
      const read = (name) => (el.getAttribute(name) || '').slice(0, 120);
      let dataId = '';
      try { dataId = String(el.dataset && (el.dataset.testid || el.dataset.testId) || '').slice(0, 120); } catch (_) {}
      return [tag, type, read('id'), read('name'), read('placeholder'),
        read('aria-label'), read('role'), dataId].join('\\u0001').slice(0, 480);
    };
    const candidates = [];
    const collect = (root) => {
      root.querySelectorAll('textarea, input, [contenteditable="true"], [role="textbox"]')
        .forEach((el) => { if (candidates.length < 500) candidates.push(el); });
      root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) collect(el.shadowRoot); });
    };
    collect(document);
    const totals = new Map();
    let scanned = 0;
    for (const el of candidates) {
      if (el === tokenEl) continue;
      if (!tokenEl && el === activeNow) continue;
      if (++scanned > 200) break;
      let text = '';
      try {
        text = 'value' in el ? String(el.value || '') : (el.innerText || el.textContent || '');
      } catch (_) { continue; }
      const haystack = normalize(text);
      if (!haystack.includes(needle)) continue;
      let count = 0;
      let from = 0;
      while (from <= haystack.length - needle.length) {
        const at = haystack.indexOf(needle, from);
        if (at < 0) break;
        count += 1;
        from = at + Math.max(1, needle.length);
      }
      if (count > 0) {
        const key = fieldKey(el);
        totals.set(key, (totals.get(key) || 0) + count);
      }
    }
    const hits = [];
    totals.forEach((count, key) => hits.push({ key, count }));
    return { hits };
})()`
}

/**
 * Tarama kanıtını alan imzası → geçiş sayısı eşlemesine çevirir; bozuk
 * kanıt `null` (tarama yapılamadı) sayılır. Sayfa verisi güvenilmez
 * girdidir: anahtar uzunluğu ve sayı aralığı sınırlandırılır.
 */
function toPayloadHitCounts(value: unknown): Map<string, number> | null {
  if (typeof value !== 'object' || value === null) return null
  const hits = (value as { hits?: unknown }).hits
  if (!Array.isArray(hits) || hits.length > 500) return null
  const counts = new Map<string, number>()
  for (const hit of hits) {
    if (typeof hit !== 'object' || hit === null) return null
    const key = (hit as { key?: unknown }).key
    const count = (hit as { count?: unknown }).count
    if (
      typeof key !== 'string' ||
      key.length === 0 ||
      key.length > 480 ||
      typeof count !== 'number' ||
      !Number.isFinite(count) ||
      count <= 0
    ) {
      return null
    }
    counts.set(key, (counts.get(key) ?? 0) + Math.round(count))
  }
  return counts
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
    const toSelection = (entry: unknown): number | null =>
      typeof entry === 'number' && Number.isFinite(entry) ? Math.round(entry) : null
    return {
      kind: snapshot.kind,
      variants: Array.isArray(snapshot.variants)
        ? snapshot.variants.filter((entry): entry is string => typeof entry === 'string')
        : [],
      nodeId: typeof snapshot.nodeId === 'string' ? snapshot.nodeId : null,
      selectionStart: toSelection(snapshot.selectionStart),
      selectionEnd: toSelection(snapshot.selectionEnd),
      editableSelection:
        snapshot.editableSelection === 'collapsed-at-end' ||
        snapshot.editableSelection === 'full' ||
        snapshot.editableSelection === 'other'
          ? snapshot.editableSelection
          : null
    }
  }
  return {
    kind: 'other',
    variants: [],
    nodeId: null,
    selectionStart: null,
    selectionEnd: null,
    editableSelection: null
  }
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
    // Önceki bir işlemden kalan çözümlenmemiş timeout: hiçbir mutasyon yok.
    if (isSessionUnverified(request.viewId)) {
      return { status: 'uncertain', reason: 'session_unverified' }
    }
    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    let before: FieldSnapshot
    try {
      // Odak/seçim yazdığı için mutasyon sayılır; karantinada çalışmaz.
      before = toFieldSnapshot(
        await session.evaluateMutating(prepareFieldExpression(appendMode, composerToken))
      )
    } catch (error) {
      // İlk komut timeout'u da karantina sayılır (instanceof'a güvenilmez).
      if (isSessionUnverified(request.viewId, error)) {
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
    const focusExpectation: FocusExpectation = {
      appendMode,
      selectionStart: before.selectionStart,
      selectionEnd: before.selectionEnd,
      editableSelection: before.editableSelection
    }

    // Ekleme anı kontrolü: odak başka öğedeyse ya da hazırlanan seçim
    // taşınmışsa insert hiç denenmez. Okuma timeout'a uğradıysa oturum
    // doğrulanamaz; fallback açılmaz.
    if (await evaluateFocusMoved(session, composerToken, composerNodeId, focusExpectation)) {
      if (isSessionUnverified(request.viewId)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'focus_moved_before_insert' }
    }

    const beforePrimary = before.variants[0] ?? ''
    const payload =
      appendMode && beforePrimary.trim().length > 0 ? `\n\n${request.text}` : request.text

    // Yanlış-hedef taramasının baz çizgisi: aktarım öncesi hangi alanların
    // yükü zaten taşıdığı sayısal olarak kaydedilir. Betik alan
    // içeriklerini main'e taşımaz; yalnızca alan imzası + geçiş sayısı döner.
    // Tarama yapılamazsa baz çizgisi yoktur ve sonrasındaki her bulgu
    // muhafazakâr biçimde yanlış hedef sayılır.
    let baselinePayloadHits: Map<string, number> | null = null
    try {
      baselinePayloadHits = toPayloadHitCounts(
        await session.evaluate(payloadScanExpression(composerToken, composerNodeId, payload))
      )
    } catch {
      baselinePayloadHits = null
    }

    // Baz çizgi taraması odak/seçim penceresini genişletti; insert öncesi
    // son kontrol aynı seçim beklentisiyle yeniden yapılır.
    if (await evaluateFocusMoved(session, composerToken, composerNodeId, focusExpectation)) {
      if (isSessionUnverified(request.viewId)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'focus_moved_before_insert' }
    }
    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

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

    // Yanlış hedef taraması: yük başka bir alanda baz çizgisine göre
    // arttıysa sonuç asla güvenli fallback sayılmaz. Önceden aynı metni
    // taşıyan alan (geçiş sayısı artmadıysa) yanlış pozitif üretmez.
    let hasElsewhere = false
    if (hasInsertAttempted) {
      try {
        const postHits = toPayloadHitCounts(
          await session.evaluate(payloadScanExpression(composerToken, composerNodeId, payload))
        )
        if (postHits) {
          // İmza bazlı karşılaştırma: aynı alan DOM sırası değişse de aynı
          // imzayı taşır; önceden var olan metin yanlış pozitif üretmez.
          hasElsewhere = [...postHits].some(
            ([key, count]) => count > (baselinePayloadHits?.get(key) ?? 0)
          )
        }
      } catch {
        // Tarama yapılamadı; aşağıdaki unchanged dalı zaten güvenli değildir.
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
    // Oturum doğrulanamaz durumdaysa (timeout) "applied" raporlanmaz: submit
    // ve fallback kararı bu görünümde güvenli değildir.
    if (isSessionUnverified(request.viewId)) {
      return {
        status: 'uncertain',
        verifyResult: verdict?.state ?? null,
        verifyDelta: verdict?.delta ?? null,
        reason: 'session_unverified'
      }
    }
    if (verdict?.state === 'verified') {
      return { status: 'applied', verifyResult: 'verified', verifyDelta: verdict.delta }
    }
    if (verdict?.state === 'partial') {
      return { status: 'partial', verifyResult: 'partial', verifyDelta: verdict.delta }
    }
    if (verdict?.state === 'unchanged') {
      // Ekleme denendi ve alan değişmedi. Bu, "hiçbir şey uygulanmadı"nın
      // kesin kanıtı değildir: gecikmeli uygulama, klon düğüm ya da kayıp
      // yanıt aynı görüntüyü üretebilir. Fallback ve submit açılmaz.
      return {
        status: 'uncertain',
        verifyResult: 'unchanged',
        verifyDelta: verdict.delta,
        reason: hasInsertFailed ? 'insert_command_failed' : 'insert_outcome_unverified'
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
    if (!session.wasDetached && !isSessionUnverified(request.viewId)) {
      await cleanupComposerTag(session, composerToken)
    }
    await session.dispose()
  }
}

export function applyTextViaCdp(request: AiViewCdpTextRequest): Promise<AiViewCdpTransferResult> {
  return enqueueCdpForView(request.viewId, () => applyTextViaCdpUnlocked(request))
}
