import type { SelectorHealthState } from '@features/settings/ui/selectors/types'

import { describe, expect, it } from 'vitest'

import {
  getHealthLabelKey,
  getHealthTone
} from '../../../../features/settings/ui/selectors/selectorMappings'

const ALL_STATES: SelectorHealthState[] = [
  'ready',
  'migrated',
  'repaired',
  'needs_repick',
  'missing'
]

describe('selectorMappings', () => {
  // Every state a card can land in must map to a distinct, non-empty label key —
  // a missing key renders a blank badge on the selector card.
  it('gives every health state its own label key', () => {
    const keys = ALL_STATES.map((state) => getHealthLabelKey(state))

    for (const key of keys) {
      expect(key).toMatch(/^selectors_health_/)
    }
    expect(new Set(keys).size).toBe(keys.length)
  })

  // Every state's badge is its own tone; that is what tells the user which
  // health state the card is in. The card border is deliberately shared by the
  // non-action states now, so only `needs_repick` gets an actionable border.
  it('gives every health state its own badge tone', () => {
    const ready = getHealthTone('ready')

    for (const state of ALL_STATES.filter((value) => value !== 'ready')) {
      const tone = getHealthTone(state)
      expect(tone.badge, `${state} badge should differ from ready`).not.toBe(ready.badge)
    }
  })

  it('reserves the actionable card border for needs_repick', () => {
    const ready = getHealthTone('ready')

    for (const state of ['migrated', 'repaired', 'missing'] as const) {
      expect(getHealthTone(state).border, `${state} border should match ready`).toBe(ready.border)
    }
    expect(getHealthTone('needs_repick').border).not.toBe(ready.border)
  })
})
