import { CDP_COMPOSER_TAG_ATTRIBUTE } from '../../../shared/constants/composerSelectors.js'

/**
 * Sayfa içinde çalıştırılan CDP metin/composer DOM ifade üreticileri.
 * Ana süreç CDP koordinasyonundan (`aiViewCdpText.ts`) ayrı tutulur; her
 * fonksiyon yan etkisiz bir tarayıcı JS IIFE metni döner.
 *
 * Etiket adı `shared/constants/composerSelectors`te tek yerde tanımlıdır:
 * odak betiği yazar, bu betikler okur, renderer temizler.
 */
export { CDP_COMPOSER_TAG_ATTRIBUTE }

export interface FieldSnapshot {
  kind: 'field' | 'editable' | 'other'
  variants: string[]
  /** Kalıcı düğüm kimliği; okumalar aynı düğüme pinlenir (klon karışmaz). */
  nodeId: string | null
  /**
   * Yalnızca `kind: 'other'` için anlamlıdır: etiketli/aktif öğe hiç yoksa
   * `true`, bulundu ama düzenlenebilir değilse `false`. Hedef değişimi ile
   * "öğe bulundu ama yanlış tür" ayrımını taşır.
   */
  missing?: boolean
  /** Alan hazırlığında gözlenen seçim (yalnızca `field` türünde); odak kontrolü bunu yeniden doğrular. */
  selectionStart: number | null
  selectionEnd: number | null
  /** Contenteditable hazırlığında gözlenen seçim durumu; odak kontrolü bunu yeniden doğrular. */
  editableSelection: 'collapsed-at-end' | 'full' | 'other' | null
}

/**
 * Alan hazırlığında gözlenen seçim durumu. Odak kontrolü aynı seçim
 * durumunun hâlâ geçerli olduğunu doğrular: odak aynı öğede kalsa bile
 * seçim/imleç hazırlıktan sonra taşındıysa ekleme yanlış konuma gider.
 * Seçim durumu belirlenemiyorsa (`null`) kontrol yalnızca odağa bakar;
 * yanlış konum sonrasındaki tam-içerik doğrulaması `partial` üretir.
 */
export interface FocusExpectation {
  appendMode: boolean
  selectionStart: number | null
  selectionEnd: number | null
  editableSelection: FieldSnapshot['editableSelection']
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

export function resolveFieldExpression(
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

export function prepareFieldExpression(
  appendMode: boolean,
  composerToken: string | undefined
): string {
  const tokenLiteral = composerToken ? JSON.stringify(composerToken) : 'null'
  return `(() => {
    const token = ${tokenLiteral};
    const el = token
      ? document.querySelector('[${CDP_COMPOSER_TAG_ATTRIBUTE}="' + token + '"]')
      : document.activeElement;
    if (!el || !el.isConnected || el === document.body) return { kind: 'other', missing: true, variants: [], nodeId: null, selectionStart: null, selectionEnd: null, editableSelection: null };
    const tag = el.tagName || '';
    const isField = tag === 'TEXTAREA'
      || (tag === 'INPUT' && /^(?:text|search|url|email)?$/i.test(el.getAttribute('type') || 'text'));
    const isCE = el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
    if (!isField && !isCE) return { kind: 'other', missing: false, variants: [], nodeId: null, selectionStart: null, selectionEnd: null, editableSelection: null };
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
 * Ekleme anında doğru composer'ın gerçekten odakta ve hazırlanan
 * seçimde olduğunu doğrular. `Input.insertText` hedef öğe almaz;
 * odaklı öğeye yazar.
 */
export function focusCheckExpression(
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

/**
 * Metnin başka alanlarda bulunup bulunmadığını tarar. Aktarım öncesi ve
 * sonrası aynı betikle çağrılır; betik yalnızca alanların kararlı
 * imzalarını ve yükün o alandaki geçiş sayısını döner.
 */
export function payloadScanExpression(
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
