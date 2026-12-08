import {
  DISCOVERY_BUTTON_MIN_SCORE,
  DISCOVERY_INPUT_MIN_SCORE,
  DISCOVERY_MIN_SCORE_GAP,
  DISCOVERY_PAIR_MIN_SCORE,
  DISCOVERY_PROBE_MAX_MUTATIONS
} from '../../../../shared/selectorDiscovery/policy.js'
import {
  discoveryCollectButtonCandidates,
  discoveryCollectInputCandidates,
  discoveryCollectRoots,
  discoveryFindComposerContainer,
  discoveryHasSendSignal,
  discoveryInPageChrome,
  discoveryIsBlockedControl,
  discoveryIsDisabled,
  discoveryIsEditableHost,
  discoveryIsTextEntryControl,
  discoveryIsVisibleElement,
  discoveryLooksLikeSearchField,
  discoveryNormalizeText,
  discoveryReadSignals,
  discoveryRejectHiddenOrBlocked,
  discoveryResolveTextEntry,
  discoveryScoreButtonCandidate,
  discoveryScoreInputCandidate
} from './dom/pickerDiscoveryCandidates.js'
import {
  discoveryComposerIsEmpty,
  discoveryComposerIsProbeable,
  discoveryDeepActiveElement,
  discoveryDiffRegion,
  discoveryLearnedEvidence,
  discoverySnapshotKey,
  discoverySnapshotRegion
} from './dom/pickerDiscoveryProbe.js'
import {
  discoveryAncestorDistance,
  discoveryBestCandidate,
  discoveryBuildBundle,
  discoveryCommonAncestor,
  discoveryCountOtherActiveComposers,
  discoveryDiscoverComposerPair,
  discoveryHasComposerMarker,
  discoveryHostChain,
  discoveryIsActiveComposer,
  discoveryLocalPath,
  discoveryPairComposerScope,
  discoveryPairEvidenceFor,
  discoveryPairRelation,
  discoverySelectorSegment
} from './dom/pickerDiscoveryRuntime.js'
import {
  buildCssCandidates,
  buildFingerprintIdentityFields,
  buildHostChain,
  buildLocalPath,
  buildSelectorSegment,
  cssEscape,
  escapeCssStringValue,
  GENERATED_TOKEN_REGEX,
  generateLocatorBundle,
  getElementInfo,
  getNthChild,
  getPrimaryAttribute,
  getSafeClassTokens,
  getSafeId,
  getVisibleText,
  inferSendLikeControl,
  isElementContentEditable,
  normalizeText,
  pickVerifiedPrimary,
  pushCandidate,
  SAFE_CLASS_TOKEN_REGEX,
  safeMatchesSelector
} from './dom/pickerDomRuntime.js'

/**
 * Picker guest-page script runs in isolation; DOM helpers are emitted as named function sources
 * in dependency order. Implementations live in pickerDomRuntime.ts (single module, no cross-file
 * value imports) so Vitest does not rewrite callees to __vite_ssr_import_* inside .toString().
 *
 * Module-level regex constants in pickerDomRuntime are not part of each function's .toString();
 * they are re-emitted here from the *same exported values*, so the guest page cannot drift from
 * the runtime (a difference here silently changes what counts as a generated class/id).
 */
const INJECTED_DOM_MODULE_PREFIX = [
  `        const GENERATED_TOKEN_REGEX = ${String(GENERATED_TOKEN_REGEX)};`,
  `        const SAFE_CLASS_TOKEN_REGEX = ${String(SAFE_CLASS_TOKEN_REGEX)};`
].join('\n')

/**
 * Emits helper functions under stable logical names.
 *
 * `fn.toString()` carries whatever name the bundler gave the binding: when two
 * modules in the same bundle coexist, esbuild renames a local `getSafeId` to
 * `getSafeId2` so a *free* reference to the global name in another module keeps
 * its meaning. Emitting `const ${fn.name} = …` then produced a script whose
 * helpers were called by names that did not exist.
 *
 * The emitted engine therefore always uses the logical names below, and every
 * helper body has its renamed dependency references rewritten back to those
 * names. This is a build-boundary fix, not a second algorithm: the function
 * bodies remain the picker's own source.
 */
function emitStableFunctions(
  parts: ReadonlyArray<readonly [stableName: string, fn: (...args: never[]) => unknown]>,
  dependencies: ReadonlyArray<readonly [stableName: string, fn: (...args: never[]) => unknown]>,
  indent: string
): string {
  const actualToStable = new Map<string, string>()
  for (const [stableName, fn] of [...dependencies, ...parts]) {
    const actualName = typeof fn.name === 'string' ? fn.name : ''
    if (actualName && actualName !== stableName) actualToStable.set(actualName, stableName)
  }
  const rewrite = (source: string): string => {
    let rewritten = source
    for (const [actual, stable] of actualToStable) {
      rewritten = rewritten.replaceAll(new RegExp(`\\b${actual}\\b`, 'g'), stable)
    }
    return rewritten
  }
  return parts
    .map(([stableName, fn]) => `${indent}const ${stableName} = ${rewrite(fn.toString())};`)
    .join('\n')
}

const STABLE_SELECTOR_PARTS = [
  ['getSafeId', getSafeId],
  ['getNthChild', getNthChild],
  ['getSafeClassTokens', getSafeClassTokens],
  ['pushCandidate', pushCandidate],
  ['isElementContentEditable', isElementContentEditable],
  ['cssEscape', cssEscape],
  ['escapeCssStringValue', escapeCssStringValue],
  ['buildCssCandidates', buildCssCandidates]
] as const

export function buildInjectedPickerDomHelpers(): string {
  const parts = [
    ['getSafeId', getSafeId],
    ['getNthChild', getNthChild],
    ['getSafeClassTokens', getSafeClassTokens],
    ['normalizeText', normalizeText],
    ['getVisibleText', getVisibleText],
    ['pushCandidate', pushCandidate],
    ['getPrimaryAttribute', getPrimaryAttribute],
    ['isElementContentEditable', isElementContentEditable],
    ['cssEscape', cssEscape],
    ['escapeCssStringValue', escapeCssStringValue],
    ['buildSelectorSegment', buildSelectorSegment],
    ['buildLocalPath', buildLocalPath],
    ['buildHostChain', buildHostChain],
    ['buildCssCandidates', buildCssCandidates],
    // Verification helpers must precede generateLocatorBundle: the emitted
    // script defines each helper as a const from fn.toString(), so every
    // name referenced inside generateLocatorBundle has to be emitted.
    ['safeMatchesSelector', safeMatchesSelector],
    ['pickVerifiedPrimary', pickVerifiedPrimary],
    ['inferSendLikeControl', inferSendLikeControl],
    ['getElementInfo', getElementInfo],
    ['buildFingerprintIdentityFields', buildFingerprintIdentityFields],
    ['generateLocatorBundle', generateLocatorBundle]
  ] as const

  return `${INJECTED_DOM_MODULE_PREFIX}\n${emitStableFunctions(parts, parts, '        ')}`
}

/**
 * Minimal subset of the picker DOM helpers needed to re-derive a *stable* CSS
 * selector for an element that the selector engine only found through a
 * fingerprint / semantic / provider recovery.
 *
 * This is what keeps self-healing free of a second selector generator: the
 * exact same `buildCssCandidates` implementation the Magic Selector persists is
 * reused verbatim, so generated-class and id filtering
 * (`GENERATED_TOKEN_REGEX`, `SAFE_CLASS_TOKEN_REGEX`) cannot drift between the
 * manual and the automatic path.
 *
 * Only the transitive callees of `buildCssCandidates` are emitted — including
 * `normalizeText` here would collide with the automation runtime's own
 * `normalizeText` from `baseHelpers`.
 */
export function buildInjectedStableSelectorHelper(): string {
  return `${INJECTED_DOM_MODULE_PREFIX}\n${emitStableFunctions(STABLE_SELECTOR_PARTS, STABLE_SELECTOR_PARTS, '    ')}`
}

/**
 * The composer-pair relation subset of the discovery runtime.
 *
 * `verifyLocator` runs in the managed view and must make the same input/button
 * relation decision as automatic discovery: a shared form or a broad composer
 * wrapper is not proof when it contains two independent editors. Emitting the
 * canonical helpers keeps the two implementations from drifting; only the
 * functions this check calls are included, not the whole discovery engine.
 */
export function buildInjectedComposerPairHelpers(): string {
  const parts = [
    ['discoveryNormalizeText', discoveryNormalizeText],
    ['discoveryIsVisibleElement', discoveryIsVisibleElement],
    ['discoveryIsEditableHost', discoveryIsEditableHost],
    ['discoveryIsTextEntryControl', discoveryIsTextEntryControl],
    ['discoveryIsDisabled', discoveryIsDisabled],
    ['discoveryFindComposerContainer', discoveryFindComposerContainer],
    ['discoveryIsActiveComposer', discoveryIsActiveComposer],
    ['discoveryCommonAncestor', discoveryCommonAncestor],
    ['discoveryAncestorDistance', discoveryAncestorDistance],
    ['discoveryCountOtherActiveComposers', discoveryCountOtherActiveComposers],
    ['discoveryPairComposerScope', discoveryPairComposerScope],
    ['discoveryHasComposerMarker', discoveryHasComposerMarker],
    ['discoveryPairEvidenceFor', discoveryPairEvidenceFor],
    ['discoveryPairRelation', discoveryPairRelation]
  ] as const
  const dependencies = [...parts, ['isElementContentEditable', isElementContentEditable]] as const
  return emitStableFunctions(parts, dependencies, '        ')
}

/**
 * The automatic discovery block.
 *
 * Emitted after the stable-selector helpers: every function below calls
 * `buildCssCandidates`, `getSafeId` or `isElementContentEditable` and expects
 * the single implementation from `pickerDomRuntime`. The `DISCOVERY_*`
 * thresholds are interpolated from `shared/selectorDiscovery/policy.ts`, so the
 * runtime cannot score with one floor while the acceptance policy uses another.
 *
 * The regex constants are intentionally NOT re-emitted here: the caller already
 * has `INJECTED_DOM_MODULE_PREFIX` from the stable-selector block, and a second
 * `const` in the same scope would be a syntax error.
 */
export function buildInjectedDiscoveryHelpers(): string {
  const parts = [
    ['discoveryNormalizeText', discoveryNormalizeText],
    ['discoveryReadSignals', discoveryReadSignals],
    ['discoveryIsVisibleElement', discoveryIsVisibleElement],
    ['discoveryIsEditableHost', discoveryIsEditableHost],
    ['discoveryIsTextEntryControl', discoveryIsTextEntryControl],
    ['discoveryIsBlockedControl', discoveryIsBlockedControl],
    ['discoveryHasSendSignal', discoveryHasSendSignal],
    ['discoveryHasComposerMarker', discoveryHasComposerMarker],
    ['discoveryLooksLikeSearchField', discoveryLooksLikeSearchField],
    ['discoveryInPageChrome', discoveryInPageChrome],
    ['discoveryIsDisabled', discoveryIsDisabled],
    ['discoveryResolveTextEntry', discoveryResolveTextEntry],
    ['discoveryCollectRoots', discoveryCollectRoots],
    ['discoveryCollectInputCandidates', discoveryCollectInputCandidates],
    ['discoveryFindComposerContainer', discoveryFindComposerContainer],
    ['discoveryRejectHiddenOrBlocked', discoveryRejectHiddenOrBlocked],
    ['discoveryScoreInputCandidate', discoveryScoreInputCandidate],
    ['discoveryScoreButtonCandidate', discoveryScoreButtonCandidate],
    ['discoveryBestCandidate', discoveryBestCandidate],
    ['discoveryCommonAncestor', discoveryCommonAncestor],
    ['discoveryAncestorDistance', discoveryAncestorDistance],
    ['discoveryIsActiveComposer', discoveryIsActiveComposer],
    ['discoveryCountOtherActiveComposers', discoveryCountOtherActiveComposers],
    ['discoveryPairComposerScope', discoveryPairComposerScope],
    ['discoveryPairEvidenceFor', discoveryPairEvidenceFor],
    ['discoveryCollectButtonCandidates', discoveryCollectButtonCandidates],
    ['discoverySelectorSegment', discoverySelectorSegment],
    ['discoveryLocalPath', discoveryLocalPath],
    ['discoveryHostChain', discoveryHostChain],
    ['discoveryBuildBundle', discoveryBuildBundle],
    ['discoveryComposerIsEmpty', discoveryComposerIsEmpty],
    ['discoveryComposerIsProbeable', discoveryComposerIsProbeable],
    ['discoveryDeepActiveElement', discoveryDeepActiveElement],
    ['discoverySnapshotRegion', discoverySnapshotRegion],
    ['discoverySnapshotKey', discoverySnapshotKey],
    ['discoveryDiffRegion', discoveryDiffRegion],
    ['discoveryDiscoverComposerPair', discoveryDiscoverComposerPair],
    ['discoveryLearnedEvidence', discoveryLearnedEvidence]
  ] as const

  const constants = [
    `    const DISCOVERY_INPUT_MIN_SCORE = ${DISCOVERY_INPUT_MIN_SCORE};`,
    `    const DISCOVERY_BUTTON_MIN_SCORE = ${DISCOVERY_BUTTON_MIN_SCORE};`,
    `    const DISCOVERY_MIN_SCORE_GAP = ${DISCOVERY_MIN_SCORE_GAP};`,
    `    const DISCOVERY_PAIR_MIN_SCORE = ${DISCOVERY_PAIR_MIN_SCORE};`,
    `    const DISCOVERY_PROBE_MAX_MUTATIONS = ${DISCOVERY_PROBE_MAX_MUTATIONS};`
  ].join('\n')

  return `${constants}\n${emitStableFunctions(parts, [...STABLE_SELECTOR_PARTS, ...parts], '    ')}`
}
