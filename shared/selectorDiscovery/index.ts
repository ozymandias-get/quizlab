/**
 * Public surface of the automatic Magic Selector discovery contract.
 *
 * Kept as a small barrel so both processes import one path and the generated
 * runtime mirrors a single module's constants.
 */
export {
  clampDiscoveryScore,
  DISCOVERY_BEHAVIOR_MIN_SIGNALS,
  DISCOVERY_BUTTON_MIN_SCORE,
  DISCOVERY_INPUT_MIN_SCORE,
  DISCOVERY_LEARNING_SESSION_MS,
  DISCOVERY_MIN_SCORE_GAP,
  DISCOVERY_PAIR_MIN_SCORE,
  DISCOVERY_PROBE_MAX_MUTATIONS,
  DISCOVERY_PROBE_WINDOW_MS,
  discoveryRepairConfidence,
  evaluateDiscoveryResult,
  isBehavioralEvidenceStrong,
  isDifferentialEvidenceUsable,
  isDiscoveryCandidateStrong,
  isDiscoveryPairStrong
} from './policy.js'
export type {
  DiscoveryBehavioralEvidence,
  DiscoveryCandidateEvidence,
  DiscoveryDifferentialEvidence,
  DiscoveryLocatorBundle,
  DiscoveryPairEvidence,
  DiscoveryRejectReason,
  DiscoveryVerdict,
  SelectorDiscoveryResult,
  SelectorDiscoveryStage
} from './types.js'
