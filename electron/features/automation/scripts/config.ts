import type { AutomationConfig } from '@shared-core/types'

import { normalizeSubmitMode } from '../../../../shared/selectorConfig.js'

interface ScriptLookupConfig {
  selectors: string[]
  /** Identity of the saved primary/candidate lookup, never the staged one. */
  fingerprint: AutomationConfig['inputFingerprint']
  /** The saved primary, or null when only candidates/staged selectors exist. */
  primary?: string | null
  /** Saved primary/candidate selectors, so a staged alias cannot be confused with them. */
  primarySelectors?: string[]
  /** The first staged repair selector: resolving it is a recovery. */
  repairSelector?: string | null
  /** Every staged selector, including bounded alternatives. */
  repairSelectors?: string[]
  /** Identity belonging to the staged selectors, separate from the primary. */
  repairFingerprint?: AutomationConfig['inputFingerprint']
  /** A manual Chrome pick may be preferred over a healthy primary. */
  repairManual?: boolean
}

export interface SerializedAutomationConfig {
  input: ScriptLookupConfig
  button: ScriptLookupConfig
  waitFor: ScriptLookupConfig
  submitMode: string
  health: AutomationConfig['health'] | null
  version: number
}

/**
 * Serializes and normalizes the automation configuration before it is embedded into a script.
 *
 * Goals:
 * - Ensure selector lists are trimmed/deduplicated and include fallbacks (candidates).
 * - Ensure submitMode is normalized to the supported set.
 * - Keep the embedded JSON stable for caching and diagnostics.
 */
function uniqueSelectors(values: Array<string | null | undefined>) {
  const selectors: string[] = []

  for (const v of values) {
    if (typeof v !== 'string') continue
    const normalized = v.trim()
    if (!normalized || selectors.includes(normalized)) continue
    selectors.push(normalized)
  }

  return selectors
}

export function serializeAutomationConfig(config: AutomationConfig): SerializedAutomationConfig {
  // A staged repair candidate is a fallback locator the runtime may resolve when
  // the primary is missing or no longer matches. It stays behind the saved
  // primary and its candidates; promotion is still decided by real successes.
  const repairInputCandidate = config.repair?.input ?? null
  const repairButtonCandidate = config.repair?.button ?? null
  const repairInput =
    typeof repairInputCandidate?.selector === 'string' ? repairInputCandidate.selector : null
  const repairButton =
    typeof repairButtonCandidate?.selector === 'string' ? repairButtonCandidate.selector : null
  const repairInputSelectors = uniqueSelectors([
    repairInput,
    ...(Array.isArray(repairInputCandidate?.candidates) ? repairInputCandidate.candidates : [])
  ])
  const repairButtonSelectors = uniqueSelectors([
    repairButton,
    ...(Array.isArray(repairButtonCandidate?.candidates) ? repairButtonCandidate.candidates : [])
  ])
  return {
    input: {
      selectors: uniqueSelectors([
        config.input,
        ...(Array.isArray(config.inputCandidates) ? config.inputCandidates : []),
        config.waitFor,
        ...repairInputSelectors
      ]),
      fingerprint: config.inputFingerprint || null,
      primary: config.input ?? null,
      primarySelectors: uniqueSelectors([
        config.input,
        ...(Array.isArray(config.inputCandidates) ? config.inputCandidates : []),
        config.waitFor
      ]),
      repairSelector: repairInput,
      repairSelectors: repairInputSelectors,
      repairFingerprint: repairInputCandidate?.sourceFingerprint ?? null,
      repairManual: repairInputCandidate?.origin === 'manual'
    },
    button: {
      selectors: uniqueSelectors([
        config.button,
        ...(Array.isArray(config.buttonCandidates) ? config.buttonCandidates : []),
        ...repairButtonSelectors
      ]),
      fingerprint: config.buttonFingerprint || null,
      primary: config.button ?? null,
      primarySelectors: uniqueSelectors([
        config.button,
        ...(Array.isArray(config.buttonCandidates) ? config.buttonCandidates : [])
      ]),
      repairSelector: repairButton,
      repairSelectors: repairButtonSelectors,
      repairFingerprint: repairButtonCandidate?.sourceFingerprint ?? null,
      repairManual: repairButtonCandidate?.origin === 'manual'
    },
    waitFor: {
      selectors: uniqueSelectors([
        config.waitFor,
        config.input,
        ...(Array.isArray(config.inputCandidates) ? config.inputCandidates : []),
        repairInput
      ]),
      fingerprint: config.inputFingerprint || null
    },
    submitMode: normalizeSubmitMode(config.submitMode) || 'mixed',
    health: config.health || null,
    version: config.version || 1
  }
}
