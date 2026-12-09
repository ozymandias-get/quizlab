import type * as discoveryCandidates from './pickerDiscoveryCandidates.js'

/**
 * Pairs composer and send-control candidates and builds their locator bundles in the guest page.
 *
 * Electron and Chrome both serialize these functions with toString().
 * injectedPickerDom binds the declared names in the guest script. Value imports
 * would be rewritten by Vitest and would leave unresolved module references
 * in the serialized functions.
 */
declare const DISCOVERY_BUTTON_MIN_SCORE: number
declare const DISCOVERY_INPUT_MIN_SCORE: number
declare const DISCOVERY_MIN_SCORE_GAP: number
declare const DISCOVERY_PAIR_MIN_SCORE: number
declare function buildCssCandidates(el: Element, kind: 'input' | 'button'): string[]
declare function cssEscape(value: string): string
declare function escapeCssStringValue(value: string): string
declare function getNthChild(el: Element): number | null
declare function getSafeClassTokens(el: Element): string[]
declare function getSafeId(el: Element): string | null
declare function isElementContentEditable(el: Element): boolean
declare const discoveryCollectButtonCandidates: typeof discoveryCandidates.discoveryCollectButtonCandidates
declare const discoveryCollectInputCandidates: typeof discoveryCandidates.discoveryCollectInputCandidates
declare const discoveryCollectRoots: typeof discoveryCandidates.discoveryCollectRoots
declare const discoveryFindComposerContainer: typeof discoveryCandidates.discoveryFindComposerContainer
declare const discoveryHasSendSignal: typeof discoveryCandidates.discoveryHasSendSignal
declare const discoveryIsDisabled: typeof discoveryCandidates.discoveryIsDisabled
declare const discoveryIsEditableHost: typeof discoveryCandidates.discoveryIsEditableHost
declare const discoveryIsTextEntryControl: typeof discoveryCandidates.discoveryIsTextEntryControl
declare const discoveryIsVisibleElement: typeof discoveryCandidates.discoveryIsVisibleElement
declare const discoveryScoreButtonCandidate: typeof discoveryCandidates.discoveryScoreButtonCandidate
declare const discoveryScoreInputCandidate: typeof discoveryCandidates.discoveryScoreInputCandidate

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
  const isSameForm = Boolean(inputForm && buttonForm && inputForm === buttonForm)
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
  const isSameComposerContainer = Boolean(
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
  if (isSameForm) {
    score += 40
    signals.push('same_form')
  }
  if (isSameComposerContainer) {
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

  const isRootLevel =
    !ancestor || ancestor === document.body || ancestor === document.documentElement
  // A shared document root proves nothing on its own. Without a composer
  // container, a form or real visual proximity, the two elements are unrelated.
  if (!isSameComposerContainer && !isSameForm && isRootLevel && visualDistance > 300) {
    return {
      score: 0,
      rejected: true,
      signals: [...signals, 'unrelated_regions'],
      commonAncestorDepth: depth,
      visualDistance,
      sameComposerContainer: isSameComposerContainer,
      sameForm: isSameForm
    }
  }
  return {
    score: Math.min(100, score),
    rejected: false,
    signals,
    commonAncestorDepth: depth,
    visualDistance,
    sameComposerContainer: isSameComposerContainer,
    sameForm: isSameForm
  }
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
