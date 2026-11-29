/**
 * Deterministic acceptance policy for automatic selector discovery.
 *
 * This module is the single source of truth for every threshold the injected
 * discovery runtime mirrors. The runtime only *measures*; the decision to call
 * a pair trustworthy, to stage it, or to fall back to the manual picker is made
 * here so it can be unit-tested without a DOM.
 *
 * Design rules:
 *   - A lone high score is not enough. The runner-up gap must prove the choice
 *     was not an arbitrary twin (duplicate composers, mobile/desktop copies).
 *   - A pair needs independent relation evidence, not just "both were found".
 *   - Behavioral evidence can only ever *strengthen* a verdict; it cannot
 *     replace semantic or pair evidence on its own.
 *   - Nothing here writes; persistence is a separate, staged decision.
 */
import type {
  DiscoveryDifferentialEvidence,
  DiscoveryPairEvidence,
  DiscoveryVerdict,
  SelectorDiscoveryResult
} from './types.js'

/** Minimum score for a composer input to be considered at all. */
export const DISCOVERY_INPUT_MIN_SCORE = 55

/** Minimum score for a send control to be considered at all. */
export const DISCOVERY_BUTTON_MIN_SCORE = 50

/** Minimum gap between the best and the runner-up candidate. */
export const DISCOVERY_MIN_SCORE_GAP = 15

/** Minimum relation score for an input/button pair. */
export const DISCOVERY_PAIR_MIN_SCORE = 55

/** Maximum mutations the bounded probe observer records before it stops. */
export const DISCOVERY_PROBE_MAX_MUTATIONS = 120

/** How long the differential probe observes the composer region. */
export const DISCOVERY_PROBE_WINDOW_MS = 1200

/** How long a behavioral learning session may stay installed. */
export const DISCOVERY_LEARNING_SESSION_MS = 10 * 60 * 1000

/** Independent evidence groups required before behavioral promotion. */
export const DISCOVERY_BEHAVIOR_MIN_SIGNALS = 2

/** Score assigned to a candidate that passed every gate (0..100). */
export function clampDiscoveryScore(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 100) return 100
  return Math.round(value)
}

/**
 * A candidate is usable only when its own score clears the floor, it is not
 * ambiguous against a twin, and it was not rejected by a safety rule.
 */
export function isDiscoveryCandidateStrong(params: {
  score: number
  scoreGap: number
  rejected: boolean
  minScore: number
}): boolean {
  if (params.rejected) return false
  if (params.score < params.minScore) return false
  return params.scoreGap >= DISCOVERY_MIN_SCORE_GAP
}

/** A pair is usable only when the relation evidence independently agrees. */
export function isDiscoveryPairStrong(evidence: DiscoveryPairEvidence | null): boolean {
  if (!evidence) return false
  if (evidence.rejected) return false
  return evidence.score >= DISCOVERY_PAIR_MIN_SCORE
}

/**
 * True when a button found only by the differential probe may be trusted.
 *
 * A probe that changed something but could not clean up must never be trusted:
 * the page state is no longer the one that was measured.
 */
export function isDifferentialEvidenceUsable(
  evidence: DiscoveryDifferentialEvidence | null
): boolean {
  if (!evidence) return false
  if (evidence.navigated) return false
  if (evidence.phase === 'probe_ran' && !evidence.cleanedUp) return false
  // When the probe records which control its write revealed, that control has to
  // be the one discovery selected. Evidence gathered from a different element is
  // not proof for this candidate.
  if (evidence.phase === 'probe_ran' && evidence.selectedControlAppeared === false) return false
  return evidence.appearedControls > 0 || evidence.enabledControls > 0
}

/**
 * True when the learned interaction produced enough independent evidence.
 *
 * `composerCleared` alone is explicitly not enough: Enter can clear a composer
 * without a send (e.g. a multiline editor), and a navigation can clear it for
 * unrelated reasons. At least two independent groups must agree, one of which
 * has to be a send signal.
 */
export function isBehavioralEvidenceStrong(
  result: SelectorDiscoveryResult,
  minSignals: number = DISCOVERY_BEHAVIOR_MIN_SIGNALS
): boolean {
  const evidence = result.behavioral
  if (!evidence) return false
  if (!result.input || !result.button) return false
  if (evidence.independentSignals < minSignals) return false
  if (!evidence.sendControlClicked && !evidence.enterPressed) return false
  if (!evidence.composerCleared && !evidence.conversationChanged) return false
  if (!evidence.sendControlConfirmed) return false
  return isDiscoveryPairStrong(result.pairEvidence)
}

/**
 * The one place that maps a raw observation to a verdict.
 *
 * `hasWorkingConfig` short-circuits everything: an existing working selector is
 * always preferred, exactly like the runtime does.
 */
export function evaluateDiscoveryResult(params: {
  result: SelectorDiscoveryResult
  hasWorkingConfig: boolean
}): DiscoveryVerdict {
  const { result, hasWorkingConfig } = params
  if (hasWorkingConfig) return 'existing_ok'
  if (result.cancelled) return 'cancelled'

  const inputStrong = Boolean(
    result.input &&
    result.inputEvidence &&
    isDiscoveryCandidateStrong({
      score: result.inputEvidence.score,
      scoreGap: result.inputEvidence.scoreGap,
      rejected: result.inputEvidence.rejected !== null,
      minScore: DISCOVERY_INPUT_MIN_SCORE
    })
  )
  const buttonStrong = Boolean(
    result.button &&
    result.buttonEvidence &&
    isDiscoveryCandidateStrong({
      score: result.buttonEvidence.score,
      scoreGap: result.buttonEvidence.scoreGap,
      rejected: result.buttonEvidence.rejected !== null,
      minScore: DISCOVERY_BUTTON_MIN_SCORE
    })
  )

  const buttonNotHardRejected = !result.buttonEvidence || result.buttonEvidence.rejected === null

  if (inputStrong && buttonStrong) {
    if (!isDiscoveryPairStrong(result.pairEvidence)) return 'ambiguous'
    // A static pair is enough when both candidates were independently strong.
    return 'detected'
  }

  // Differential evidence can supply the button only when the input itself was
  // strong: a probe is never run on an unidentified composer.
  if (
    inputStrong &&
    !buttonStrong &&
    buttonNotHardRejected &&
    result.button &&
    isDifferentialEvidenceUsable(result.differential)
  ) {
    if (!isDiscoveryPairStrong(result.pairEvidence)) return 'ambiguous'
    return 'detected'
  }

  // Behavioral evidence is only a fallback for the button when the pair itself
  // was already isolated by semantic + pair analysis.
  if (inputStrong && !buttonStrong && buttonNotHardRejected && isBehavioralEvidenceStrong(result)) {
    return 'detected'
  }

  // An input that is strong while a button candidate exists but cannot be told
  // apart from a twin is ambiguity, not "the button is just missing".
  if (
    inputStrong &&
    !buttonStrong &&
    result.button &&
    result.buttonEvidence &&
    (result.buttonEvidence.rejected !== null ||
      result.buttonEvidence.scoreGap < DISCOVERY_MIN_SCORE_GAP)
  ) {
    return 'ambiguous'
  }

  if (inputStrong) return 'input_only'
  if (result.inputEvidence?.rejected === 'ambiguous') return 'ambiguous'
  return 'needs_manual'
}

/**
 * The score an automatically discovered candidate reports to the self-healing
 * pipeline. It is deliberately below a *manual* pick's trust: the caller must
 * still feed it through the staged promotion rules.
 */
export function discoveryRepairConfidence(score: number): {
  confidenceScore: number
  confidenceLevel: 'high' | 'medium' | 'low'
} {
  const clamped = clampDiscoveryScore(score)
  if (clamped >= 80) return { confidenceScore: clamped, confidenceLevel: 'high' }
  if (clamped >= DISCOVERY_INPUT_MIN_SCORE)
    return { confidenceScore: clamped, confidenceLevel: 'medium' }
  return { confidenceScore: clamped, confidenceLevel: 'low' }
}
