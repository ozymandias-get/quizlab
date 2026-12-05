/**
 * Tests for tabUtils — pure helpers used by useAiTabs.
 * Critical for tab state correctness.
 */
import {
  areStoredTabsEqual,
  areStringArraysEqual,
  sanitizeStoredTabs
} from '@app/providers/ai/tabUtils'

import { describe, expect, it } from 'vitest'

describe('sanitizeStoredTabs', () => {
  const validIds = ['gpt', 'claude', 'gemini']

  it.each([null, undefined, 'not array', 42, {}, []])(
    'returns an empty array for the unusable input %j',
    (input) => {
      expect(sanitizeStoredTabs(input as never, validIds)).toEqual([])
    }
  )

  // Sekiz ayrı "bir alan geçersiz" testi tek bir tablo haline gelir: girdi ve
  // kalan tek geçerli sekme birlikte verilir.
  it.each([
    [
      'a non-string id',
      [
        { id: null, modelId: 'gpt' },
        { id: 42, modelId: 'gpt' },
        { id: 'valid', modelId: 'gpt' }
      ],
      { id: 'valid', modelId: 'gpt' }
    ],
    [
      'a non-string modelId',
      [
        { id: 'a', modelId: null },
        { id: 'b', modelId: 42 },
        { id: 'c', modelId: 'gpt' }
      ],
      { id: 'c', modelId: 'gpt' }
    ],
    [
      'an unknown modelId',
      [
        { id: 'a', modelId: 'unknown' },
        { id: 'b', modelId: 'gpt' }
      ],
      { id: 'b', modelId: 'gpt' }
    ],
    [
      'a duplicate id',
      [
        { id: 'dup', modelId: 'gpt' },
        { id: 'dup', modelId: 'claude' }
      ],
      { id: 'dup', modelId: 'gpt' }
    ],
    [
      'surrounding whitespace',
      [{ id: '  abc  ', modelId: '  gpt  ' }],
      { id: 'abc', modelId: 'gpt' }
    ],
    [
      'null and primitive entries',
      [null, 'string', 42, undefined, false, { id: 'a', modelId: 'gpt' }],
      { id: 'a', modelId: 'gpt' }
    ]
  ] as const)('drops the entry with %s and keeps the rest', (_label, input, expected) => {
    expect(sanitizeStoredTabs(input as never, validIds)).toEqual([expected])
  })

  it('drops a stored title left over from the removed rename feature', () => {
    const result = sanitizeStoredTabs([{ id: 'a', modelId: 'gpt', title: '  My Tab  ' }], validIds)
    expect(result).toEqual([{ id: 'a', modelId: 'gpt' }])
  })

  it('drops a persisted API chat tab so startup never opens a removed platform', () => {
    const result = sanitizeStoredTabs(
      [
        { id: 'chat-1', modelId: 'api-chat' },
        { id: 'gpt-1', modelId: 'gpt' }
      ],
      validIds
    )
    expect(result).toEqual([{ id: 'gpt-1', modelId: 'gpt' }])
  })
})

describe('areStoredTabsEqual', () => {
  const tab = (over: Record<string, unknown> = {}) => ({ id: 'a', modelId: 'gpt', ...over })

  it.each([
    ['two empty arrays', [], [], true],
    [
      'equal arrays',
      [tab(), tab({ id: 'b', modelId: 'claude' })],
      [tab(), tab({ id: 'b', modelId: 'claude' })],
      true
    ],
    ['different lengths', [tab()], [], false],
    ['a different id', [tab()], [tab({ id: 'b' })], false],
    ['a different modelId', [tab()], [tab({ modelId: 'claude' })], false],
    ['a different order', [tab(), tab({ id: 'b' })], [tab({ id: 'b' }), tab()], false]
  ] as const)('compares %s', (_label, a, b, expected) => {
    expect(areStoredTabsEqual(a as never, b as never)).toBe(expected)
  })
})

describe('areStringArraysEqual', () => {
  // `as const` would freeze the rows into readonly tuples, which the helper's
  // `string[]` signature cannot take, so the row type is declared to match it:
  // the label stays a literal in the test title, the arrays stay mutable.
  it.each<[string, string[], string[], boolean]>([
    ['two empty arrays', [], [], true],
    ['same elements in the same order', ['a', 'b', 'c'], ['a', 'b', 'c'], true],
    ['different lengths', ['a'], [], false],
    ['different order', ['a', 'b'], ['b', 'a'], false],
    ['different content', ['a'], ['b'], false]
  ])('compares %s', (_label, a, b, expected) => {
    expect(areStringArraysEqual(a, b)).toBe(expected)
  })
})
