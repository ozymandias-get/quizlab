/**
 * Wire contract of the automatic Magic Selector discovery.
 *
 * Discovery runs inside the page that actually renders the composer (the
 * Chrome tab or the managed Electron view), so everything that crosses a
 * process boundary has to be serializable. No `Element`, no text content and
 * no user input ever travels here: only element identity attributes, scores and
 * strategy names.
 *
 * The same shapes are returned by:
 *   - the generated Chrome selector engine (`QuizlabSelectorEngine.discoverComposerPair`),
 *   - the Electron discovery generator (`generateDiscoverComposerScript`),
 *   - the behavioral learner.
 *
 * They are also what `shared/selectorDiscovery/policy.ts` evaluates before any
 * automatic candidate may be treated as trustworthy.
 */
import type { AutomationElementFingerprint } from '../types/automation.js'

/** Locator identity kept while the other half of a pair is discovered. */
interface DiscoveryPreservedLocator {
  selector: string
  candidates?: string[]
  fingerprint?: AutomationElementFingerprint | null
}

/** Options accepted by a managed-view automatic discovery request. */
export interface SelectorDiscoveryRequestOptions {
  /** The exact managed view the send targets; preferred over host lookup. */
  viewId?: string
  /** Effective submit mode of the platform config (validated by the caller). */
  submitMode?: string
  /**
   * Locators the renderer considers genuinely missing (effective config).
   * Without it, only the stored config can be inspected.
   */
  missingFields?: Array<'input' | 'button'>
  /**
   * The effective composer locator the send will keep when only the button is
   * missing. Bounded identity only; validated in the managed view.
   */
  preservedInput?: DiscoveryPreservedLocator | null
  /**
   * The effective send button the send will keep when only the input is
   * missing. Verified in the managed view and paired with the discovered
   * composer before the input is stored.
   */
  preservedButton?: DiscoveryPreservedLocator | null
}

/** Which stage produced an observation. */
type SelectorDiscoveryStage = 'semantic' | 'pair' | 'differential' | 'behavioral' | 'manual'

/** A locator bundle exactly in the shape the existing transfer already uses. */
interface DiscoveryLocatorBundle {
  selector: string
  candidates: string[]
  fingerprint: AutomationElementFingerprint
}

/** Why a candidate was rejected, kept as a bounded enum for diagnostics. */
type DiscoveryRejectReason =
  | 'not_found'
  | 'hidden'
  | 'blocked_control'
  | 'search_field'
  | 'nested_editable'
  | 'ambiguous'
  | 'score_below_threshold'
  | 'gap_below_threshold'
  | 'pair_mismatch'
  | 'detached'

/** One scored candidate. `score` is 0..100 after clamping. */
interface DiscoveryCandidateEvidence {
  /** The resolved selector of the element, when one could be built. */
  selector: string | null
  score: number
  /** Best score minus runner-up score, or the score itself for a lone candidate. */
  scoreGap: number
  /** Number of candidates that were considered for this role. */
  candidateCount: number
  /** Semantic signals that contributed, never their values. */
  signals: string[]
  /** True when the element's ancestors made it unsafe (search header, dialog twin). */
  rejected: DiscoveryRejectReason | null
}

/** Relationship evidence between the composer input and the send control. */
export interface DiscoveryPairEvidence {
  /** 0..100 relation score. */
  score: number
  /** True when the two elements cannot belong to the same composer. */
  rejected: boolean
  /** Reasons the pair was considered related, never page text. */
  signals: string[]
  /** Depth of the lowest common ancestor (0 = same element, 1 = siblings). */
  commonAncestorDepth: number
  /** Chebyshev distance between the two rectangles, rounded. */
  visualDistance: number
  /** True when both elements resolved inside the same composer container. */
  sameComposerContainer: boolean
  /** True when both elements resolve inside the same form. */
  sameForm: boolean
}

/** Differential DOM evidence collected by the bounded composer probe. */
export interface DiscoveryDifferentialEvidence {
  /** `static` means no write was attempted. */
  phase: 'static' | 'probe_skipped' | 'probe_ran'
  /** Why the probe did not run, when it did not. */
  skipReason:
    | 'not_needed'
    | 'composer_not_found'
    | 'composer_not_empty'
    | 'user_interacting'
    | 'site_unsafe'
    | 'navigated'
    | 'timeout'
    | null
  /** How many mutations the bounded observer saw inside the composer region. */
  mutationCount: number
  /** Number of interactive controls that appeared while the composer was filled. */
  appearedControls: number
  /** Number of interactive controls that disappeared. */
  disappearedControls: number
  /** Number of controls whose disabled state flipped from disabled to enabled. */
  enabledControls: number
  /** Number of controls whose disabled state flipped from enabled to disabled. */
  disabledControls: number
  /** True when the probe restored the composer to its exact prior empty state. */
  cleanedUp: boolean
  /** True when the document changed under the probe and the observation was dropped. */
  navigated: boolean
  /**
   * True when the control the discovery selected is the one the probe made
   * appear (or enable). Absent for observations that predate this evidence.
   */
  selectedControlAppeared?: boolean
}

/** Behavioral evidence accumulated from real, trusted user interaction. */
interface DiscoveryBehavioralEvidence {
  /** Trusted focus landed inside the resolved composer. */
  composerFocused: boolean
  /** Trusted input/IME activity happened in the composer. */
  composerEdited: boolean
  /** A trusted click on the candidate send control was observed. */
  sendControlClicked: boolean
  /** A trusted Enter key interaction was observed while the composer was focused. */
  enterPressed: boolean
  /** The composer became empty after the interaction. */
  composerCleared: boolean
  /** The conversation region changed independently of the composer. */
  conversationChanged: boolean
  /** The candidate control was independently verified as send-like. */
  sendControlConfirmed: boolean
  /** Number of independent evidence groups that agreed. */
  independentSignals: number
}

/** A complete discovery observation. */
export interface SelectorDiscoveryResult {
  stage: SelectorDiscoveryStage
  input: DiscoveryLocatorBundle | null
  button: DiscoveryLocatorBundle | null
  inputEvidence: DiscoveryCandidateEvidence | null
  buttonEvidence: DiscoveryCandidateEvidence | null
  pairEvidence: DiscoveryPairEvidence | null
  differential: DiscoveryDifferentialEvidence | null
  behavioral: DiscoveryBehavioralEvidence | null
  /** Deep link to the document the observation was made in. */
  href: string
  /** True when discovery was cancelled by a navigation or an abort signal. */
  cancelled: boolean
}

/** The evaluation verdict for one observation. */
export type DiscoveryVerdict =
  | 'existing_ok'
  | 'detected'
  | 'input_only'
  | 'needs_manual'
  | 'ambiguous'
  | 'rejected'
  | 'cancelled'
