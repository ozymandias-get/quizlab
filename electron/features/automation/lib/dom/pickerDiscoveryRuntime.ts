/**
 * Injected counterparts, declared for TypeScript only.
 *
 * These functions are not imported on purpose: Vitest rewrites module imports
 * inside `fn.toString()` to `__vite_ssr_import_*`, which then leak into the
 * generated page script. The runtime supplies the single implementation from
 * `pickerDomRuntime` (Chrome engine) or the stable-selector block (Electron),
 * and `injectedPickerDom.ts` interpolates the thresholds from the shared policy.
 */
declare function buildCssCandidates(el: Element, kind: 'input' | 'button'): string[]
declare function cssEscape(value: string): string
declare function escapeCssStringValue(value: string): string
declare function getNthChild(el: Element): number | null
declare function getSafeClassTokens(el: Element): string[]
declare function getSafeId(el: Element): string | null
declare function isElementContentEditable(el: Element): boolean
declare const DISCOVERY_BUTTON_MIN_SCORE: number
declare const DISCOVERY_INPUT_MIN_SCORE: number
declare const DISCOVERY_MIN_SCORE_GAP: number
declare const DISCOVERY_PAIR_MIN_SCORE: number

/**
 * The automatic composer discovery engine.
 *
 * One algorithm, two hosts: this module is emitted verbatim into the generated
 * Chrome selector engine and into the Electron discovery script. It deliberately
 * uses only DOM APIs plus the picker helpers that both runtimes already carry
 * (`buildCssCandidates`, `getSafeId`, `getSafeClassTokens`,
 * `isElementContentEditable`), so the Chrome tab and the managed Electron view
 * cannot drift into two different discovery rules.
 *
 * It performs the first three stages of the priority chain:
 *   1. semantic scoring of composer and send-control candidates,
 *   2. pair analysis of the two winners,
 *   3. measurement primitives for the bounded differential probe.
 *
 * Behavioral learning is measured by `discoveryLearnedEvidence` and decided by
 * `shared/selectorDiscovery/policy.ts`. This file never writes to the page.
 *
 * Everything here must stay serializable via `fn.toString()`: no imports, no
 * module-level constants other than the injected `DISCOVERY_*` values.
 */

/** Collapses whitespace and lowercases an attribute value. */
export function discoveryNormalizeText(value: string | null | undefined): string {
  return String(value || '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** The identity-bearing signal strings of a candidate. Never returns text content. */
export function discoveryReadSignals(el: Element): {
  tag: string
  role: string
  type: string
  aria: string
  title: string
  testId: string
  name: string
  placeholder: string
  id: string
  className: string
  text: string
  combined: string
} {
  const tag = (el.tagName || '').toLowerCase()
  const role = discoveryNormalizeText(el.getAttribute('role'))
  const type = discoveryNormalizeText(el.getAttribute('type'))
  const aria = discoveryNormalizeText(el.getAttribute('aria-label'))
  const title = discoveryNormalizeText(el.getAttribute('title'))
  const testId = discoveryNormalizeText(
    el.getAttribute('data-testid') || el.getAttribute('data-test-id')
  )
  const name = discoveryNormalizeText(el.getAttribute('name'))
  const placeholder = discoveryNormalizeText(el.getAttribute('placeholder'))
  const id = discoveryNormalizeText(el.getAttribute('id'))
  const className = typeof el.className === 'string' ? discoveryNormalizeText(el.className) : ''
  // Button labels are part of the site UI, not user content. Composer text is
  // never read here; an input's own draft must not influence its identity.
  const text =
    tag === 'button' || role === 'button'
      ? discoveryNormalizeText((el as HTMLElement).innerText || el.textContent || '').slice(0, 120)
      : ''
  const combined = [aria, title, testId, name, placeholder, id, className, text].join(' ')
  return { tag, role, type, aria, title, testId, name, placeholder, id, className, text, combined }
}

/** Visible, laid out and not clipped out of the viewport. */
export function discoveryIsVisibleElement(el: Element | null): boolean {
  if (!el || !el.isConnected) return false
  try {
    if (el.closest('[inert]')) return false
    if (el.getAttribute('aria-hidden') === 'true') return false
  } catch {
    // Ignore: a DOM without closest() still falls through to the layout check.
  }
  let rect: DOMRect
  try {
    rect = el.getBoundingClientRect()
  } catch {
    return false
  }
  if (rect.width < 8 || rect.height < 8) return false
  if (rect.bottom < -24) return false
  if (rect.top > (window.innerHeight || 0) + 120) return false
  try {
    const style = window.getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') return false
    if (style.pointerEvents === 'none') return false
    if (Number(style.opacity) === 0) return false
  } catch {
    // A layout-less runtime (tests, detached documents) has no computed style;
    // the rectangle check above is enough there.
  }
  return true
}

/** True only for the editing host, never for a paragraph inside the editor. */
export function discoveryIsEditableHost(el: Element | null): boolean {
  if (!el || !isElementContentEditable(el)) return false
  const parent = el.parentElement
  return !parent || !isElementContentEditable(parent)
}

/** A control the automation can actually write into. */
export function discoveryIsTextEntryControl(el: Element | null): boolean {
  if (!el || el.nodeType !== 1) return false
  const tag = (el.tagName || '').toLowerCase()
  if (tag === 'textarea') return true
  if (tag === 'input') {
    const type = discoveryNormalizeText(el.getAttribute('type') || 'text')
    return ['text', 'search', 'email', 'url', 'tel', 'number', ''].includes(type)
  }
  return discoveryIsEditableHost(el)
}

/**
 * Controls that must never be mistaken for a send control.
 *
 * The rule is a union of the existing runtime blocklists plus the new cases the
 * task names explicitly (search, model picker, new chat, stop, regenerate,
 * copy, feedback). It is a safe *reject* rule: a wrong rejection only delays a
 * pick, while a wrong acceptance sends the draft somewhere else.
 */
export function discoveryIsBlockedControl(el: Element | null): boolean {
  if (!el || el.nodeType !== 1) return false
  for (const attribute of [
    'data-start-dictation',
    'data-cancel-dictation',
    'data-submit-dictation'
  ]) {
    if (el.hasAttribute(attribute)) return true
  }
  const signals = discoveryReadSignals(el)
  const blocked =
    /(^|\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio|attach|attachment|upload|file|dosya|ekle|camera|kamera|image|photo|görsel|gorsel|add-file|search|ara|mod[a-zçğıöşü]*|new-chat|newchat|new conversation|yeni sohbet|menu|menü|more options|sidebar|settings|ayarlar|stop|durdur|regenerate|yeniden oluştur|copy|kopyala|feedback|geri bildirim|thumb|rate|close|kapat|dismiss)(\s|-|_|$)/i
  return blocked.test(signals.combined)
}

/** A positive, locale-tolerant send signal. */
export function discoveryHasSendSignal(el: Element | null): boolean {
  if (!el || el.nodeType !== 1) return false
  const signals = discoveryReadSignals(el)
  return (
    /\b(send|gönder|gonder|submit|env(í|i)ar|envoyer|senden|yanıtla|yanitla)\b|send-?message|sendmessage|send_message|composer-?send|send-button|sendbutton|submit_message|message_send|send_/i.test(
      signals.combined
    ) || el.hasAttribute('data-composer-submit')
  )
}

/** True when the field is a search box rather than a conversation composer. */
export function discoveryLooksLikeSearchField(signals: {
  combined: string
  type: string
  role: string
}): boolean {
  if (signals.type === 'search' || signals.role === 'searchbox') return true
  const hasSearch = /\b(search|ara|find|filter|filtre)\b/i.test(signals.combined)
  if (!hasSearch) return false
  return !/\b(ask|message|prompt|chat|sor|yaz|composer|send a message)\b/i.test(signals.combined)
}

/** True when the element sits in a navigation/header region. */
export function discoveryInPageChrome(el: Element): boolean {
  try {
    return Boolean(el.closest('header, nav, [role="banner"], [role="navigation"]'))
  } catch {
    return false
  }
}

/** True when the element has a disabled or non-interactive state. */
export function discoveryIsDisabled(el: Element): boolean {
  if ((el as HTMLButtonElement).disabled === true) return true
  if (el.getAttribute('aria-disabled') === 'true') return true
  const tag = (el.tagName || '').toLowerCase()
  if ((tag === 'input' || tag === 'textarea') && (el as HTMLInputElement).readOnly === true) {
    return true
  }
  try {
    if (el.closest('[inert]')) return true
  } catch {
    // Ignore.
  }
  return false
}

/**
 * The document's active element, descending through open shadow roots.
 *
 * `document.activeElement` reports the shadow *host* for a focused control
 * inside a shadow root, so a focused composer inside one would look untouched
 * and a probe could write under the user's cursor.
 */
export function discoveryDeepActiveElement(): Element | null {
  let active: Element | null = document.activeElement
  let depth = 0
  while (active && depth < 8) {
    const shadow = (active as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
    if (!shadow || !shadow.activeElement) break
    active = shadow.activeElement
    depth += 1
  }
  return active
}

/**
 * Resolves a role=textbox wrapper to the editable control inside it. A wrapper
 * is not a writing target.
 */
export function discoveryResolveTextEntry(el: Element | null): Element | null {
  if (!el || el.nodeType !== 1) return null
  if (discoveryIsTextEntryControl(el)) return el
  let roleBox: Element | null = null
  try {
    roleBox = el.closest('[role="textbox"], [role="searchbox"]')
  } catch {
    roleBox = null
  }
  if (!roleBox) return null
  // A click aimed at a button inside the wrapper stays a button.
  try {
    const control = roleBox.querySelector('button, [role="button"], a')
    if (control && !control.contains(el)) return null
  } catch {
    // Ignore.
  }
  try {
    return roleBox.querySelector('textarea, input, [contenteditable="true"]') || roleBox
  } catch {
    return roleBox
  }
}

/**
 * Bounded document roots: the main document, open shadow roots and same-origin
 * frames. Never a full-page subtree walk; each root is only used for a scoped
 * query.
 */
export function discoveryCollectRoots(): ParentNode[] {
  const roots: ParentNode[] = [document]
  const maxRoots = 8
  const walk = (root: ParentNode): void => {
    if (roots.length >= maxRoots) return
    let hosts: Element[] = []
    try {
      hosts = [...root.querySelectorAll('*')].slice(0, 2500)
    } catch {
      return
    }
    for (const host of hosts) {
      if (roots.length >= maxRoots) return
      const shadow = (host as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
      if (shadow) {
        roots.push(shadow)
        walk(shadow)
      }
      const tag = (host.tagName || '').toLowerCase()
      if (tag === 'iframe' || tag === 'frame') {
        let inner: Document | null = null
        try {
          inner = (host as HTMLIFrameElement).contentDocument
        } catch {
          inner = null
        }
        if (inner) {
          roots.push(inner)
          walk(inner)
        }
      }
    }
  }
  walk(document)
  return roots
}

/** Collects the unique, visible text-entry candidates of every reachable root. */
export function discoveryCollectInputCandidates(rootsHint?: ParentNode[]): Element[] {
  const seen = new Set<Element>()
  const result: Element[] = []
  for (const root of rootsHint ?? discoveryCollectRoots()) {
    let matches: Element[] = []
    try {
      matches = [
        ...root.querySelectorAll(
          'textarea, input, [contenteditable="true"], [role="textbox"], [role="searchbox"]'
        )
      ]
    } catch {
      continue
    }
    for (const match of matches) {
      const resolved = discoveryResolveTextEntry(match)
      if (!resolved || seen.has(resolved)) continue
      seen.add(resolved)
      result.push(resolved)
    }
  }
  return result
}

/**
 * The nearest valid composer shell around an input: a composer-marked ancestor
 * that actually contains a clickable control, then a form, then the nearest
 * ancestor that also contains a button.
 */
export function discoveryFindComposerContainer(input: Element | null): Element | null {
  if (!input) return null
  const markers = [
    '[data-composer-body]',
    '[data-composer-input]',
    '[data-composer-layout]',
    '[data-composer-footer]',
    '[data-testid*="composer" i]',
    '[data-testid*="prompt" i]',
    '[class*="composer" i]',
    'form',
    '[role="form"]'
  ]
  const containsControl = (root: Element): boolean => {
    try {
      return Boolean(
        root.querySelector('button, [role="button"], input[type="submit"], input[type="button"]')
      )
    } catch {
      return false
    }
  }
  for (const marker of markers) {
    try {
      const container = input.closest(marker)
      if (container && container !== document.body && container !== document.documentElement) {
        if (containsControl(container)) return container
      }
    } catch {
      // Invalid marker in this DOM; continue.
    }
  }
  // No explicit shell: walk up a few levels and take the first ancestor that
  // also holds a clickable control. This is what makes portal layouts work
  // without assuming a direct parent.
  let node = input.parentElement
  for (let depth = 0; node && depth < 6; depth++) {
    if (node !== document.body && node !== document.documentElement && containsControl(node)) {
      return node
    }
    node = node.parentElement
  }
  return null
}

/** Scores a composer input candidate. Higher is better; never negative. */
export function discoveryScoreInputCandidate(el: Element): {
  score: number
  signals: string[]
  rejected: string | null
} {
  const signals: string[] = []
  if (!discoveryIsVisibleElement(el)) return { score: 0, signals, rejected: 'hidden' }
  // Readonly, disabled and inert fields cannot receive a draft, so they are not
  // a composer even when their labels look like one.
  if (discoveryIsDisabled(el)) {
    return { score: 0, signals: ['blocked_control'], rejected: 'blocked_control' }
  }
  const info = discoveryReadSignals(el)
  if (discoveryLooksLikeSearchField(info)) {
    return { score: 0, signals: ['search_fields'], rejected: 'search_field' }
  }
  if (discoveryInPageChrome(el)) {
    return { score: 0, signals: ['page_chrome'], rejected: 'hidden' }
  }
  if (!discoveryIsTextEntryControl(el)) {
    return { score: 0, signals, rejected: 'not_found' }
  }

  let score = 0
  if (info.tag === 'textarea') {
    score += 32
    signals.push('textarea')
  }
  if (discoveryIsEditableHost(el)) {
    score += 28
    signals.push('contenteditable_host')
  }
  if (info.role === 'textbox') {
    score += 24
    signals.push('role_textbox')
  }
  if (info.tag === 'input' && ['text', 'search', ''].includes(info.type)) {
    score += 16
    signals.push('text_input')
  }
  if (/\b(message|ask|prompt|type|yaz|sor|chat|composer|mesaj)\b/i.test(info.placeholder)) {
    score += 20
    signals.push('placeholder_semantic')
  }
  if (/\b(message|ask|prompt|chat|composer|mesaj)\b/i.test(info.aria)) {
    score += 16
    signals.push('aria_semantic')
  }
  if (/(composer|prompt|message|chat|input)/i.test(info.testId)) {
    score += 14
    signals.push('testid_semantic')
  }
  if (/(composer|prompt|message|chat|input|editor)/i.test(info.id)) {
    score += 10
    signals.push('id_semantic')
  }
  if (/(prosemirror|ql-editor|lexical|slate)/i.test(info.className)) {
    score += 12
    signals.push('editor_family')
  }
  if (el.closest('[data-composer-body], [data-composer-input], [data-testid*="composer" i]')) {
    score += 12
    signals.push('composer_marker')
  }
  let rect: DOMRect | null = null
  try {
    rect = el.getBoundingClientRect()
  } catch {
    rect = null
  }
  if (rect) {
    const viewportHeight = window.innerHeight || 800
    if (rect.bottom > viewportHeight * 0.55) {
      score += 12
      signals.push('bottom_band')
    }
    if (rect.width >= 240) {
      score += 6
      signals.push('wide')
    }
  }
  // The typing target must be the editing host, not a paragraph inside it.
  if (isElementContentEditable(el) && !discoveryIsEditableHost(el)) {
    return { score: 0, signals: ['nested_editable'], rejected: 'nested_editable' }
  }
  // A password field is never a composer.
  if (
    info.tag === 'input' &&
    ['password', 'email', 'number', 'hidden', 'file'].includes(info.type)
  ) {
    return { score: 0, signals: ['unsupported_input_type'], rejected: 'not_found' }
  }
  return { score: Math.min(100, score), signals, rejected: null }
}

/**
 * Scores a send-control candidate relative to the resolved composer input.
 * `withinComposer` means the element lives inside the composer shell; the pair
 * relation is scored separately.
 */
export function discoveryScoreButtonCandidate(
  el: Element,
  input: Element | null,
  withinComposer: boolean
): { score: number; signals: string[]; rejected: string | null } {
  const signals: string[] = []
  if (!discoveryIsVisibleElement(el)) return { score: 0, signals, rejected: 'hidden' }
  if (discoveryIsDisabled(el)) {
    return { score: 0, signals: ['blocked_control'], rejected: 'blocked_control' }
  }
  if (discoveryIsBlockedControl(el)) {
    return { score: 0, signals: ['blocked_control'], rejected: 'blocked_control' }
  }
  const info = discoveryReadSignals(el)
  const buttonLike =
    info.tag === 'button' ||
    info.role === 'button' ||
    (info.tag === 'input' && (info.type === 'submit' || info.type === 'button'))
  if (!buttonLike) return { score: 0, signals, rejected: 'not_found' }
  if (discoveryInPageChrome(el)) {
    return { score: 0, signals: ['page_chrome'], rejected: 'hidden' }
  }

  let score = 0
  if (info.tag === 'button') {
    score += 18
    signals.push('button')
  }
  if (info.role === 'button') {
    score += 14
    signals.push('role_button')
  }
  if (info.type === 'submit') {
    score += 24
    signals.push('type_submit')
  }
  if (el.hasAttribute('data-composer-submit')) {
    score += 24
    signals.push('composer_submit')
  }
  if (discoveryHasSendSignal(el)) {
    score += 30
    signals.push('send_signal')
  }
  if (info.tag === 'button' && !info.text && !info.aria && !info.title && !info.testId) {
    score += 8
    signals.push('icon_only')
  }
  let form: Element | null = null
  try {
    form = el.closest('form, [role="form"]')
  } catch {
    form = null
  }
  if (form) {
    score += 10
    signals.push('in_form')
  }
  if (withinComposer) {
    score += 18
    signals.push('in_composer')
  }
  // Structural proximity is a *strong* signal only when the element is not a
  // recognized send label; a "Model" button next to the composer must not win.
  if (input) {
    try {
      const a = input.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right))
      const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom))
      const distance = Math.max(dx, dy)
      if (distance <= 120) {
        score += 12
        signals.push('near_composer')
      }
      if (Math.abs(b.bottom - a.bottom) <= 64) {
        score += 8
        signals.push('same_band')
      }
    } catch {
      // No layout: proximity is unavailable.
    }
  }
  // Not in the composer, not near it and with no send label: this is some other
  // form's submit button.
  if (!withinComposer && !signals.includes('near_composer') && !discoveryHasSendSignal(el)) {
    return { score: 0, signals: ['unrelated_form'], rejected: 'pair_mismatch' }
  }
  return { score: Math.min(100, score), signals, rejected: null }
}

/** Picks the best candidate and reports the score gap to its runner-up. */
export function discoveryBestCandidate<T>(
  candidates: T[],
  scoreOf: (candidate: T) => { score: number; signals: string[]; rejected: string | null }
): {
  candidate: T | null
  score: number
  scoreGap: number
  candidateCount: number
  signals: string[]
  rejected: string | null
} {
  const scored = candidates.map((candidate) => ({ candidate, ...scoreOf(candidate) }))
  scored.sort((a, b) => b.score - a.score)
  const best = scored[0] || null
  if (!best) {
    return {
      candidate: null,
      score: 0,
      scoreGap: 0,
      candidateCount: 0,
      signals: [],
      rejected: 'not_found'
    }
  }
  const runnerUp = scored[1]
  const scoreGap = runnerUp ? best.score - runnerUp.score : best.score
  return {
    candidate: best.candidate,
    score: best.score,
    scoreGap: Math.max(0, scoreGap),
    candidateCount: candidates.length,
    signals: best.signals,
    rejected: best.rejected
  }
}

/** Lowest common ancestor of two elements. */
export function discoveryCommonAncestor(a: Element | null, b: Element | null): Element | null {
  if (!a || !b) return null
  const ancestors = new Set<Element>()
  let node: Element | null = a
  for (let depth = 0; node && depth < 32; depth++) {
    ancestors.add(node)
    node = node.parentElement
  }
  node = b
  for (let depth = 0; node && depth < 32; depth++) {
    if (ancestors.has(node)) return node
    node = node.parentElement
  }
  return null
}

/** Depth of the LCA below the two elements (0 = same node, 1 = siblings). */
export function discoveryAncestorDistance(a: Element, b: Element, ancestor: Element): number {
  const depthOf = (el: Element): number => {
    let depth = 0
    let node: Element | null = el
    while (node && node !== ancestor && depth < 32) {
      node = node.parentElement
      depth += 1
    }
    return depth
  }
  return Math.max(depthOf(a), depthOf(b))
}

/**
 * True only for a composer-sized, usable text-entry surface.
 *
 * The pair relation must not treat every text field in a shared form as another
 * composer, but it must also not miss a real second editor. Hidden, disabled,
 * readonly, inert and aria-hidden fields are excluded, and a contenteditable
 * paragraph inside an editing host is not counted on its own.
 */
export function discoveryIsActiveComposer(el: Element | null): boolean {
  if (!el || el.nodeType !== 1) return false
  if (el === document.body || el === document.documentElement) return false
  const tag = (el.tagName || '').toLowerCase()
  if (tag === 'textarea' || tag === 'input') {
    if (discoveryIsDisabled(el)) return false
    if ((el as HTMLInputElement | HTMLTextAreaElement).readOnly === true) return false
  }
  if (el.getAttribute('aria-hidden') === 'true') return false
  if (!discoveryIsTextEntryControl(el)) return false
  if (!discoveryIsVisibleElement(el)) return false
  if (!discoveryIsEditableHost(el) && tag !== 'textarea' && tag !== 'input') return false
  return true
}

/**
 * Number of usable composers inside `root` other than `owner` and its nested
 * editing nodes. A shared form or `[class*="composer"]` wrapper with two
 * independent editors therefore reports one competitor, not zero.
 */
export function discoveryCountOtherActiveComposers(
  root: Element | null,
  owner: Element | null
): number {
  if (!root) return 0
  const selector = 'textarea, input, [contenteditable="true"]'
  const seen = new Set<Element>()
  /** Owner containment through open shadow-root hosts, not just light DOM. */
  const ownedByComposer = (el: Element): boolean => {
    if (!owner) return false
    let node: Node | null = el
    for (let depth = 0; node && depth < 16; depth += 1) {
      if (node === owner) return true
      const rootNode: Node | null =
        typeof node.getRootNode === 'function' ? node.getRootNode() : null
      node =
        rootNode && rootNode.nodeType === 11 && (rootNode as ShadowRoot).host
          ? (rootNode as ShadowRoot).host
          : null
    }
    return false
  }
  let count = 0
  const consider = (el: Element) => {
    if (seen.has(el)) return
    seen.add(el)
    if (ownedByComposer(el)) return
    if (discoveryIsActiveComposer(el)) count += 1
  }
  const scan = (parent: ParentNode, depth: number) => {
    try {
      for (const el of parent.querySelectorAll(selector)) consider(el)
      if (depth >= 4) return
      for (const host of parent.querySelectorAll('*')) {
        const shadow = (host as HTMLElement).shadowRoot
        if (shadow) scan(shadow, depth + 1)
      }
    } catch {
      // Ignore an invalid/closed root; the light-DOM count still applies.
    }
  }
  scan(root, 0)
  return count
}

/**
 * The shared composer surface of a resolved input and button, or null when the
 * relation is not provable.
 *
 * Membership in one broad container is not evidence by itself: the container
 * has to hold exactly one active composer (the input being verified). A form
 * with two editors, a shared footer wrapper, or two separate composer shells
 * fail closed. Shadow-boundary pairs are not guessed at: `closest`/`contains`
 * only see their own tree, exactly like the existing verifier.
 */
export function discoveryPairComposerScope(
  composer: Element | null,
  button: Element | null
): Element | null {
  if (!composer || !button || composer === button) return null
  try {
    if (composer.contains(button) || button.contains(composer)) return null
  } catch {
    return null
  }
  // Same canonical hard-reject as discoveryPairEvidenceFor: two different real
  // forms cannot be one composer pair even when a broad wrapper contains both
  // and only one active text editor exists in that wrapper.
  let composerForm: Element | null = null
  let buttonForm: Element | null = null
  try {
    composerForm = composer.closest('form, [role="form"]')
    buttonForm = button.closest('form, [role="form"]')
  } catch {
    composerForm = null
    buttonForm = null
  }
  if (composerForm && buttonForm && composerForm !== buttonForm) return null
  let scope: Element | null = null
  const shell = discoveryFindComposerContainer(composer)
  if (shell) {
    try {
      if (shell.contains(button)) scope = shell
    } catch {
      scope = null
    }
  }
  if (!scope) {
    const common = discoveryCommonAncestor(composer, button)
    if (!common || common === document.body || common === document.documentElement) return null
    if (discoveryAncestorDistance(composer, button, common) > 3) return null
    scope = common
  }
  if (!scope || scope === document.body || scope === document.documentElement) return null
  try {
    if (!scope.contains(button)) return null
  } catch {
    return null
  }
  if (discoveryCountOtherActiveComposers(scope, composer) > 0) return null
  return scope
}

/**
 * Three-way relation between an input and a send button.
 *
 * `different` is only returned when the DOM proves it: two different forms, a
 * rejected pair relation, or a shared non-body wrapper that contains another
 * active composer. `same` means the canonical composer scope was proven.
 * `unknown` keeps a form-less but visually adjacent button usable; callers must
 * rely on the remaining identity and uniqueness evidence rather than treat
 * "cannot prove" as "wrong".
 */
export function discoveryPairRelation(
  composer: Element | null,
  button: Element | null
): 'same' | 'different' | 'unknown' {
  if (!composer || !button) return 'unknown'
  const evidence = discoveryPairEvidenceFor(composer, button)
  if (evidence.rejected) return 'different'
  if (discoveryPairComposerScope(composer, button)) return 'same'
  const common = discoveryCommonAncestor(composer, button)
  if (!common || common === document.body || common === document.documentElement) {
    return 'unknown'
  }
  if (discoveryCountOtherActiveComposers(common, composer) > 0) return 'different'
  return 'unknown'
}

export function discoveryHasComposerMarker(el: Element | null): boolean {
  if (!el) return false
  try {
    return Boolean(
      el.matches(
        '[data-composer-body], [data-composer-input], [data-composer-layout], [data-composer-footer], [data-testid*="composer" i], [data-testid*="prompt" i], [class*="composer" i], form, [role="form"]'
      )
    )
  } catch {
    return false
  }
}

/**
 * Pair analysis: does this input and this button belong to the same composer?
 *
 * A wrong pair is worse than no pair, so this returns `rejected` for evidence
 * that a button belongs to another form or far away on the page. It never
 * assumes a direct parent: portal layouts put both elements under different
 * wrappers and still share a composer ancestor.
 */
export function discoveryPairEvidenceFor(
  input: Element | null,
  button: Element | null,
  composerHint?: Element | null
): {
  score: number
  rejected: boolean
  signals: string[]
  commonAncestorDepth: number
  visualDistance: number
  sameComposerContainer: boolean
  sameForm: boolean
} {
  const signals: string[] = []
  if (!input || !button) {
    return {
      score: 0,
      rejected: true,
      signals: ['missing_element'],
      commonAncestorDepth: 99,
      visualDistance: 9999,
      sameComposerContainer: false,
      sameForm: false
    }
  }
  let inputForm: Element | null = null
  let buttonForm: Element | null = null
  try {
    inputForm = input.closest('form, [role="form"]')
    buttonForm = button.closest('form, [role="form"]')
  } catch {
    // Ignore.
  }
  const sameForm = Boolean(inputForm && buttonForm && inputForm === buttonForm)
  if (inputForm && buttonForm && inputForm !== buttonForm) {
    return {
      score: 0,
      rejected: true,
      signals: ['different_form'],
      commonAncestorDepth: 99,
      visualDistance: 9999,
      sameComposerContainer: false,
      sameForm: false
    }
  }
  const ancestor = discoveryCommonAncestor(input, button)
  const depth = ancestor ? discoveryAncestorDistance(input, button, ancestor) : 99
  const inputComposer =
    composerHint !== undefined ? composerHint : discoveryFindComposerContainer(input)
  const sameComposerContainer = Boolean(
    inputComposer && (inputComposer === button || inputComposer.contains(button))
  )
  let visualDistance = 9999
  try {
    const a = input.getBoundingClientRect()
    const b = button.getBoundingClientRect()
    const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right))
    const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom))
    visualDistance = Math.round(Math.max(dx, dy))
  } catch {
    // Leave the sentinel.
  }

  let score = 0
  if (sameForm) {
    score += 40
    signals.push('same_form')
  }
  if (sameComposerContainer) {
    score += 45
    signals.push('same_composer')
  }
  if (depth <= 2) {
    score += 20
    signals.push('near_ancestor')
  } else if (depth <= 5) {
    score += 10
    signals.push('shared_ancestor')
  } else if (depth <= 8) {
    score += 8
    signals.push('shared_ancestor')
  }
  if (discoveryHasComposerMarker(ancestor)) {
    score += 15
    signals.push('composer_ancestor')
  }
  if (visualDistance <= 200) {
    score += 15
    signals.push('visual_proximity')
  } else if (visualDistance <= 420) {
    score += 6
    signals.push('visual_nearby')
  }

  const rootLevel = !ancestor || ancestor === document.body || ancestor === document.documentElement
  // A shared document root proves nothing on its own. Without a composer
  // container, a form or real visual proximity, the two elements are unrelated.
  if (!sameComposerContainer && !sameForm && rootLevel && visualDistance > 300) {
    return {
      score: 0,
      rejected: true,
      signals: [...signals, 'unrelated_regions'],
      commonAncestorDepth: depth,
      visualDistance,
      sameComposerContainer,
      sameForm
    }
  }
  return {
    score: Math.min(100, score),
    rejected: false,
    signals,
    commonAncestorDepth: depth,
    visualDistance,
    sameComposerContainer,
    sameForm
  }
}

/** Resolves the button candidates inside the composer, or the whole document. */
export function discoveryCollectButtonCandidates(
  input: Element | null,
  scopeToComposer: boolean,
  composerHint?: Element | null,
  rootsHint?: ParentNode[]
): Element[] {
  const composer = scopeToComposer
    ? composerHint !== undefined
      ? composerHint
      : discoveryFindComposerContainer(input)
    : null
  const roots: ParentNode[] = composer ? [composer] : (rootsHint ?? discoveryCollectRoots())
  const seen = new Set<Element>()
  const result: Element[] = []
  for (const root of roots) {
    let matches: Element[] = []
    try {
      matches = [
        ...root.querySelectorAll(
          'button, [role="button"], input[type="submit"], input[type="button"], [data-composer-submit]'
        )
      ]
    } catch {
      continue
    }
    for (const match of matches) {
      if (seen.has(match)) continue
      seen.add(match)
      result.push(match)
    }
  }
  return result
}

/** Stable-selector segment, mirroring the picker's path builder. */
export function discoverySelectorSegment(el: Element): string {
  const tag = el.tagName.toLowerCase()
  const safeId = getSafeId(el)
  if (safeId) return '#' + cssEscape(safeId)
  const testId = el.getAttribute('data-testid')
  if (testId && testId.length < 256) {
    return tag + '[data-testid="' + escapeCssStringValue(testId) + '"]'
  }
  const nth = getNthChild(el)
  return nth ? tag + ':nth-child(' + nth + ')' : tag
}

export function discoveryLocalPath(el: Element): string[] {
  const path: string[] = []
  let current: Element | null = el
  while (current && path.length < 8) {
    path.unshift(discoverySelectorSegment(current))
    current = current.parentElement
  }
  return path
}

export function discoveryHostChain(el: Element): Array<Record<string, unknown>> {
  const chain: Array<Record<string, unknown>> = []
  let root = el.getRootNode()
  let depth = 0
  while (root && 'host' in root && (root as ShadowRoot).host instanceof Element && depth < 8) {
    const host = (root as ShadowRoot).host
    chain.unshift({
      selector: discoverySelectorSegment(host),
      tag: host.tagName.toLowerCase(),
      safeId: getSafeId(host),
      dataTestId: host.getAttribute('data-testid'),
      classTokens: getSafeClassTokens(host),
      nthChild: getNthChild(host)
    })
    root = host.getRootNode()
    depth += 1
  }
  return chain
}

/** Builds the same locator bundle shape the manual picker produces. */
export function discoveryBuildBundle(
  el: Element | null,
  kind: 'input' | 'button'
): {
  selector: string
  candidates: string[]
  fingerprint: Record<string, unknown>
} | null {
  if (!el) return null
  const candidates = buildCssCandidates(el, kind)
  if (!candidates || candidates.length === 0) return null
  const tag = el.tagName.toLowerCase()
  const role = el.getAttribute('role')
  const type = el.getAttribute('type')
  const placeholder = el.getAttribute('placeholder')
  const ariaLabel = el.getAttribute('aria-label')
  const dataTestId = el.getAttribute('data-testid')
  const safeId = getSafeId(el)
  const classTokens = getSafeClassTokens(el)
  const text =
    kind === 'button'
      ? String((el as HTMLElement).innerText || el.textContent || '')
          .replaceAll(/\s+/g, ' ')
          .trim()
          .slice(0, 256)
      : ''
  const fingerprint: Record<string, unknown> = { tag }
  if (role) fingerprint.role = role
  if (type) fingerprint.type = type
  if (kind === 'input' && isElementContentEditable(el)) fingerprint.contentEditable = true
  if (kind === 'button' && text) fingerprint.text = text
  if (placeholder) fingerprint.placeholder = placeholder
  if (ariaLabel) fingerprint.ariaLabel = ariaLabel
  if (dataTestId) fingerprint.dataTestId = dataTestId
  if (safeId) fingerprint.safeId = safeId
  if (classTokens.length > 0) fingerprint.classTokens = classTokens
  fingerprint.localPath = discoveryLocalPath(el)
  fingerprint.hostChain = discoveryHostChain(el)
  return { selector: candidates[0], candidates, fingerprint }
}

/**
 * Reads a composer's visible draft without modifying it.
 *
 * Mirrors the canonical probe rule in `composerProbeRuntime.ts`: a textarea or
 * input counts any value (including whitespace) as a draft, and a contenteditable
 * only treats structural breaks/zero-width marks as empty. Whitespace a user
 * typed is real draft content and must never be cleared by a probe.
 */
export function discoveryComposerIsEmpty(el: Element | null): boolean {
  if (!el) return false
  const tag = (el.tagName || '').toLowerCase()
  if (tag === 'textarea' || tag === 'input') {
    if (String((el as HTMLTextAreaElement).value || '').length > 0) return false
  } else {
    const text = String((el as HTMLElement).innerText || el.textContent || '')
    if (text.replaceAll(/[\n\r\u200b]/g, '').length > 0) return false
  }
  try {
    if (el.querySelector('img, figure, picture, video, audio, a[href]')) return false
    if (el.querySelector('[data-mention], [data-testid="mention"]')) return false
    const nested = el.querySelector('[contenteditable="true"], textarea, input')
    if (nested && nested !== el) return false
  } catch {
    // Ignore.
  }
  return true
}

/**
 * True when a composer may be written into by the bounded probe.
 *
 * Rejects detached, disabled, readonly, inert and aria-disabled editor hosts so
 * a probe never types into a control the user cannot use either.
 */
export function discoveryComposerIsProbeable(el: Element | null): boolean {
  if (!el || !el.isConnected) return false
  if (discoveryIsDisabled(el)) return false
  const tag = (el.tagName || '').toLowerCase()
  if (tag !== 'textarea' && tag !== 'input' && !isElementContentEditable(el)) return false
  return true
}

/** Bounded, identity-only snapshot of a composer region for differential analysis. */
export function discoverySnapshotRegion(root: Element | null): Array<Record<string, unknown>> {
  if (!root) return []
  const records: Array<Record<string, unknown>> = []
  let nodes: Element[] = []
  try {
    nodes = [
      ...root.querySelectorAll(
        'button, [role="button"], input, [data-composer-submit], [aria-disabled], [disabled]'
      )
    ].slice(0, 120)
  } catch {
    return records
  }
  for (const node of nodes) {
    records.push({
      tag: (node.tagName || '').toLowerCase(),
      role: node.getAttribute('role') || '',
      type: node.getAttribute('type') || '',
      testId: node.getAttribute('data-testid') || '',
      ariaLabel: node.getAttribute('aria-label') || '',
      title: node.getAttribute('title') || '',
      composerSubmit: node.hasAttribute('data-composer-submit'),
      disabled: discoveryIsDisabled(node),
      visible: discoveryIsVisibleElement(node),
      rect: (() => {
        try {
          const r = node.getBoundingClientRect()
          return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]
        } catch {
          return [0, 0, 0, 0]
        }
      })()
    })
  }
  return records
}

export function discoverySnapshotKey(record: Record<string, unknown>): string {
  return [
    record.tag,
    record.role,
    record.type,
    record.testId,
    record.ariaLabel,
    record.title,
    record.composerSubmit ? 'submit' : ''
  ].join('|')
}

/** Compares two snapshots; reports only structural/interaction differences. */
export function discoveryDiffRegion(
  before: Array<Record<string, unknown>>,
  after: Array<Record<string, unknown>>
): {
  appearedControls: number
  disappearedControls: number
  enabledControls: number
  disabledControls: number
  attributeChanges: number
} {
  const beforeMap = new Map<string, Record<string, unknown>>()
  for (const record of before) beforeMap.set(discoverySnapshotKey(record), record)
  const afterMap = new Map<string, Record<string, unknown>>()
  for (const record of after) afterMap.set(discoverySnapshotKey(record), record)
  let appearedControls = 0
  let disappearedControls = 0
  let enabledControls = 0
  let disabledControls = 0
  let attributeChanges = 0
  for (const [key, record] of afterMap) {
    const previous = beforeMap.get(key)
    if (!previous) {
      appearedControls += 1
      continue
    }
    if (previous.disabled === true && record.disabled === false) enabledControls += 1
    if (previous.disabled === false && record.disabled === true) disabledControls += 1
    if (previous.visible !== record.visible) attributeChanges += 1
    if (String(previous.composerSubmit) !== String(record.composerSubmit)) attributeChanges += 1
  }
  for (const key of beforeMap.keys()) {
    if (!afterMap.has(key)) disappearedControls += 1
  }
  return {
    appearedControls,
    disappearedControls,
    enabledControls,
    disabledControls,
    attributeChanges
  }
}

/**
 * The public discovery entry point.
 *
 * Returns both the serializable result (safe to send over IPC) and the live
 * elements (only for the in-page picker/learner). `elements` is never
 * serialized by callers that cross a process boundary.
 */
export function discoveryDiscoverComposerPair(): {
  result: Record<string, unknown>
  inputElement: Element | null
  buttonElement: Element | null
} {
  const href = String((typeof location !== 'undefined' && location.href) || '')
  const roots = discoveryCollectRoots()
  const inputs = discoveryCollectInputCandidates(roots)
  const inputBest = discoveryBestCandidate(inputs, discoveryScoreInputCandidate)
  const inputElement = inputBest.candidate as Element | null
  // Resolve the composer shell once per pass. Scoring every button used to
  // re-walk the ancestor chain (`discoveryFindComposerContainer`) per candidate.
  const composer = discoveryFindComposerContainer(inputElement)

  let buttons = discoveryCollectButtonCandidates(inputElement, true, composer, roots)
  if (buttons.length === 0 && inputElement) {
    buttons = discoveryCollectButtonCandidates(inputElement, false, null, roots)
  }
  let buttonBest = discoveryBestCandidate(buttons, (el) =>
    discoveryScoreButtonCandidate(el, inputElement, Boolean(composer?.contains(el as Element)))
  )

  // If the best button fails the pair relation, retry the button search scoped
  // strictly to the composer. This is what stops a search box's send control
  // from pairing with the message composer.
  let pair = discoveryPairEvidenceFor(
    inputElement,
    buttonBest.candidate as Element | null,
    composer
  )
  if (pair.rejected && inputElement) {
    const scoped = discoveryCollectButtonCandidates(inputElement, true, composer, roots)
    if (scoped.length > 0) {
      const retry = discoveryBestCandidate(scoped, (el) =>
        discoveryScoreButtonCandidate(el, inputElement, Boolean(composer?.contains(el as Element)))
      )
      const retryPair = discoveryPairEvidenceFor(
        inputElement,
        retry.candidate as Element | null,
        composer
      )
      if (!retryPair.rejected) {
        buttonBest = retry
        pair = retryPair
      }
    }
  }

  const inputBundle = inputBest.candidate ? discoveryBuildBundle(inputElement, 'input') : null
  const acceptedInput =
    inputBundle &&
    inputBest.rejected === null &&
    inputBest.score >= DISCOVERY_INPUT_MIN_SCORE &&
    inputBest.scoreGap >= DISCOVERY_MIN_SCORE_GAP
      ? inputBundle
      : null
  const buttonElement = buttonBest.candidate as Element | null
  const buttonBundle = buttonElement ? discoveryBuildBundle(buttonElement, 'button') : null
  // A score made of "it is a button near the composer" is not proof that the
  // control sends. Require at least one functional signal: a send label, the
  // composer submit marker, a submit type, or being the only interactive control
  // inside the composer shell.
  const hasFunctionalButtonEvidence = Boolean(
    buttonElement &&
    (discoveryHasSendSignal(buttonElement) ||
      buttonElement.hasAttribute('data-composer-submit') ||
      buttonBest.signals.includes('type_submit') ||
      (buttonBest.candidateCount === 1 && buttonBest.signals.includes('in_composer')))
  )
  const acceptedButton =
    acceptedInput &&
    buttonBundle &&
    hasFunctionalButtonEvidence &&
    buttonBest.rejected === null &&
    !pair.rejected &&
    buttonBest.score >= DISCOVERY_BUTTON_MIN_SCORE &&
    buttonBest.scoreGap >= DISCOVERY_MIN_SCORE_GAP &&
    pair.score >= DISCOVERY_PAIR_MIN_SCORE
      ? buttonBundle
      : null

  const result: Record<string, unknown> = {
    stage: 'semantic',
    href,
    cancelled: false,
    input: acceptedInput,
    button: acceptedButton,
    inputEvidence: {
      selector: inputBundle ? inputBundle.selector : null,
      score: inputBest.score,
      scoreGap: inputBest.scoreGap,
      candidateCount: inputBest.candidateCount,
      signals: inputBest.signals,
      rejected: inputBest.rejected
    },
    buttonEvidence: {
      selector: buttonBundle ? buttonBundle.selector : null,
      score: buttonBest.score,
      scoreGap: buttonBest.scoreGap,
      candidateCount: buttonBest.candidateCount,
      signals: buttonBest.signals,
      rejected: pair.rejected ? 'pair_mismatch' : buttonBest.rejected
    },
    pairEvidence: {
      score: pair.score,
      rejected: pair.rejected,
      signals: pair.signals,
      commonAncestorDepth: pair.commonAncestorDepth,
      visualDistance: pair.visualDistance,
      sameComposerContainer: pair.sameComposerContainer,
      sameForm: pair.sameForm
    },
    differential: null,
    behavioral: null
  }

  return {
    result,
    inputElement: acceptedInput ? inputElement : null,
    buttonElement: acceptedButton ? buttonElement : null
  }
}

/**
 * Turns one real user interaction into behavioral evidence.
 *
 * Only functional transitions are recorded: which element was focused, whether
 * a send-like control was clicked/pressed, whether the composer cleared, and
 * whether the conversation region changed. Message content, keystrokes and
 * clipboard data are never passed in, so they cannot be recorded by mistake.
 */
export function discoveryLearnedEvidence(observation: {
  composerFocused: boolean
  composerEdited: boolean
  sendControlClicked: boolean
  enterPressed: boolean
  composerCleared: boolean
  conversationChanged: boolean
  sendControlConfirmed: boolean
}): Record<string, unknown> {
  const independentSignals =
    (observation.composerFocused ? 1 : 0) +
    (observation.composerEdited ? 1 : 0) +
    (observation.sendControlClicked || observation.enterPressed ? 1 : 0) +
    (observation.composerCleared ? 1 : 0) +
    (observation.conversationChanged ? 1 : 0) +
    (observation.sendControlConfirmed ? 1 : 0)
  return {
    composerFocused: observation.composerFocused === true,
    composerEdited: observation.composerEdited === true,
    sendControlClicked: observation.sendControlClicked === true,
    enterPressed: observation.enterPressed === true,
    composerCleared: observation.composerCleared === true,
    conversationChanged: observation.conversationChanged === true,
    sendControlConfirmed: observation.sendControlConfirmed === true,
    independentSignals
  }
}
