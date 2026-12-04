/**
 * SEND-06 sözleşme testi: orkestrasyonun "taslağı tüket" kararı ile Composer'ın
 * "bu sonuç başarılı mı?" kararı aynı olmak zorundadır. Ayrışırlarsa Composer
 * "belirsiz" derken taslak silinebilir.
 */
import { resolveSendOutcome } from '@app/ui/aiSendComposer/sendOutcome'
import { canConsumeDraftForSendResult } from '@features/ai'

import { describe, expect, it } from 'vitest'

interface ContractCase {
  label: string
  result: Record<string, unknown>
  consume: boolean
  kind: 'delivered' | 'staged' | 'incomplete' | 'failed'
}

const CASES: ContractCase[] = [
  {
    label: 'success + observed',
    result: { success: true, stage: 'applied', submitOutcome: 'observed' },
    consume: true,
    kind: 'delivered'
  },
  {
    label: 'success + input_only',
    result: { success: true, stage: 'applied', submitOutcome: 'input_only' },
    consume: true,
    kind: 'staged'
  },
  {
    label: 'success + delivery_unconfirmed',
    result: {
      success: true,
      stage: 'uncertain',
      submitOutcome: 'delivery_unconfirmed'
    },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + blocked',
    result: { success: true, stage: 'applied', submitOutcome: 'blocked' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + not_attempted',
    result: { success: true, stage: 'applied', submitOutcome: 'not_attempted' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + unknown submit outcome',
    result: { success: true, stage: 'applied', submitOutcome: 'future_outcome' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + missing submit outcome but applied stage',
    result: { success: true, stage: 'applied' },
    consume: true,
    kind: 'delivered'
  },
  {
    label: 'success + missing stage and submit outcome',
    result: { success: true },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + not_started',
    result: { success: true, stage: 'not_started' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + partial',
    result: { success: true, stage: 'partial' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'success + uncertain',
    result: { success: true, stage: 'uncertain' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'contradictory success + error',
    result: { success: true, stage: 'applied', error: 'paste_failed' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'contradictory failure + observed',
    result: { success: false, stage: 'applied', submitOutcome: 'observed' },
    consume: false,
    kind: 'incomplete'
  },
  {
    label: 'real API success contract',
    result: { success: true, stage: 'applied' },
    consume: true,
    kind: 'delivered'
  },
  {
    label: 'real API staged contract',
    result: { success: true, mode: 'staged', stage: 'applied' },
    consume: true,
    kind: 'staged'
  }
]

describe('send result draft ownership contract', () => {
  it.each(CASES)('$label', ({ result, consume, kind }) => {
    expect(canConsumeDraftForSendResult(result)).toBe(consume)
    expect(resolveSendOutcome(result).kind).toBe(kind)
  })

  it('keeps the draft whenever the composer is not a confirmed success', () => {
    for (const { result } of CASES) {
      const outcome = resolveSendOutcome(result)
      if (outcome.kind === 'delivered' || outcome.kind === 'staged') {
        expect(canConsumeDraftForSendResult(result)).toBe(true)
      } else {
        expect(canConsumeDraftForSendResult(result)).toBe(false)
      }
    }
  })
})
