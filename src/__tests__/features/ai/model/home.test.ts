/**
 * Tests for src/features/ai/model/home.ts — pure functions used by the
 * AI home screen layout. Regressions here cause the wrong platforms to
 * be shown in the model/site sections.
 */
import { describe, expect, it } from 'vitest'

import { mergeOrderedIds, safeAiAccentColor } from '../../../../features/ai/model/home'

describe('safeAiAccentColor', () => {
  const DEFAULT_ACCENT = '#6ee7b7'

  // Every rejected shape collapses to the same fallback: the point of this
  // function is that a malformed colour can never reach the stylesheet.
  it.each([
    ['a valid 6-digit hex', '#ff0000', '#ff0000'],
    ['a valid 3-digit hex', '#f0f', '#f0f'],
    ['uppercase hex is preserved verbatim', '#ABCDEF', '#ABCDEF'],
    ['a non-hex word', 'not-a-color', DEFAULT_ACCENT],
    ['a css colour name', 'red', DEFAULT_ACCENT],
    ['hex digits after a bad hash', '#xyz', DEFAULT_ACCENT],
    ['an empty string', '', DEFAULT_ACCENT],
    ['an undefined value', undefined, DEFAULT_ACCENT],
    ['hex without the leading hash', 'ff0000', DEFAULT_ACCENT],
    ['a hex longer than 6 digits', '#1234567', DEFAULT_ACCENT]
  ])('returns a safe accent color for %s', (_case, input, expected) => {
    expect(safeAiAccentColor(input)).toBe(expected)
  })
})

describe('mergeOrderedIds', () => {
  // Ordering is the whole contract here: ids already in `previous` keep their
  // old slot, new ids append in `next` order, dropped ids disappear.
  it.each([
    ['an identical list keeps its order', ['a', 'b', 'c'], ['a', 'b', 'c'], ['a', 'b', 'c']],
    ['new items append to the end', ['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']],
    ['items missing from next are removed', ['a', 'b', 'c'], ['a', 'c'], ['a', 'c']],
    ['an empty previous takes everything', [], ['a', 'b'], ['a', 'b']],
    ['an empty next drops everything', ['a', 'b'], [], []],
    ['both empty stays empty', [], [], []],
    ['completely new ids replace the old ones', ['a', 'b'], ['c', 'd'], ['c', 'd']],
    ['previous order wins over next order', ['b', 'a'], ['a', 'b', 'c'], ['b', 'a', 'c']]
  ])('%s', (_case, previous, next, expected) => {
    expect(mergeOrderedIds(previous, next)).toEqual(expected)
  })

  it('returns the same array reference when nothing changes (perf optimization)', () => {
    const previous = ['a', 'b', 'c']
    const next = ['a', 'b', 'c']
    const result = mergeOrderedIds(previous, next)
    // areIdsEqual check causes the function to return the previous reference
    expect(result).toBe(previous)
  })

  it('returns a new reference when the contents change', () => {
    const prev = ['a', 'b']
    const result = mergeOrderedIds(prev, ['a', 'b', 'c'])
    expect(result).not.toBe(prev)
    expect(result).toEqual(['a', 'b', 'c'])
  })
})
