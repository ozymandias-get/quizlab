import type { AiPlatform } from '@shared-core/types'

import { describe, expect, it } from 'vitest'

import {
  filterLegacySitePlatforms,
  isLegacySitePlatform
} from '../../../features/ai/customPlatformStore.js'

const platform = (id: string, extra: Record<string, unknown> = {}): AiPlatform =>
  ({
    id,
    name: id,
    url: `https://${id}.example.com`,
    partition: `persist:ai_custom_${id}`,
    ...extra
  }) as AiPlatform

describe('legacy custom site records', () => {
  it('recognises the retired isSite flag without adding it back to the type', () => {
    expect(isLegacySitePlatform(platform('site', { isSite: true }))).toBe(true)
    expect(isLegacySitePlatform(platform('model'))).toBe(false)
    expect(isLegacySitePlatform(platform('model', { isSite: false }))).toBe(false)
  })

  it('hides legacy plain websites from the active catalogue', () => {
    const filtered = filterLegacySitePlatforms({
      legacy_site: platform('legacy_site', { isSite: true }),
      custom_ai: platform('custom_ai')
    })

    expect(Object.keys(filtered)).toEqual(['custom_ai'])
  })

  it('leaves the stored records untouched and is idempotent', () => {
    const stored = {
      legacy_site: platform('legacy_site', { isSite: true }),
      custom_ai: platform('custom_ai')
    }

    const once = filterLegacySitePlatforms(stored)
    const twice = filterLegacySitePlatforms(stored)

    expect(twice).toEqual(once)
    // The input is not rewritten: filtering only decides what the app shows.
    expect(stored).toHaveProperty('legacy_site')
    expect(stored.legacy_site).toHaveProperty('isSite', true)
  })
})
