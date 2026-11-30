/**
 * Self-healing evaluation and persistence (renderer side).
 *
 * Covers the transition table end to end without a DOM: stage → count →
 * promote → persist, plus every guard that must keep a recovery from being
 * learned (low/medium confidence, ambiguity, flapping, marker selectors) and
 * the cache invalidation that makes a promotion take effect immediately.
 */
import type {
  AiSelectorConfig,
  AutomationExecutionDiagnostics,
  AutomationSelectorDiagnostics
} from '@shared-core/types'
import { SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD } from '@shared-core/selectorRepair'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { evaluateSelectorRepairEvidence } from '@features/ai/lib/selectorRepair/evaluateRepairEvidence'

const NOW = 1_700_000_000_000

function locatorDiagnostics(
  overrides: Partial<AutomationSelectorDiagnostics> = {}
): AutomationSelectorDiagnostics {
  return {
    requestedSelector: '#gone',
    matchedSelector: 'textarea[data-testid="ask"]',
    strategy: 'candidate',
    durationMs: 1,
    waitIterations: 1,
    cacheHits: 0,
    cacheInvalidations: 0,
    interactiveRequired: false,
    recovered: true,
    confidenceScore: 95,
    confidenceLevel: 'high',
    stableSelector: 'textarea[data-testid="ask"]',
    ambiguous: false,
    unstableSelector: false,
    repairEligible: true,
    repairReason: 'eligible',
    operationSucceeded: true,
    ...overrides
  }
}

function executionDiagnostics(
  input: Partial<AutomationSelectorDiagnostics> = {},
  button?: Partial<AutomationSelectorDiagnostics>
): AutomationExecutionDiagnostics {
  return {
    kind: 'auto_send',
    pageUrl: 'https://example.com/',
    totalMs: 5,
    input: locatorDiagnostics(input),
    ...(button
      ? {
          button: locatorDiagnostics({
            matchedSelector: 'button[data-testid="send"]',
            stableSelector: 'button[data-testid="send"]',
            ...button
          })
        }
      : {}),
    setInputMs: 1,
    submitMs: 1,
    error: null
  }
}

const BASE_CONFIG: AiSelectorConfig = {
  version: 2,
  input: '#gone',
  button: 'button#old',
  inputCandidates: ['#gone', 'textarea[data-testid="ask"]'],
  buttonCandidates: ['button#old'],
  inputFingerprint: { tag: 'textarea', dataTestId: 'ask' },
  health: 'ready'
}

describe('evaluateSelectorRepairEvidence', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('returns null when the saved selector still works', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({
        strategy: 'direct',
        recovered: false,
        repairEligible: false,
        repairReason: 'not_recovered'
      }),
      now: NOW
    })
    expect(result).toBeNull()
  })

  it('stages a first high-confidence recovery without promoting it', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics(),
      now: NOW
    })

    expect(result).not.toBeNull()
    expect(result?.promoted).toBe(false)
    expect(result?.patch.repair?.input).toMatchObject({
      selector: 'textarea[data-testid="ask"]',
      strategy: 'candidate',
      confidenceLevel: 'high',
      successCount: 1,
      consecutiveSuccessCount: 1
    })
    // The primary selector must not move yet.
    expect(result?.patch.input).toBeUndefined()
    expect(result?.patch.health).toBeUndefined()
  })

  it('keeps a first-discovery candidate identity stable without a saved fingerprint', () => {
    // Automatic discovery stages the candidate before any primary (and therefore
    // any `inputFingerprint`) exists. The candidate's own fingerprint must keep
    // its identity stable, otherwise every real send would reset the streak to 1
    // and the candidate could never be promoted.
    const staged: AiSelectorConfig = {
      version: 2,
      repair: {
        input: {
          selector: 'textarea[data-testid="ask"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW - 10,
          lastSeenAt: NOW - 10,
          successCount: SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD - 1,
          consecutiveSuccessCount: SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD - 1,
          baseSelector: null,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: executionDiagnostics(),
      now: NOW
    })

    expect(result?.promoted).toBe(true)
    expect(result?.patch.input).toBe('textarea[data-testid="ask"]')
  })

  it('keeps the staged fingerprint when a healthy primary has its own identity', () => {
    const stagedFingerprint = { tag: 'textarea', dataTestId: 'ask' }
    const primaryFingerprint = { tag: 'textarea', dataTestId: 'primary-ask' }
    const config: AiSelectorConfig = {
      ...BASE_CONFIG,
      input: '#primary-ask',
      inputFingerprint: primaryFingerprint,
      repair: {
        input: {
          selector: 'textarea[data-testid="ask"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 1,
          consecutiveSuccessCount: 1,
          baseSelector: '#primary-ask',
          sourceFingerprint: stagedFingerprint
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config,
      diagnostics: executionDiagnostics({
        matchedSelector: 'textarea[data-testid="ask"]',
        stableSelector: 'div.ProseMirror-editor',
        strategy: 'candidate',
        recovered: true,
        operationSucceeded: true
      }),
      now: NOW + 1
    })

    expect(result?.patch.repair?.input).toMatchObject({
      sourceFingerprint: stagedFingerprint,
      consecutiveSuccessCount: 2
    })
    // The primary identity is not copied onto the staged candidate.
    expect(result?.patch.repair?.input?.sourceFingerprint).not.toEqual(primaryFingerprint)
  })

  it('persists every staged success so the streak can actually reach the threshold', () => {
    // Replays the real write/read cycle instead of hand-crafting `count = 2`.
    // Skipping a write here used to pin the persisted counter at 1 forever, so
    // `1 → 2 → 3 → promote` was unreachable no matter how many sends ran.
    const staged: AiSelectorConfig = {
      ...BASE_CONFIG,
      repair: {
        input: {
          selector: 'textarea[data-testid="ask"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 1,
          consecutiveSuccessCount: 1,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const second = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: executionDiagnostics(),
      now: NOW + 1
    })

    // Second success: staged at 2 and written, not skipped as "churn".
    expect(second?.shouldPersist).toBe(true)
    expect(second?.promoted).toBe(false)
    expect(second?.patch.repair?.input?.consecutiveSuccessCount).toBe(2)

    // Thread the persisted result into the third send.
    const persistedAfterSecond: AiSelectorConfig = { ...staged, ...second?.patch }

    const third = evaluateSelectorRepairEvidence({
      config: persistedAfterSecond,
      diagnostics: executionDiagnostics(),
      now: NOW + 2
    })

    expect(third?.promoted).toBe(true)
    expect(third?.patch.input).toBe('textarea[data-testid="ask"]')
  })

  it('promotes after the shared consecutive success threshold', () => {
    const staged: AiSelectorConfig = {
      ...BASE_CONFIG,
      repair: {
        input: {
          selector: 'textarea[data-testid="ask"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD - 1,
          consecutiveSuccessCount: SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD - 1,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: executionDiagnostics(),
      now: NOW + 5000
    })

    expect(result?.promoted).toBe(true)
    expect(result?.patch.input).toBe('textarea[data-testid="ask"]')
    // The old primary survives as the first fallback.
    expect(result?.patch.inputCandidates).toEqual(['textarea[data-testid="ask"]', '#gone'])
    expect(result?.patch.health).toBe('repaired')
    // The staged counter is cleared so the new baseline starts from zero.
    expect(result?.patch.repair).toBeNull()
  })

  it('accumulates one streak across the bounded alternatives of one candidate', () => {
    const fingerprint = { tag: 'textarea', dataTestId: 'ask' }
    const primarySelector = 'textarea[data-testid="ask"]'
    const alternativeSelector = '#ask'
    const staged: AiSelectorConfig = {
      ...BASE_CONFIG,
      input: '#gone',
      inputCandidates: ['#gone'],
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: primarySelector,
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 1,
          consecutiveSuccessCount: 1,
          candidates: [primarySelector, alternativeSelector],
          sourceFingerprint: fingerprint
        }
      }
    }

    // First send resolves the alternative, second resolves the staged primary.
    const second = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: executionDiagnostics({
        matchedSelector: alternativeSelector,
        stableSelector: alternativeSelector
      }),
      now: NOW + 1
    })

    expect(second?.promoted).toBe(false)
    expect(second?.patch.repair?.input).toMatchObject({
      selector: primarySelector,
      successCount: 2,
      consecutiveSuccessCount: 2
    })

    const persistedAfterSecond: AiSelectorConfig = { ...staged, ...second?.patch }
    const third = evaluateSelectorRepairEvidence({
      config: persistedAfterSecond,
      diagnostics: executionDiagnostics({
        matchedSelector: primarySelector,
        stableSelector: primarySelector
      }),
      now: NOW + 5000
    })

    expect(third?.promoted).toBe(true)
    expect(third?.patch.input).toBe(primarySelector)
    // Promotion keeps the verified alternative and moves the old primary to the
    // tail instead of dropping the staged bundle.
    expect(third?.patch.inputCandidates).toEqual([primarySelector, alternativeSelector, '#gone'])
    expect(third?.patch.inputFingerprint).toEqual(fingerprint)
    expect(third?.patch.repair).toBeNull()
  })

  it('repairs the primary fingerprint when the same selector earns a new identity', () => {
    const oldFingerprint = { tag: 'textarea', dataTestId: 'old-ask' }
    const newFingerprint = { tag: 'textarea', dataTestId: 'ask' }
    const config: AiSelectorConfig = {
      ...BASE_CONFIG,
      input: '#composer',
      inputCandidates: ['#composer'],
      inputFingerprint: oldFingerprint,
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD - 1,
          consecutiveSuccessCount: SELF_HEAL_PROMOTION_SUCCESS_THRESHOLD - 1,
          candidates: ['#composer'],
          sourceFingerprint: newFingerprint
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config,
      diagnostics: executionDiagnostics({
        matchedSelector: '#composer',
        stableSelector: '#composer'
      }),
      now: NOW + 5000
    })

    // The selector string already is the primary, but its identity is not. The
    // stale fingerprint must be replaced, not treated as a no-op.
    expect(result?.promoted).toBe(true)
    expect(result?.patch.input).toBe('#composer')
    expect(result?.patch.inputFingerprint).toEqual(newFingerprint)
    expect(result?.patch.repair).toBeNull()
  })

  it('resets the streak when a different candidate appears', () => {
    const staged: AiSelectorConfig = {
      ...BASE_CONFIG,
      repair: {
        input: {
          selector: 'textarea[data-testid="other"]',
          strategy: 'semantic',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 2,
          consecutiveSuccessCount: 2,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: executionDiagnostics(),
      now: NOW + 1000
    })

    expect(result?.promoted).toBe(false)
    expect(result?.patch.repair?.input).toMatchObject({
      selector: 'textarea[data-testid="ask"]',
      successCount: 1,
      consecutiveSuccessCount: 1
    })
    expect(result?.patch.input).toBeUndefined()
  })

  it('never stages a low-confidence recovery', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({
        confidenceLevel: 'low',
        confidenceScore: 20,
        repairEligible: false,
        repairReason: 'low_confidence'
      }),
      now: NOW
    })
    expect(result).toBeNull()
  })

  it('never stages a medium-confidence recovery', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({
        confidenceLevel: 'medium',
        confidenceScore: 60,
        repairEligible: false,
        repairReason: 'medium_confidence'
      }),
      now: NOW
    })
    expect(result).toBeNull()
  })

  it('never stages an ambiguous recovery', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({
        ambiguous: true,
        repairEligible: false,
        repairReason: 'ambiguous_candidates'
      }),
      now: NOW
    })
    expect(result).toBeNull()
  })

  it('never stages a blocklisted send control', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics(
        {},
        { strategy: 'fingerprint', repairEligible: false, repairReason: 'blocked_send_control' }
      ),
      now: NOW
    })
    expect(result?.reasons.button).toBe('blocked_send_control')
    expect(result?.patch.button).toBeUndefined()
  })

  it('never stages a recovery whose operation did not succeed', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({ operationSucceeded: false }),
      now: NOW
    })
    expect(result).toBeNull()
  })

  it('never persists a runtime marker selector', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({
        strategy: 'fingerprint',
        stableSelector: 'fingerprint:descriptor'
      }),
      now: NOW
    })
    expect(result).toBeNull()
  })

  it('refuses a button recovery that came from a provider strategy', () => {
    const stagedButton: AiSelectorConfig = {
      ...BASE_CONFIG,
      repair: {
        button: {
          selector: 'button[aria-label="Send message"]',
          strategy: 'provider',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 2,
          consecutiveSuccessCount: 2,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: stagedButton,
      diagnostics: executionDiagnostics(
        { recovered: false, repairEligible: false, repairReason: 'not_recovered' },
        { strategy: 'provider' }
      ),
      now: NOW + 1000
    })

    expect(result?.promoted).toBe(false)
    expect(result?.reasons.button).toBe('medium_confidence')
    expect(result?.patch.button).toBeUndefined()
  })

  it('marks the config as needing a re-pick when a repair keeps flapping', () => {
    const flapping: AiSelectorConfig = {
      ...BASE_CONFIG,
      input: 'textarea[data-testid="promoted"]',
      health: 'repaired',
      lastRepair: {
        repairedAt: NOW - 1000,
        inputSelector: 'textarea[data-testid="promoted"]'
      },
      repair: {
        input: {
          selector: 'textarea[data-testid="ask"]',
          strategy: 'semantic',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW - 900,
          lastSeenAt: NOW - 900,
          successCount: 2,
          consecutiveSuccessCount: 2,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: flapping,
      diagnostics: executionDiagnostics({ strategy: 'semantic' }),
      now: NOW
    })

    expect(result?.reasons.input).toBe('flapping_repair')
    expect(result?.promoted).toBe(false)
    expect(result?.patch.health).toBe('needs_repick')
    // The runtime already worked, so the working selector is left untouched.
    expect(result?.patch.input).toBeUndefined()
  })

  it('stays silent once the recovered selector is already the primary', () => {
    const alreadyPromoted: AiSelectorConfig = {
      ...BASE_CONFIG,
      input: 'textarea[data-testid="ask"]',
      health: 'repaired',
      lastRepair: {
        repairedAt: NOW - 1000,
        inputSelector: 'textarea[data-testid="ask"]'
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: alreadyPromoted,
      diagnostics: executionDiagnostics(),
      now: NOW
    })

    // Nothing left to heal: no write, no counter, no selector churn.
    expect(result).toBeNull()
  })

  it('drops a stale staged candidate once the recovery is refused again', () => {
    const staged: AiSelectorConfig = {
      ...BASE_CONFIG,
      repair: {
        input: {
          selector: 'textarea[data-testid="ask"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 1,
          consecutiveSuccessCount: 1,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
        }
      }
    }

    const result = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: executionDiagnostics({
        ambiguous: true,
        repairEligible: false,
        repairReason: 'ambiguous_candidates'
      }),
      now: NOW + 1000
    })

    expect(result?.patch.repair).toBeNull()
  })

  it('stages input and button independently', () => {
    const result = evaluateSelectorRepairEvidence({
      config: BASE_CONFIG,
      diagnostics: executionDiagnostics({}, { strategy: 'fingerprint' }),
      now: NOW
    })

    expect(result?.patch.repair?.input?.selector).toBe('textarea[data-testid="ask"]')
    expect(result?.patch.repair?.button?.selector).toBe('button[data-testid="send"]')
    expect(result?.patch.input).toBeUndefined()
    expect(result?.patch.button).toBeUndefined()
  })
})
