import { ADDITIONAL_AI_CHAT_PLATFORMS } from '@shared-core/constants/aiChatCatalog'
import { describe, expect, it } from 'vitest'

describe('AI chat catalogue integration', () => {
  it('configures valid partitions on catalogue platforms', () => {
    for (const platform of Object.values(ADDITIONAL_AI_CHAT_PLATFORMS)) {
      expect(new URL(platform.url).protocol).toBe('https:')
      expect(platform.partition).toMatch(/^persist:ai_|^persist:gemini_web_profile/)
    }
  })

  it('keeps every additional service opt-in by default', () => {
    for (const platform of Object.values(ADDITIONAL_AI_CHAT_PLATFORMS)) {
      expect(platform.defaultEnabled).toBe(false)
    }
  })
})
