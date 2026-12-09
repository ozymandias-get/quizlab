/**
 * Tests for src/platform/electron/web-ai-registry.ts
 *
 * Validates the static AI platform registry entries.
 */
import { WEB_AI_REGISTRY } from '@platform/electron/web-ai-registry'

import { describe, expect, it } from 'vitest'

describe('webAiRegistry', () => {
  it('every entry has the required AiPlatform shape', () => {
    const withUrl: Array<(typeof WEB_AI_REGISTRY)[string]> = []
    for (const [id, platform] of Object.entries(WEB_AI_REGISTRY)) {
      expect(platform.id).toBe(id)
      expect(platform.name).toBeTruthy()
      expect(platform.displayName).toBeTruthy()
      expect(typeof platform.url).toBe('string')
      expect(platform.color).toMatch(/^#[\dA-Fa-f]{6}$/)
      expect(['enter_key', 'click', 'mixed']).toContain(platform.submitMode)
      if (platform.url) {
        withUrl.push(platform)
        expect(new URL(platform.url).protocol).toBe('https:')
      }
    }
    expect(withUrl).toHaveLength(50)
    expect(new Set(withUrl.map((p) => p.id)).size).toBe(50)
  })

  it('no two entries share the same name', () => {
    const names = Object.values(WEB_AI_REGISTRY).map((p) => p.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('no two entries share the same url (excluding empty urls)', () => {
    const urls = Object.values(WEB_AI_REGISTRY)
      .map((p) => p.url)
      .filter(Boolean)
    expect(new Set(urls).size).toBe(urls.length)
  })

  it('includes well-known platforms', () => {
    expect(WEB_AI_REGISTRY).toHaveProperty('chatgpt')
    expect(WEB_AI_REGISTRY).toHaveProperty('gemini')
    expect(WEB_AI_REGISTRY).toHaveProperty('claude')
    expect(WEB_AI_REGISTRY).toHaveProperty('deepseek')
  })

  it('no longer includes YouTube', () => {
    expect(WEB_AI_REGISTRY).not.toHaveProperty('youtube')
  })

  it.each([
    ['chatgpt', 'mixed', 'https://chatgpt.com'],
    ['deepseek', 'mixed', 'https://chat.deepseek.com']
  ])('%s carries the expected submit mode and url', (id, submitMode, url) => {
    const platform = WEB_AI_REGISTRY[id]
    expect(platform.submitMode).toBe(submitMode)
    expect(platform.url).toBe(url)
  })
})
