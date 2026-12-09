/**
 * Logical-send aggregation.
 *
 * The image pipeline performs several injected scripts for ONE user action
 * (focus, paste, refocus, prompt, submit-ready, click). Treating them as
 * independent observations was wrong in both directions:
 *
 *   - the orchestrator used to `return` after the first successful persist, so
 *     `promptScript` could persist the input recovery and swallow the
 *     `clickScript` button evidence entirely;
 *   - crediting every script would let one message advance the same locator
 *     twice and reach the promotion threshold off a single send.
 *
 * The rule enforced here: at most one observation per locator per logical send,
 * and the winner chosen by the canonical ordering rather than by arrival order.
 */
import type { AutomationSelectorDiagnostics } from '@shared-core/types'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { evaluateSelectorRepairEvidence } from '@features/ai/lib/selectorRepair/evaluateRepairEvidence'
import { aggregateLogicalSendEvidence } from '@features/ai/lib/selectorRepair/logicalSendEvidence'

import {
  createSendDiagnostics,
  healthyDiagnostics,
  loggerMockFactory,
  recoveredDiagnostics,
  scriptDiagnostics
} from './repairStore.test-helpers'

vi.mock('@shared/lib/electronApi', () => ({
  getElectronApi: () => null
}))

vi.mock('@shared/lib/logger', () => loggerMockFactory())

const STALE_CONFIG = {
  version: 2 as const,
  input: '#gone',
  button: 'button#old',
  inputCandidates: ['#gone', 'textarea[data-testid="ask"]'],
  buttonCandidates: ['button#old'],
  inputFingerprint: { tag: 'textarea', dataTestId: 'ask' },
  buttonFingerprint: { tag: 'button', dataTestId: 'send' },
  health: 'ready' as const
}

const NOW = 1_700_000_000_000

function countOf(result: ReturnType<typeof evaluateSelectorRepairEvidence>): number {
  return result?.patch.repair?.input?.consecutiveSuccessCount ?? 0
}

describe('logical send evidence aggregation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns null when no operation script ran', () => {
    expect(
      aggregateLogicalSendEvidence(
        createSendDiagnostics({
          focusScript: scriptDiagnostics(healthyDiagnostics('input')),
          submitReadyScript: scriptDiagnostics(healthyDiagnostics('input'))
        })
      )
    ).toBeNull()
  })

  it('G: keeps both the input and the button evidence from one image send', () => {
    // promptScript inserted text into a recovered input; clickScript clicked a
    // recovered send button. One logical send, two distinct locators.
    const aggregated = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        pipeline: 'image',
        promptScript: scriptDiagnostics(recoveredDiagnostics('input')),
        clickScript: {
          ...scriptDiagnostics(healthyDiagnostics('input'), recoveredDiagnostics('button')),
          kind: 'click_send'
        }
      })
    )

    expect(aggregated).not.toBeNull()
    expect(aggregated?.input?.strategy).toBe('candidate')
    expect(aggregated?.button?.strategy).toBe('fingerprint')

    const result = evaluateSelectorRepairEvidence({
      config: STALE_CONFIG,
      diagnostics: aggregated as NonNullable<typeof aggregated>,
      now: NOW
    })

    // Both locators learned; neither starved the other.
    expect(result?.patch.repair?.input?.consecutiveSuccessCount).toBe(1)
    expect(result?.patch.repair?.button?.consecutiveSuccessCount).toBe(1)
    expect(result?.patch.input).toBeUndefined()
    expect(result?.patch.button).toBeUndefined()
  })

  it('G2: the button still promotes on its own streak', () => {
    const staged = {
      ...STALE_CONFIG,
      repair: {
        button: {
          selector: 'button[data-testid="send"]',
          strategy: 'fingerprint' as const,
          confidenceScore: 110,
          confidenceLevel: 'high' as const,
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          successCount: 2,
          consecutiveSuccessCount: 2,
          sourceFingerprint: { tag: 'button', dataTestId: 'send' }
        }
      }
    }

    const aggregated = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        pipeline: 'image',
        promptScript: scriptDiagnostics(healthyDiagnostics('input')),
        clickScript: {
          ...scriptDiagnostics(healthyDiagnostics('input'), recoveredDiagnostics('button')),
          kind: 'click_send'
        }
      })
    )

    const result = evaluateSelectorRepairEvidence({
      config: staged,
      diagnostics: aggregated as NonNullable<typeof aggregated>,
      now: NOW
    })

    expect(result?.promoted).toBe(true)
    expect(result?.patch.button).toBe('button[data-testid="send"]')
    expect(result?.patch.buttonCandidates).toEqual(['button[data-testid="send"]', 'button#old'])
  })

  it('H: credits a locator at most once per logical send', () => {
    // Three scripts all report the same recovered input. It must still be a
    // single observation.
    const aggregated = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        pipeline: 'image',
        script: scriptDiagnostics(recoveredDiagnostics('input')),
        promptScript: scriptDiagnostics(recoveredDiagnostics('input')),
        clickScript: scriptDiagnostics(recoveredDiagnostics('input'))
      })
    )

    const result = evaluateSelectorRepairEvidence({
      config: STALE_CONFIG,
      diagnostics: aggregated as NonNullable<typeof aggregated>,
      now: NOW
    })

    expect(countOf(result)).toBe(1)
  })

  it('H2: an ambiguous record never displaces a trustworthy one', () => {
    const aggregated = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        script: scriptDiagnostics(recoveredDiagnostics('input')),
        promptScript: scriptDiagnostics(
          recoveredDiagnostics('input', {
            ambiguous: true,
            repairEligible: false,
            repairReason: 'ambiguous_candidates'
          })
        )
      })
    )

    expect(aggregated?.input?.repairEligible).toBe(true)
    expect(aggregated?.input?.ambiguous).toBeFalsy()
  })

  it('H3: a blocklisted record never displaces a trustworthy one', () => {
    const aggregated = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        promptScript: scriptDiagnostics(
          healthyDiagnostics('input'),
          recoveredDiagnostics('button')
        ),
        clickScript: scriptDiagnostics(
          healthyDiagnostics('input'),
          recoveredDiagnostics('button', {
            repairEligible: false,
            repairReason: 'blocked_send_control'
          })
        )
      })
    )

    expect(aggregated?.button?.repairReason).toBe('eligible')
  })

  // Ranking between two usable input records: candidate (saved candidate
  // list) outranks semantic; an unusable candidate falls back to semantic;
  // within one strategy the higher confidence score wins.
  it.each([
    {
      label: 'prefers the lower-risk strategy when both records are usable',
      first: { strategy: 'semantic', stableSelector: 'textarea[aria-label="Ask"]' },
      second: {
        strategy: 'candidate',
        stableSelector: 'textarea[data-testid="ask"]',
        confidenceScore: 95
      },
      expected: { strategy: 'candidate' }
    },
    {
      label: 'falls back to semantic when the candidate record is not usable',
      first: {
        strategy: 'candidate',
        unstableSelector: true,
        repairEligible: false,
        repairReason: 'unstable_selector'
      },
      second: { strategy: 'semantic', stableSelector: 'textarea[aria-label="Ask"]' },
      expected: { strategy: 'semantic' }
    },
    {
      label: 'prefers the higher confidence score within the same strategy',
      first: { confidenceScore: 40 },
      second: { confidenceScore: 120 },
      expected: { confidenceScore: 120 }
    }
  ] as const)('$label', ({ first, second, expected }) => {
    const aggregated = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        script: scriptDiagnostics(recoveredDiagnostics('input', first)),
        promptScript: scriptDiagnostics(recoveredDiagnostics('input', second))
      })
    )

    expect(aggregated?.input).toMatchObject(expected)
  })

  it('is order independent: reversing the scripts picks the same evidence', () => {
    const inputA = recoveredDiagnostics('input', {
      strategy: 'semantic',
      stableSelector: 'textarea[aria-label="Ask"]'
    })
    const inputB = recoveredDiagnostics('input', {
      strategy: 'candidate',
      stableSelector: 'textarea[data-testid="ask"]'
    })

    const forward = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        script: scriptDiagnostics(inputA),
        promptScript: scriptDiagnostics(inputB)
      })
    )
    const reverse = aggregateLogicalSendEvidence(
      createSendDiagnostics({
        script: scriptDiagnostics(inputB),
        promptScript: scriptDiagnostics(inputA)
      })
    )

    expect(forward?.input?.strategy).toBe(reverse?.input?.strategy)
    expect(forward?.input?.stableSelector).toBe(reverse?.input?.stableSelector)
  })
})

describe('toSelectorRepairEvidence defaults', () => {
  it('treats missing fields as refused rather than trusted', async () => {
    const { toSelectorRepairEvidence } =
      await import('@features/ai/lib/selectorRepair/logicalSendEvidence')
    const bare: AutomationSelectorDiagnostics = {
      requestedSelector: '#x',
      matchedSelector: '#x',
      strategy: 'fingerprint',
      durationMs: 0,
      waitIterations: 0,
      cacheHits: 0,
      cacheInvalidations: 0,
      interactiveRequired: false
    }

    const evidence = toSelectorRepairEvidence(bare)

    expect(evidence.confidenceLevel).toBe('low')
    expect(evidence.confidenceScore).toBe(0)
    expect(evidence.stableSelector).toBeNull()
    expect(evidence.operationSucceeded).toBe(false)
    expect(evidence.ambiguous).toBe(false)
  })
})
