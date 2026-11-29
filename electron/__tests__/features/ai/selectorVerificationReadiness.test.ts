import { describe, expect, it } from 'vitest'

import type { AiPlatform } from '../../../../shared/types/ai.js'
import {
  buildReadinessScript,
  GENERIC_READINESS_SELECTORS,
  MAX_READINESS_SELECTORS,
  readinessSelectorsForPlatform,
  SIGN_IN_HINT_SCRIPT
} from '../../../features/ai/selectorVerificationReadiness.js'

const PLATFORM: AiPlatform = {
  id: 'chatgpt',
  name: 'ChatGPT',
  url: 'https://chatgpt.com',
  waitFor: 'div[contenteditable="true"]',
  input: 'textarea',
  selectors: {
    input: 'textarea',
    waitFor: '#prompt-textarea'
  }
}

describe('selector verification readiness', () => {
  it('tries the platform selectors before the generic fallbacks and does not repeat them', () => {
    const selectors = readinessSelectorsForPlatform(PLATFORM)

    expect(selectors.slice(0, 3)).toEqual([
      'div[contenteditable="true"]',
      'textarea',
      '#prompt-textarea'
    ])
    expect(selectors).toEqual(expect.arrayContaining([...GENERIC_READINESS_SELECTORS]))
    expect(new Set(selectors).size).toBe(selectors.length)
    expect(selectors.length).toBeLessThanOrEqual(MAX_READINESS_SELECTORS)
  })

  it('still has a generic composer list when the platform has no selectors', () => {
    const selectors = readinessSelectorsForPlatform({
      id: 'notebooklm',
      name: 'NotebookLM',
      url: 'https://notebook.google.com'
    })

    expect(selectors).toEqual([...GENERIC_READINESS_SELECTORS])
    // A plain signed-out email input must never count as a composer.
    expect(selectors.some((selector) => /(^|,)\s*input\b/.test(selector))).toBe(false)
  })

  it('embeds selectors as JSON, never as raw script text', () => {
    const selector = 'textarea"><script>throw new Error("x")</script>'
    const script = buildReadinessScript([selector])

    expect(script).toContain(JSON.stringify([selector]))
    expect(script).toContain("document.readyState === 'loading'")
    expect(script).toContain('getBoundingClientRect')
  })

  it('detects only visible sign-in controls and returns a boolean', () => {
    expect(SIGN_IN_HINT_SCRIPT).toContain("'oturum aç'")
    expect(SIGN_IN_HINT_SCRIPT).toContain("'sign in'")
    expect(SIGN_IN_HINT_SCRIPT).toContain('getBoundingClientRect')
    expect(SIGN_IN_HINT_SCRIPT).toContain('return true;')
    expect(SIGN_IN_HINT_SCRIPT).toContain('return false;')
  })
})
