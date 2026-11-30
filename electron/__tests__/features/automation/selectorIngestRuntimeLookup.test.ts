/**
 * What Chrome verified must be what the automation later resolves.
 *
 * Direct transfer no longer inspects the app's DOM. Both locators of a pair are
 * stored as staged candidates; the first real AI Sender use resolves them with
 * the existing runtime lookup and promotion policy. This suite proves that a
 * staged-only config can actually send, and that the dynamic send button of a
 * pair is stored without ever being rendered in QuizLab during the transfer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AiSelectorConfig, AutomationConfig } from '@shared-core/types'

import type { SelectorSiteTarget } from '../../../features/ai/selectorTargets.js'
import { generateValidateSelectorsScript } from '../../../features/automation/automationScripts/generators/validate.js'
import { serializeAutomationConfig } from '../../../features/automation/scripts/config.js'
import { createSelectorIngest } from '../../../features/ai/selectorIngest.js'

const CHATGPT: SelectorSiteTarget = {
  siteId: 'chatgpt',
  displayName: 'ChatGPT',
  hostname: 'chatgpt.com',
  hosts: ['chatgpt.com', 'openai.com'],
  fields: ['input', 'button'],
  canonicalHostname: 'openai.com',
  submitMode: 'mixed'
}

const INPUT_FINGERPRINT = { tag: 'textarea', dataTestId: 'prompt', placeholder: 'Ask anything' }
const BUTTON_FINGERPRINT = { tag: 'button', type: 'submit', ariaLabel: 'Send message' }

const DOM = `
  <form>
    <textarea id="composer" data-testid="prompt" placeholder="Ask anything"></textarea>
    <button id="send" type="submit" aria-label="Send message">Send</button>
  </form>
`

function resetAutomationCache(): void {
  delete (window as { __quizlabReaderAutomationCache?: unknown }).__quizlabReaderAutomationCache
}

function pairPayload() {
  return {
    version: 1,
    requestId: 'runtime-lookup-0123456789',
    hostname: 'chatgpt.com',
    field: 'pair',
    input: {
      selector: '#composer',
      candidates: ['#composer'],
      fingerprint: INPUT_FINGERPRINT,
      sourceUrl: 'https://chatgpt.com/'
    },
    button: {
      selector: '#send',
      candidates: ['#send'],
      fingerprint: BUTTON_FINGERPRINT,
      sourceUrl: 'https://chatgpt.com/'
    },
    sourceUrl: 'https://chatgpt.com/'
  }
}

async function directPatch(existing?: AiSelectorConfig): Promise<AiSelectorConfig> {
  const savePatch = vi.fn(
    async (_hostname: string, _patch: AiSelectorConfig, _options?: Record<string, unknown>) => true
  )
  const ingest = createSelectorIngest({
    loadSites: async () => [CHATGPT],
    readConfigs: async (): Promise<Record<string, AiSelectorConfig>> =>
      existing ? { 'chatgpt.com': existing } : {},
    savePatch,
    broadcastConfigChanged: vi.fn()
  })
  const result = await ingest(pairPayload())
  expect(result.status).toBe('saved')
  return savePatch.mock.calls[0]![1]
}

function configFromPatch(patch: AiSelectorConfig): AutomationConfig {
  return {
    version: 2,
    submitMode: 'mixed',
    health: 'ready',
    ...patch
  }
}

afterEach(() => {
  document.body.innerHTML = ''
  resetAutomationCache()
})

describe('direct transfer in the real automation lookup', () => {
  it('stores a pair as staged candidates, not as primary selectors', async () => {
    const patch = await directPatch()

    expect(patch.input).toBeUndefined()
    expect(patch.button).toBeUndefined()
    expect(patch.repair).toMatchObject({
      input: { selector: '#composer', strategy: 'candidate', consecutiveSuccessCount: 0 },
      button: { selector: '#send', strategy: 'candidate', consecutiveSuccessCount: 0 }
    })
    expect(patch.inputFingerprint).toEqual(INPUT_FINGERPRINT)
    expect(patch.buttonFingerprint).toEqual(BUTTON_FINGERPRINT)
  })

  it('resolves both staged candidates in the generated automation lookup', async () => {
    const patch = await directPatch()
    document.body.innerHTML = DOM

    const result = (await window.eval(generateValidateSelectorsScript(configFromPatch(patch)))) as {
      diagnostics: {
        input?: { matchedSelector?: string; strategy?: string; recovered?: boolean }
        button?: { matchedSelector?: string; strategy?: string; recovered?: boolean }
      }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate',
      recovered: true
    })
    // jsdom has no layout, so the button's interactive-ready gate cannot pass
    // and its second lookup is a warm-cache hit. The resolved element is what
    // this regression is about.
    expect(result.diagnostics.button?.matchedSelector).toBe('#send')
  })

  it('serializes a staged-only pair into the runtime candidate lists', async () => {
    const patch = await directPatch()
    const serialized = serializeAutomationConfig(configFromPatch(patch))

    expect(serialized.input.primary).toBeNull()
    expect(serialized.input.repairSelector).toBe('#composer')
    expect(serialized.input.selectors).toContain('#composer')
    expect(serialized.button.primary).toBeNull()
    expect(serialized.button.repairSelector).toBe('#send')
    expect(serialized.button.selectors).toContain('#send')
  })

  it('stores a dynamic send button without needing it to exist in QuizLab at transfer time', async () => {
    // The composer only renders the send control after text is inserted. The
    // transfer must not depend on that DOM state; the first real send inserts
    // the user's message and the existing lookup waits for the button.
    document.body.innerHTML = '<textarea id="composer" data-testid="prompt"></textarea>'

    const patch = await directPatch()

    expect(patch.repair?.button?.selector).toBe('#send')
    expect(patch.button).toBeUndefined()
    // A lookup against the transfer-time DOM cannot resolve the button, but it
    // also must not throw or invent another control.
    resetAutomationCache()
    const result = (await window.eval(generateValidateSelectorsScript(configFromPatch(patch)))) as {
      diagnostics: { button?: { matchedSelector?: string | null; strategy?: string } }
    }
    expect(result.diagnostics.button?.matchedSelector ?? null).not.toBe('#send')
  })

  it('does not let a staged candidate overtake a working primary', async () => {
    const existing: AiSelectorConfig = {
      version: 2,
      input: 'textarea[data-testid="prompt"]',
      inputCandidates: ['textarea[data-testid="prompt"]'],
      inputFingerprint: INPUT_FINGERPRINT,
      button: '#send',
      buttonCandidates: ['#send'],
      buttonFingerprint: BUTTON_FINGERPRINT,
      submitMode: 'mixed',
      health: 'ready'
    }
    const patch = await directPatch(existing)
    document.body.innerHTML = DOM

    const config: AutomationConfig = {
      ...existing,
      repair: patch.repair,
      inputFingerprint: existing.inputFingerprint,
      buttonFingerprint: existing.buttonFingerprint
    }
    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: {
        input?: { matchedSelector?: string; strategy?: string; recovered?: boolean }
        button?: { matchedSelector?: string; strategy?: string; recovered?: boolean }
      }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: 'textarea[data-testid="prompt"]',
      strategy: 'direct'
    })
    expect(result.diagnostics.input?.recovered).not.toBe(true)
    expect(result.diagnostics.button?.matchedSelector).toBe('#send')
  })

  it('does not trust a staged candidate whose fingerprint describes a different element', async () => {
    document.body.innerHTML = '<textarea id="composer"></textarea>'
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: { tag: 'textarea', dataTestId: 'not-this-element' },
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          baseSelector: null,
          sourceFingerprint: { tag: 'textarea', dataTestId: 'not-this-element' }
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // The selector matches a unique element, but its identity disagrees with
    // the transferred fingerprint. It must not be accepted as the staged
    // candidate; any later result is the ordinary fallback pipeline.
    expect(result.diagnostics.input?.strategy).not.toBe('candidate')
  })

  it('keeps a staged candidate usable when the other locator fails to resolve', async () => {
    const patch = await directPatch()
    document.body.innerHTML = '<textarea id="composer" data-testid="prompt"></textarea>'
    resetAutomationCache()

    const result = (await window.eval(generateValidateSelectorsScript(configFromPatch(patch)))) as {
      success: boolean
      diagnostics: {
        input?: { matchedSelector?: string; strategy?: string }
        button?: { matchedSelector?: string | null }
      }
    }

    // The input still resolves from its staged candidate; the missing button
    // is reported as a normal lookup miss, not as a corrupted config.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate'
    })
    expect(result.diagnostics.button?.matchedSelector ?? null).toBeNull()
  })
})
