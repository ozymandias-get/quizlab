import type { AutomationConfig } from '@shared-core/types'

import { normalizeSubmitMode } from '../../../../shared/selectorConfig.js'

interface ScriptLookupConfig {
  selectors: string[]
  fingerprint: AutomationConfig['inputFingerprint']
  /** The saved primary, or null when only candidates/staged selectors exist. */
  primary?: string | null
  /** A staged repair selector: resolving it is a recovery, not a primary hit. */
  repairSelector?: string | null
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
  const repairInput =
    config.repair && typeof config.repair.input?.selector === 'string'
      ? config.repair.input.selector
      : null
  const repairButton =
    config.repair && typeof config.repair.button?.selector === 'string'
      ? config.repair.button.selector
      : null
  return {
    input: {
      selectors: uniqueSelectors([
        config.input,
        ...(Array.isArray(config.inputCandidates) ? config.inputCandidates : []),
        config.waitFor,
        repairInput
      ]),
      fingerprint: config.inputFingerprint || null,
      primary: config.input ?? null,
      repairSelector: repairInput
    },
    button: {
      selectors: uniqueSelectors([
        config.button,
        ...(Array.isArray(config.buttonCandidates) ? config.buttonCandidates : []),
        repairButton
      ]),
      fingerprint: config.buttonFingerprint || null,
      primary: config.button ?? null,
      repairSelector: repairButton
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
