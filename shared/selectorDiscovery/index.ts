/**
 * Public surface of the automatic Magic Selector discovery contract.
 *
 * Kept as a small barrel so both processes import one path and the generated
 * runtime mirrors a single module's constants.
 */
export {
  DISCOVERY_BUTTON_MIN_SCORE,
  DISCOVERY_INPUT_MIN_SCORE,
  DISCOVERY_MIN_SCORE_GAP,
  DISCOVERY_PAIR_MIN_SCORE,
  discoveryRepairConfidence,
  evaluateDiscoveryResult,
  isBehavioralEvidenceStrong,
  isDifferentialEvidenceUsable
} from './policy.js'
export type {
  DiscoveryVerdict,
  SelectorDiscoveryRequestOptions,
  SelectorDiscoveryResult
} from './types.js'
