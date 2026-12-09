/**
 * Collects and scores potential composer and send-control elements in the guest page.
 *
 * Electron and Chrome both serialize these functions with toString().
 * injectedPickerDom binds the declared names in the guest script. Value imports
 * would be rewritten by Vitest and would leave unresolved module references
 * in the serialized functions.
 */
declare function isElementContentEditable(el: Element): boolean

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

/**
 * Rejection shared by every candidate scorer: an invisible element cannot be
 * targeted, and a disabled or inert control cannot receive a draft or a click.
 * Returns null when the element may still be scored.
 */
export function discoveryRejectHiddenOrBlocked(
  el: Element,
  signals: string[]
): { score: number; signals: string[]; rejected: string } | null {
  if (!discoveryIsVisibleElement(el)) return { score: 0, signals, rejected: 'hidden' }
  if (discoveryIsDisabled(el)) {
    return { score: 0, signals: ['blocked_control'], rejected: 'blocked_control' }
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
  // Readonly, disabled and inert fields cannot receive a draft, so they are not
  // a composer even when their labels look like one.
  const blocked = discoveryRejectHiddenOrBlocked(el, signals)
  if (blocked) return blocked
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
 * `isWithinComposer` means the element lives inside the composer shell; the pair
 * relation is scored separately.
 */
export function discoveryScoreButtonCandidate(
  el: Element,
  input: Element | null,
  isWithinComposer: boolean
): { score: number; signals: string[]; rejected: string | null } {
  const signals: string[] = []
  const blocked = discoveryRejectHiddenOrBlocked(el, signals)
  if (blocked) return blocked
  if (discoveryIsBlockedControl(el)) {
    return { score: 0, signals: ['blocked_control'], rejected: 'blocked_control' }
  }
  const info = discoveryReadSignals(el)
  const isButtonLike =
    info.tag === 'button' ||
    info.role === 'button' ||
    (info.tag === 'input' && (info.type === 'submit' || info.type === 'button'))
  if (!isButtonLike) return { score: 0, signals, rejected: 'not_found' }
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
  if (isWithinComposer) {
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
  if (!isWithinComposer && !signals.includes('near_composer') && !discoveryHasSendSignal(el)) {
    return { score: 0, signals: ['unrelated_form'], rejected: 'pair_mismatch' }
  }
  return { score: Math.min(100, score), signals, rejected: null }
}

/** Resolves the button candidates inside the composer, or the whole document. */
export function discoveryCollectButtonCandidates(
  input: Element | null,
  shouldScopeToComposer: boolean,
  composerHint?: Element | null,
  rootsHint?: ParentNode[]
): Element[] {
  const composer = shouldScopeToComposer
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
