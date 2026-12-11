/**
 * Self-healing: turn runtime repair evidence into a staged / promoted config
 * patch.
 *
 * This is the renderer-side half of the loop. It is deliberately a **pure**
 * function: it takes the current saved config plus the diagnostics of a real
 * send and returns either `null` ("nothing meaningful happened") or a patch to
 * persist. Persistence itself lives in `applySelectorRepair.ts`.
 *
 * All policy decisions come from `shared/selectorRepair/`, which is the
 * cross-process source of truth shared with the injected runtime and the
 * electron sanitizer. Nothing here re-implements a threshold.
 */
import {
  advanceRepairCandidate,
  buildPromotedSelectors,
  buildRepairCandidateId,
  classifyRepairEligibility,
  getLocatorSelectorKeys,
  getRepairCandidate,
  isPersistableSelector,
  isPromotionEligible,
  isRepairFlapping,
  normalizeConfidenceLevel,
  normalizeLookupStrategy
} from '@shared-core/selectorRepair'
import type {
  AiSelectorConfig,
  AutomationExecutionDiagnostics,
  AutomationLookupStrategy,
  AutomationSelectorDiagnostics,
  ConfidenceLevel,
  SelectorLastRepair,
  SelectorRepairCandidate,
  SelectorRepairKind,
  SelectorRepairReason
} from '@shared-core/types'

const REPAIR_KINDS: readonly SelectorRepairKind[] = ['input', 'button']

interface RepairEvaluationInput {
  config: AiSelectorConfig
  diagnostics: AutomationExecutionDiagnostics
  now?: number
}

interface RepairEvaluation {
  /** The config patch to persist. */
  patch: AiSelectorConfig
  /** False when nothing meaningful changed and no write is warranted. */
  shouldPersist: boolean
  /** Human-readable reason per locator, for `[SelectorRepair]` logging. */
  reasons: Record<SelectorRepairKind, SelectorRepairReason>
  /** True when at least one locator was promoted to the primary selector. */
  promoted: boolean
}

const EMPTY_REASONS: Record<SelectorRepairKind, SelectorRepairReason> = {
  input: 'not_recovered',
  button: 'not_recovered'
}

/**
 * True when this send recovered the locator through the staged candidate
 * itself (its declared selector or one of its bounded alternatives).
 */
function isStagedMatched(
  staged: SelectorRepairCandidate | null,
  isRecovered: boolean | undefined,
  matchedSelector: string | null | undefined
): boolean {
  return Boolean(
    isRecovered === true &&
    staged &&
    matchedSelector &&
    (staged.selector === matchedSelector ||
      (Array.isArray(staged.candidates) && staged.candidates.includes(matchedSelector)))
  )
}

/**
 * Locator-fingerprint source for a candidate.
 *
 * The primary identity lives in `inputFingerprint` / `buttonFingerprint`; a
 * staged candidate keeps its own identity in `repair[field].sourceFingerprint`.
 * The two must never substitute for each other.
 */
function getSourceFingerprint(
  config: AiSelectorConfig,
  kind: SelectorRepairKind,
  diagnostics: AutomationSelectorDiagnostics | undefined,
  previous?: SelectorRepairCandidate | null
): AiSelectorConfig['inputFingerprint'] {
  const primary = getLocatorFingerprint(config, kind)
  const staged = config.repair?.[kind] ?? null
  const hasStagedMatch = isStagedMatched(
    staged,
    diagnostics?.recovered,
    diagnostics?.matchedSelector
  )
  // A staged selector carries its own identity. When the runtime resolved that
  // staged selector, the primary fingerprint must not replace it: the two may
  // describe different elements and the next send would then reject the staged
  // selector against the primary's identity.
  if (hasStagedMatch && staged?.sourceFingerprint) return staged.sourceFingerprint
  // A first-discovery candidate may be staged before any primary/fingerprint
  // exists. Reusing the candidate's own fingerprint keeps its identity stable so
  // real successes accumulate instead of resetting the streak every send.
  return primary ?? previous?.sourceFingerprint ?? null
}

function getLocatorDiagnostics(
  diagnostics: AutomationExecutionDiagnostics,
  kind: SelectorRepairKind
) {
  return kind === 'input' ? diagnostics.input : diagnostics.button
}

/**
 * Identity equality under the canonical repair policy. A selector string alone
 * is not identity: the same CSS selector can describe a different element after
 * a site change, and a changed fingerprint must be able to repair it.
 */
function sameFingerprintIdentity(
  a: AiSelectorConfig['inputFingerprint'],
  b: AiSelectorConfig['inputFingerprint']
): boolean {
  const key = (fingerprint: AiSelectorConfig['inputFingerprint']) =>
    buildRepairCandidateId({
      selector: '',
      strategy: 'candidate',
      fingerprint: fingerprint ?? null
    })
  return key(a) === key(b)
}

function getLocatorFingerprint(
  config: AiSelectorConfig,
  kind: SelectorRepairKind
): AiSelectorConfig['inputFingerprint'] {
  return kind === 'input' ? (config.inputFingerprint ?? null) : (config.buttonFingerprint ?? null)
}

/**
 * Evaluates one locator's repair evidence against the current staged state.
 * Returns the next candidate plus whether the reason blocks staging entirely.
 */
function evaluateLocator(params: {
  config: AiSelectorConfig
  diagnostics: AutomationExecutionDiagnostics
  kind: SelectorRepairKind
  now: number
}): {
  candidate: SelectorRepairCandidate | null
  reason: SelectorRepairReason
  shouldPersist: boolean
} {
  const { config, diagnostics, kind, now } = params
  const locatorDiagnostics = getLocatorDiagnostics(diagnostics, kind)
  if (!locatorDiagnostics) {
    return { candidate: null, reason: 'not_recovered', shouldPersist: false }
  }

  const strategy: AutomationLookupStrategy =
    normalizeLookupStrategy(locatorDiagnostics.repairStrategy ?? locatorDiagnostics.strategy) ??
    'none'
  const confidenceLevel: ConfidenceLevel =
    normalizeConfidenceLevel(locatorDiagnostics.confidenceLevel) ?? 'low'
  const confidenceScore =
    typeof locatorDiagnostics.confidenceScore === 'number' ? locatorDiagnostics.confidenceScore : 0
  const reportedStableSelector = isPersistableSelector(locatorDiagnostics.stableSelector)
    ? (locatorDiagnostics.stableSelector as string)
    : null
  const matchedSelector = isPersistableSelector(locatorDiagnostics.matchedSelector)
    ? (locatorDiagnostics.matchedSelector as string)
    : null
  const staged = config.repair?.[kind] ?? null
  const hasStagedMatch = isStagedMatched(staged, locatorDiagnostics.recovered, matchedSelector)
  // The runtime may resolve any bounded alternative of the same staged bundle.
  // The candidate's declared selector is the stable identity for the streak;
  // using the particular alternative that won this send would reset the
  // counter every time the browser picked a different alias for one element.
  const stagedIdentitySelector =
    hasStagedMatch && staged?.selector && isPersistableSelector(staged.selector)
      ? staged.selector
      : null
  const stableSelector = stagedIdentitySelector ?? reportedStableSelector

  const verdict = classifyRepairEligibility({
    kind,
    strategy,
    confidenceScore,
    confidenceLevel,
    stableSelector,
    ambiguous: locatorDiagnostics.ambiguous === true,
    unstableSelector: locatorDiagnostics.unstableSelector === true,
    // The send-control blocklist is enforced inside the runtime (which owns the
    // shared regex) and surfaces as an ineligible verdict; re-checked here so a
    // hand-built diagnostics object cannot bypass it.
    blockedSendControl: locatorDiagnostics.repairReason === 'blocked_send_control',
    operationSucceeded: locatorDiagnostics.operationSucceeded === true
  })

  if (!verdict.eligible || !stableSelector) {
    return { candidate: null, reason: verdict.reason, shouldPersist: false }
  }

  // The recovery resolved to the selector that is already the primary: there is
  // nothing to heal, so nothing is staged. This is the steady state after a
  // promotion and must not keep the counter alive forever.
  //
  // The exception is the same CSS selector under a new identity: the user
  // re-picked the locator and the element's fingerprint changed. Selector-string
  // equality must not hide that repair, or the stale primary fingerprint would
  // keep rejecting the element at runtime.
  const previous = getRepairCandidate(config.repair, kind)
  const sourceFingerprint = getSourceFingerprint(config, kind, locatorDiagnostics, previous)
  const primaryKey = getLocatorSelectorKeys(kind).primary
  const isPrimarySelector = config[primaryKey] === stableSelector
  const primaryFingerprint = getLocatorFingerprint(config, kind)
  const hasIdentityChanged =
    hasStagedMatch && !sameFingerprintIdentity(sourceFingerprint, primaryFingerprint)
  if (isPrimarySelector && !hasIdentityChanged) {
    return { candidate: null, reason: 'selector_unchanged', shouldPersist: false }
  }

  // `diagnostics.strategy` is 'cache' on a warm-cache hit; the original recovery
  // strategy travels in the evidence snapshot, which the runtime also mirrors
  // onto `repairReason`. When only a strategy name is available we keep the
  // reported one and refuse to stage anything we cannot classify.
  const candidateId = buildRepairCandidateId({
    selector: stableSelector,
    strategy,
    fingerprint: sourceFingerprint
  })

  const advanced = advanceRepairCandidate({
    previous,
    candidateId,
    selector: stableSelector,
    strategy,
    confidenceScore,
    confidenceLevel,
    now,
    sourceFingerprint
  })

  return {
    candidate: advanced.candidate,
    reason: verdict.reason,
    // Every staged observation is persisted, without exception.
    //
    // An earlier version only wrote on an identity change and on every Nth
    // success, reasoning that a counter ticking from 2 to 3 could be
    // recomputed. It cannot: the *next* send re-reads the persisted config, so a
    // skipped write pins the counter forever and the 1 → 2 → 2 → 2 chain never
    // reaches the threshold. With SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD = 3 the
    // cost of being correct is at most two small writes before the promotion
    // write, and correctness has to win over config churn.
    shouldPersist: true
  }
}

/**
 * Applies the staged → promoted transition for one locator.
 */
function promoteLocator(params: {
  config: AiSelectorConfig
  kind: SelectorRepairKind
  candidate: SelectorRepairCandidate
  now: number
}): { patch: AiSelectorConfig; promoted: boolean; blocked: boolean } {
  const { config, kind, candidate, now } = params
  const keys = getLocatorSelectorKeys(kind)
  const currentPrimary = config[keys.primary] ?? null
  const currentCandidates = config[keys.candidates] ?? null
  const currentFingerprint = getLocatorFingerprint(config, kind)

  if (!isPromotionEligible(candidate, kind)) {
    return { patch: {}, promoted: false, blocked: false }
  }

  if (
    currentPrimary === candidate.selector &&
    sameFingerprintIdentity(candidate.sourceFingerprint, currentFingerprint)
  ) {
    // Already the persisted primary with the same identity (re-promotion after a
    // restart). Nothing to rewrite; the repair marker is already on disk from
    // the first promotion.
    return { patch: {}, promoted: false, blocked: false }
  }

  if (
    isRepairFlapping({
      lastRepair: config.lastRepair ?? null,
      kind,
      candidateSelector: candidate.selector as string,
      now
    })
  ) {
    // Anti-flap: a second, different selector may not replace a very recent
    // repair. The runtime already worked; the user gets a re-pick hint instead
    // of an endless selector rewrite loop.
    return { patch: { health: 'needs_repick' }, promoted: false, blocked: true }
  }

  const promoted = buildPromotedSelectors({
    currentPrimary,
    currentCandidates,
    repairSelector: candidate.selector as string,
    // The bounded alternatives were verified against the same element in
    // Chrome. Promotion must carry them with the new primary instead of
    // leaving only the old primary chain behind.
    repairCandidates: candidate.candidates ?? null
  })
  const fingerprintKey: 'inputFingerprint' | 'buttonFingerprint' =
    kind === 'input' ? 'inputFingerprint' : 'buttonFingerprint'

  // Record the promotion. `lastRepair` is the only durable trace of it, and two
  // things depend on it: the flapping guard on the *next* drift, and the
  // "Auto-repaired" state the Settings panel shows. The other locator's entry is
  // preserved because input and button promote independently.
  const lastRepair = {
    ...(config.lastRepair ?? {}),
    repairedAt: now,
    ...(kind === 'input'
      ? {
          inputSelector: promoted.primary,
          baseInputSelector: currentPrimary ?? null,
          inputStrategy: candidate.strategy
        }
      : {
          buttonSelector: promoted.primary,
          baseButtonSelector: currentPrimary ?? null,
          buttonStrategy: candidate.strategy
        })
  } satisfies SelectorLastRepair

  return {
    patch: {
      [keys.primary]: promoted.primary,
      [keys.candidates]: promoted.candidates,
      // The new primary keeps the identity it was verified with. Leaving the
      // old primary's fingerprint here would make the runtime reject the very
      // selector that just earned three successes.
      [fingerprintKey]: candidate.sourceFingerprint ?? null,
      health: 'repaired',
      lastRepair
    },
    promoted: true,
    blocked: false
  }
}

/**
 * Main entry: evaluate repair evidence for both locators and return the patch to
 * persist, or `null` when the send produced no repair-worthy transition.
 */
export function evaluateSelectorRepairEvidence(
  input: RepairEvaluationInput
): RepairEvaluation | null {
  const { config, diagnostics } = input
  const now = input.now ?? Date.now()

  const reasons: Record<SelectorRepairKind, SelectorRepairReason> = { ...EMPTY_REASONS }
  const nextRepair: AiSelectorConfig['repair'] = {
    input: config.repair?.input ?? null,
    button: config.repair?.button ?? null
  }
  const repairIntent: NonNullable<AiSelectorConfig['repairIntent']> = {
    baseTimestamp:
      typeof (config as AiSelectorConfig & { timestamp?: unknown }).timestamp === 'number'
        ? ((config as AiSelectorConfig & { timestamp?: number }).timestamp as number)
        : 0
  }
  const patch: AiSelectorConfig = {}
  let shouldPersist = false
  let isPromoted = false
  let shouldRepick = false
  // A staged counter only reaches disk when it actually moved (a fresh
  // observation) or when a previously staged candidate was dropped. A healthy
  // primary produces no candidate and therefore no write at all, so the normal
  // path stays churn-free.
  let hasRepairStateChanged = false

  for (const kind of REPAIR_KINDS) {
    const evaluated = evaluateLocator({ config, diagnostics, kind, now })
    reasons[kind] = evaluated.reason

    if (!evaluated.candidate) {
      // A refused recovery must not leave a stale staged candidate behind: the
      // evidence says "this recovery is not trustworthy", so the old streak is
      // dropped instead of being carried into the next send. A plain
      // "not recovered" (nothing drifted) is silent — that is the common case
      // and must not cause a config write.
      if (config.repair?.[kind] && evaluated.reason !== 'not_recovered') {
        nextRepair[kind] = null
        repairIntent[kind] = 'clear'
        hasRepairStateChanged = true
        shouldPersist = true
      }
      continue
    }

    nextRepair[kind] = {
      ...evaluated.candidate,
      baseSelector: evaluated.candidate.baseSelector ?? config[kind] ?? null
    }
    if (evaluated.shouldPersist) {
      repairIntent[kind] = 'update'
      hasRepairStateChanged = true
      shouldPersist = true
    }

    const promotion = promoteLocator({ config, kind, candidate: evaluated.candidate, now })
    if (promotion.blocked) {
      reasons[kind] = 'flapping_repair'
      shouldRepick = true
      continue
    }
    if (promotion.promoted) {
      isPromoted = true
      repairIntent[kind] = 'promote'
      shouldPersist = true
      hasRepairStateChanged = true
      Object.assign(patch, promotion.patch)
      // A promoted selector is the new baseline: clear the staged counter so the
      // next drift starts from zero instead of immediately re-promoting.
      nextRepair[kind] = null
      continue
    }
    if (Object.keys(promotion.patch).length > 0) {
      Object.assign(patch, promotion.patch)
      shouldPersist = true
    }
  }

  const repairState = nextRepair.input || nextRepair.button ? nextRepair : null
  if (
    hasRepairStateChanged &&
    JSON.stringify(repairState) !== JSON.stringify(config.repair ?? null)
  ) {
    patch.repair = repairState
    if (repairIntent.input || repairIntent.button) {
      patch.repairIntent = repairIntent
    }
    shouldPersist = true
  }

  if (shouldRepick && config.health !== 'needs_repick') {
    patch.health = 'needs_repick'
    shouldPersist = true
  }

  if (!shouldPersist) {
    return null
  }

  return { patch, shouldPersist, reasons, promoted: isPromoted }
}
