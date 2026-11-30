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
      input: {
        selector: '#composer',
        strategy: 'candidate',
        consecutiveSuccessCount: 0,
        sourceFingerprint: INPUT_FINGERPRINT
      },
      button: {
        selector: '#send',
        strategy: 'candidate',
        consecutiveSuccessCount: 0,
        sourceFingerprint: BUTTON_FINGERPRINT
      }
    })
    expect(patch.inputFingerprint).toBeUndefined()
    expect(patch.buttonFingerprint).toBeUndefined()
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

  it('refuses a staged candidate when a stable identity field conflicts', async () => {
    document.body.innerHTML =
      '<textarea id="composer" data-testid="prompt" placeholder="Ask anything"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', dataTestId: 'other-composer', role: 'textbox' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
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
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // Tag/type/role agree, but the stable data-testid disagrees. Generic
    // agreement alone must not accept the staged element.
    expect(result.diagnostics.input?.strategy).not.toBe('candidate')
  })

  it('accepts a staged composer through a field-specific semantic identity', async () => {
    document.body.innerHTML = '<textarea placeholder="Mesaj yazın"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', placeholder: 'Mesaj yazın' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: 'textarea[placeholder="Mesaj yazın"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          baseSelector: null,
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: 'textarea[placeholder="Mesaj yazın"]',
      strategy: 'candidate'
    })
  })

  it('does not accept a conflicting semantic label without stable identity', async () => {
    document.body.innerHTML = '<textarea placeholder="Other prompt"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', placeholder: 'Ask anything' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: 'textarea',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          baseSelector: null,
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input?.strategy).not.toBe('candidate')
  })

  it('does not accept generic tag/type agreement without identity evidence', async () => {
    document.body.innerHTML = '<div id="composer" role="textbox" contenteditable="true"></div>'
    resetAutomationCache()

    const fingerprint = { tag: 'div', role: 'textbox' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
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
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input?.strategy).not.toBe('candidate')
  })

  it('uses the staged fingerprint instead of the primary fingerprint', async () => {
    document.body.innerHTML =
      '<textarea id="composer" data-testid="prompt" placeholder="Ask anything"></textarea>'
    resetAutomationCache()

    const primaryFingerprint = { tag: 'textarea', dataTestId: 'old-prompt' }
    const stagedFingerprint = {
      tag: 'textarea',
      dataTestId: 'prompt',
      placeholder: 'Ask anything'
    }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#old-input',
      inputCandidates: ['#old-input'],
      inputFingerprint: primaryFingerprint,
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
          origin: 'discovery',
          candidates: ['#composer'],
          baseSelector: '#old-input',
          sourceFingerprint: stagedFingerprint
        }
      }
    }

    const serialized = serializeAutomationConfig(config)
    expect(serialized.input.fingerprint).toEqual(primaryFingerprint)
    expect(serialized.input.repairFingerprint).toEqual(stagedFingerprint)

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // The old primary selector is gone. The staged selector must be checked
    // against its own fingerprint; using the primary fingerprint would reject
    // the real composer for a data-testid conflict.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate',
      confidenceLevel: 'high'
    })
  })

  it('resolves a bounded staged alternative when the first staged selector is stale', async () => {
    document.body.innerHTML = '<textarea id="composer" data-testid="prompt"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', dataTestId: 'prompt' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: '#missing-composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          origin: 'manual',
          candidates: ['#missing-composer', '#composer'],
          baseSelector: null,
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate'
    })
  })

  it('replaces a primary that resolves to a contradicting identity with an automatic candidate', async () => {
    document.body.innerHTML = `
      <textarea id="old-input" data-testid="not-the-prompt"></textarea>
      <textarea id="composer" data-testid="prompt"></textarea>
    `
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#old-input',
      inputCandidates: ['#old-input'],
      inputFingerprint: { tag: 'textarea', dataTestId: 'old-prompt' },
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
          origin: 'discovery',
          candidates: ['#composer'],
          baseSelector: '#old-input',
          sourceFingerprint: { tag: 'textarea', dataTestId: 'prompt' }
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate'
    })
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

  it('allows an explicit manual candidate to be preferred over a healthy primary', async () => {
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

    expect(serializeAutomationConfig(config).input.repairManual).toBe(true)
    // The user explicitly picked this element in Chrome; it is still only a
    // staged candidate, but it may be used without waiting for the old primary
    // to break first.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate',
      recovered: true
    })
    expect(result.diagnostics.button?.matchedSelector).toBe('#send')
  })

  it('does not let an automatic candidate overtake a healthy primary', async () => {
    document.body.innerHTML = DOM
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      input: 'textarea[data-testid="prompt"]',
      inputCandidates: ['textarea[data-testid="prompt"]'],
      inputFingerprint: INPUT_FINGERPRINT,
      button: '#send',
      buttonCandidates: ['#send'],
      buttonFingerprint: BUTTON_FINGERPRINT,
      submitMode: 'mixed',
      health: 'ready',
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2,
          origin: 'discovery',
          candidates: ['#composer'],
          baseSelector: 'textarea[data-testid="prompt"]',
          sourceFingerprint: INPUT_FINGERPRINT
        }
      }
    }

    expect(serializeAutomationConfig(config).input.repairManual).toBe(false)
    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { matchedSelector?: string; strategy?: string } }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: 'textarea[data-testid="prompt"]',
      strategy: 'direct'
    })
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

  it('evaluates the same selector under a new staged identity when the primary fingerprint conflicts', async () => {
    document.body.innerHTML = '<textarea id="composer" data-testid="prompt"></textarea>'
    resetAutomationCache()

    const primaryFingerprint = { tag: 'textarea', dataTestId: 'old-prompt' }
    const stagedFingerprint = { tag: 'textarea', dataTestId: 'prompt' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#composer',
      inputCandidates: ['#composer'],
      inputFingerprint: primaryFingerprint,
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
          origin: 'discovery',
          candidates: ['#composer'],
          baseSelector: '#composer',
          sourceFingerprint: stagedFingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // Same CSS selector, two identities: the old primary fingerprint conflicts,
    // but the staged one describes the element that is really there. The string
    // alone must not make the staged candidate invisible.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate'
    })
  })

  it('evaluates the staged identity of a shared selector before the scan can stop', async () => {
    // Duplicate ids are invalid HTML but real pages produce them; the selector
    // alone is ambiguous and only the fingerprint can tell the twins apart.
    document.body.innerHTML = `
      <textarea id="composer" placeholder="weak"></textarea>
      <textarea id="composer" data-testid="prompt"></textarea>
    `
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#composer',
      inputCandidates: ['#composer'],
      inputFingerprint: { tag: 'textarea', placeholder: 'weak' },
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
          origin: 'manual',
          candidates: ['#composer'],
          baseSelector: '#composer',
          sourceFingerprint: { tag: 'textarea', dataTestId: 'prompt' }
        }
      }
    }

    const serialized = serializeAutomationConfig(config)
    // One shared selector, but two different trust contexts.
    expect(serialized.input.selectors.filter((entry) => entry === '#composer')).toHaveLength(1)
    expect(serialized.input.primary).toBe('#composer')
    expect(serialized.input.repairSelector).toBe('#composer')

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // The primary fingerprint picks the weak twin and has id priority. The scan
    // must still evaluate the stronger staged identity before stopping.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'candidate'
    })
  }, 15000)

  it('keeps a shared selector direct when primary and staged identities agree', async () => {
    document.body.innerHTML =
      '<textarea id="composer" data-testid="prompt" placeholder="Ask anything"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', dataTestId: 'prompt' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#composer',
      inputCandidates: ['#composer'],
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 2,
          consecutiveSuccessCount: 2,
          origin: 'manual',
          candidates: ['#composer'],
          baseSelector: '#composer',
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // Same selector, same element, same identity: no recovery, no promotion.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#composer',
      strategy: 'direct'
    })
  }, 15000)

  it('does not revive a strongly conflicting primary element through fingerprint fallback', async () => {
    document.body.innerHTML = '<div id="composer" data-testid="prompt" role="button"></div>'
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#composer',
      inputCandidates: ['#composer'],
      inputFingerprint: { tag: 'div', dataTestId: 'prompt', role: 'textbox' }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // The selector path rejects the role conflict. The fingerprint selector
    // `div[data-testid="prompt"]` would still resolve the same node, so the
    // fallback has to apply the same strong-conflict rule.
    expect(result.diagnostics.input?.strategy).not.toBe('fingerprint')
  }, 15000)

  it('keeps a valid primary fingerprint fallback working', async () => {
    document.body.innerHTML = '<textarea data-testid="prompt"></textarea>'
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#missing-composer',
      inputCandidates: ['#missing-composer'],
      inputFingerprint: { tag: 'textarea', dataTestId: 'prompt' }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input).toMatchObject({
      strategy: 'fingerprint',
      matchedSelector: 'textarea[data-testid="prompt"]'
    })
  }, 15000)

  it('still reaches a manual candidate that sorts after a healthy id primary', async () => {
    document.body.innerHTML = `
      <textarea id="primary-composer" data-testid="primary"></textarea>
      <textarea data-testid="prompt"></textarea>
    `
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#primary-composer',
      inputCandidates: ['#primary-composer'],
      inputFingerprint: { tag: 'textarea', dataTestId: 'primary' },
      repair: {
        input: {
          selector: 'textarea[data-testid="prompt"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          origin: 'manual',
          candidates: ['textarea[data-testid="prompt"]'],
          baseSelector: '#primary-composer',
          sourceFingerprint: { tag: 'textarea', dataTestId: 'prompt' }
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // `#primary-composer` has id priority and would normally end the scan;
    // the manual pick still has to be evaluated and preferred.
    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: 'textarea[data-testid="prompt"]',
      strategy: 'candidate'
    })
  })

  it('keeps an automatic candidate behind a healthy id primary even after the early scan exit', async () => {
    document.body.innerHTML = `
      <textarea id="primary-composer" data-testid="primary"></textarea>
      <textarea data-testid="prompt"></textarea>
    `
    resetAutomationCache()

    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      input: '#primary-composer',
      inputCandidates: ['#primary-composer'],
      inputFingerprint: { tag: 'textarea', dataTestId: 'primary' },
      repair: {
        input: {
          selector: 'textarea[data-testid="prompt"]',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          origin: 'discovery',
          candidates: ['textarea[data-testid="prompt"]'],
          baseSelector: '#primary-composer',
          sourceFingerprint: { tag: 'textarea', dataTestId: 'prompt' }
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input).toMatchObject({
      matchedSelector: '#primary-composer',
      strategy: 'direct'
    })
  })

  it('revalidates the staged fingerprint on a warm cache hit', async () => {
    document.body.innerHTML = '<textarea id="composer" data-testid="prompt"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', dataTestId: 'prompt' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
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
          candidates: ['#composer'],
          sourceFingerprint: fingerprint
        }
      }
    }
    type ValidateResult = {
      diagnostics: { input?: { strategy?: string; cacheHits?: number } }
    }

    const first = (await window.eval(generateValidateSelectorsScript(config))) as ValidateResult
    expect(first.diagnostics.input?.strategy).toBe('candidate')

    document.getElementById('composer')?.setAttribute('data-testid', 'other')
    const second = (await window.eval(generateValidateSelectorsScript(config))) as ValidateResult

    // The cached node no longer satisfies the staged fingerprint. A warm hit
    // would keep trusting the old element; it must be invalidated and resolved
    // (or rejected) again.
    expect(second.diagnostics.input?.cacheHits ?? 0).toBe(0)
    expect(second.diagnostics.input?.strategy).not.toBe('cache')
  }, 15000)

  it('fails safe when staged alternatives resolve to two different elements', async () => {
    document.body.innerHTML = `
      <textarea id="composer-a" data-testid="prompt"></textarea>
      <textarea id="composer-b" data-testid="prompt"></textarea>
    `
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', dataTestId: 'prompt' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: '#composer-a',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          candidates: ['#composer-a', '#composer-b'],
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // Both twins match the same strong identity, so neither may win by array
    // order. A fingerprint fallback that cannot disambiguate must not pretend
    // one of the rejected candidates was safe.
    expect(result.diagnostics.input?.strategy).not.toBe('candidate')
    expect(result.diagnostics.input?.strategy).not.toBe('fingerprint')
  }, 15000)

  it('does not let a generic fingerprint fallback revive a rejected staged identity', async () => {
    document.body.innerHTML = '<textarea id="composer"></textarea>'
    resetAutomationCache()

    const generic = { tag: 'textarea' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: generic,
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
          candidates: ['#composer'],
          sourceFingerprint: generic
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    // The selector scan refused this identity as insufficient. The fingerprint
    // path must not wave the same element through on tag agreement alone.
    expect(result.diagnostics.input?.strategy).not.toBe('fingerprint')
    expect(result.diagnostics.input?.strategy).not.toBe('candidate')
  })

  it('keeps a strong staged fingerprint fallback when the staged selector itself is stale', async () => {
    document.body.innerHTML = '<textarea id="composer" data-testid="prompt"></textarea>'
    resetAutomationCache()

    const fingerprint = { tag: 'textarea', dataTestId: 'prompt' }
    const config: AutomationConfig = {
      version: 2,
      submitMode: 'mixed',
      health: 'ready',
      inputFingerprint: fingerprint,
      repair: {
        input: {
          selector: '#missing-composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0,
          candidates: ['#missing-composer'],
          sourceFingerprint: fingerprint
        }
      }
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: { strategy?: string; matchedSelector?: string | null } }
    }

    expect(result.diagnostics.input).toMatchObject({
      strategy: 'fingerprint',
      matchedSelector: 'textarea[data-testid="prompt"]'
    })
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
