import type * as discoveryCandidates from './pickerDiscoveryCandidates.js'

/**
 * Measures composer state and bounded changes for discovery probes in the guest page.
 *
 * Electron and Chrome both serialize these functions with toString().
 * injectedPickerDom binds the declared names in the guest script. Value imports
 * would be rewritten by Vitest and would leave unresolved module references
 * in the serialized functions.
 */
declare function isElementContentEditable(el: Element): boolean
declare const discoveryIsDisabled: typeof discoveryCandidates.discoveryIsDisabled
declare const discoveryIsVisibleElement: typeof discoveryCandidates.discoveryIsVisibleElement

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
