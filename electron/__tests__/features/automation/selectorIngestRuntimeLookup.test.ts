/**
 * What Chrome verified must be what the automation later resolves.
 *
 * Ingest and the AI Sender use the same candidate list, but not the same
 * ordering: the runtime sorts candidates by selector priority before resolving
 * them. A candidate that is only correct with the fingerprint (a generic
 * `button`) therefore loses to a class candidate that uniquely matches a twin
 * (the voice button), even though verification passed the pick. This suite
 * exercises the real generated validation script in a DOM, not the verifier.
 */
import { describe, expect, it, vi } from 'vitest'

import type { AiSelectorConfig, AutomationSelectorDiagnostics } from '@shared-core/types'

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
  canonicalHostname: 'openai.com'
}

const HTML = `
  <textarea data-testid="prompt" placeholder="Ask anything"></textarea>
  <button class="cursor-interaction" type="button" aria-label="Start voice mode"></button>
  <button type="submit" aria-label="Send" >Send</button>
`

function loadDom(): void {
  document.body.innerHTML = HTML
}

const DYNAMIC_HTML = `
  <textarea id="composer" data-testid="prompt" placeholder="Ask anything"></textarea>
  <button id="send" type="submit" aria-label="Send message">Send</button>
`

function loadStagedDom(): void {
  document.body.innerHTML = DYNAMIC_HTML
}

function resetAutomationCache(): void {
  delete (window as { __quizlabReaderAutomationCache?: unknown }).__quizlabReaderAutomationCache
}

function stagedConfig(): AiSelectorConfig {
  const inputFingerprint = {
    tag: 'textarea',
    dataTestId: 'prompt',
    placeholder: 'Ask anything'
  }
  const buttonFingerprint = { tag: 'button', type: 'submit', ariaLabel: 'Send message' }
  return {
    version: 2,
    input: null,
    button: null,
    inputFingerprint,
    buttonFingerprint,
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
        sourceFingerprint: inputFingerprint
      },
      button: {
        selector: '#send',
        strategy: 'candidate',
        confidenceScore: 95,
        confidenceLevel: 'high',
        firstSeenAt: 1,
        lastSeenAt: 1,
        successCount: 0,
        consecutiveSuccessCount: 0,
        baseSelector: null,
        sourceFingerprint: buttonFingerprint
      }
    }
  }
}

async function storedPatch() {
  const savePatch = vi.fn(async (_hostname: string, _patch: Record<string, unknown>) => true)
  const ingest = createSelectorIngest({
    loadSites: async () => [CHATGPT],
    readConfigs: async () => ({}),
    savePatch,
    findViewForSite: async () => ({ viewId: 'tab-1', url: 'https://chatgpt.com/' }),
    executeScript: async () => ({
      success: true,
      action: 'verify_locator',
      field: 'button',
      href: 'https://chatgpt.com/',
      matchedSelector: 'button',
      strategy: 'direct',
      descriptor: { tag: 'button', type: 'submit', ariaLabel: 'Send', text: 'Send' },
      attempts: [
        {
          selector: 'button.cursor-interaction',
          matchedSelector: 'button.cursor-interaction',
          strategy: 'direct',
          descriptor: { tag: 'button', type: 'button', ariaLabel: 'Start voice mode', text: '' }
        },
        {
          selector: 'button',
          matchedSelector: 'button',
          strategy: 'direct',
          descriptor: { tag: 'button', type: 'submit', ariaLabel: 'Send', text: 'Send' }
        }
      ],
      diagnostics: { button: { ambiguous: false } }
    }),
    getViewUrl: async () => 'https://chatgpt.com/',
    broadcastConfigChanged: vi.fn()
  })

  const result = await ingest({
    version: 1,
    requestId: 'runtime-lookup-0123456789',
    hostname: 'chatgpt.com',
    field: 'button',
    selector: 'button',
    candidates: ['button', 'button.cursor-interaction'],
    fingerprint: { tag: 'button', type: 'submit', ariaLabel: 'Send', text: 'Send' },
    sourceUrl: 'https://chatgpt.com/'
  })
  expect(result.status).toBe('saved')
  const [, patch] = savePatch.mock.calls[0]
  return patch as Record<string, unknown>
}

const INPUT = {
  input: 'textarea[data-testid="prompt"]',
  inputCandidates: ['textarea[data-testid="prompt"]'],
  inputFingerprint: { tag: 'textarea', dataTestId: 'prompt', placeholder: 'Ask anything' }
}

describe('stored pick in the real automation lookup', () => {
  it('drops the candidate that resolved to the voice button', async () => {
    const patch = await storedPatch()
    expect(patch.button).toBe('button')
    expect(patch.buttonCandidates).toEqual(['button'])
  })

  it('resolves the stored pick to the send button, not the higher-priority twin', async () => {
    const patch = await storedPatch()
    loadDom()
    const script = generateValidateSelectorsScript({
      version: 2,
      ...INPUT,
      button: patch.button as string,
      buttonCandidates: patch.buttonCandidates as string[],
      buttonFingerprint: patch.buttonFingerprint as never,
      submitMode: 'mixed',
      health: 'ready'
    })

    const result = (await window.eval(script)) as {
      success: boolean
      diagnostics: { button?: { matchedSelector?: string } }
    }
    // jsdom has no layout, so the interactive-ready gate cannot pass; the
    // resolved element is what this regression is about.
    expect(result.diagnostics.button?.matchedSelector).toBe('button')
  })

  it('would pick the voice button if the conflicting candidate stayed stored', async () => {
    const patch = await storedPatch()
    loadDom()
    // The pre-fix storage kept every Chrome candidate. This is the regression
    // the filter prevents: the class candidate outranks `button` and resolves
    // uniquely to the wrong element, without consulting the fingerprint.
    const script = generateValidateSelectorsScript({
      version: 2,
      ...INPUT,
      button: patch.button as string,
      buttonCandidates: ['button', 'button.cursor-interaction'],
      buttonFingerprint: patch.buttonFingerprint as never,
      submitMode: 'mixed',
      health: 'ready'
    })

    const result = (await window.eval(script)) as {
      success: boolean
      diagnostics: { button?: { matchedSelector?: string } }
    }
    // jsdom has no layout, so the interactive-ready gate cannot pass; the
    // resolved element is what this regression is about.
    expect(result.diagnostics.button?.matchedSelector).toBe('button.cursor-interaction')
  })

  it('drops an insufficient-evidence twin candidate so runtime lookup never picks it', async () => {
    const savePatch = vi.fn(async (_hostname: string, _patch: Record<string, unknown>) => true)
    const ingest = createSelectorIngest({
      loadSites: async () => [CHATGPT],
      readConfigs: async () => ({}),
      savePatch,
      findViewForSite: async () => ({ viewId: 'tab-1', url: 'https://chatgpt.com/' }),
      executeScript: async () => ({
        success: true,
        action: 'verify_locator',
        field: 'button',
        href: 'https://chatgpt.com/',
        matchedSelector: 'button',
        strategy: 'direct',
        descriptor: { tag: 'button', type: 'submit', ariaLabel: 'Send', text: 'Send' },
        attempts: [
          {
            selector: 'button.cursor-interaction',
            matchedSelector: 'button.cursor-interaction',
            strategy: 'direct',
            // Same tag + shared class only (no type mismatch, no semantic match) -> insufficient
            descriptor: {
              tag: 'button',
              classTokens: ['cursor-interaction'],
              ariaLabel: 'Start voice mode'
            }
          },
          {
            selector: 'button',
            matchedSelector: 'button',
            strategy: 'direct',
            descriptor: { tag: 'button', type: 'submit', ariaLabel: 'Send', text: 'Send' }
          }
        ],
        diagnostics: { button: { ambiguous: false } }
      }),
      getViewUrl: async () => 'https://chatgpt.com/',
      broadcastConfigChanged: vi.fn()
    })

    const ingestResult = await ingest({
      version: 1,
      requestId: 'runtime-lookup-insufficient-1',
      hostname: 'chatgpt.com',
      field: 'button',
      selector: 'button',
      candidates: ['button', 'button.cursor-interaction', '#unverified-id'],
      fingerprint: {
        tag: 'button',
        type: 'submit',
        classTokens: ['cursor-interaction'],
        ariaLabel: 'Send',
        text: 'Send'
      },
      sourceUrl: 'https://chatgpt.com/'
    })
    expect(ingestResult.status).toBe('saved')
    const [, patch] = savePatch.mock.calls[0]
    expect(patch.buttonCandidates).toEqual(['button'])

    loadDom()
    const script = generateValidateSelectorsScript({
      version: 2,
      ...INPUT,
      button: patch.button as string,
      buttonCandidates: patch.buttonCandidates as string[],
      buttonFingerprint: patch.buttonFingerprint as never,
      submitMode: 'mixed',
      health: 'ready'
    })
    const lookupResult = (await window.eval(script)) as {
      diagnostics: { button?: { matchedSelector?: string } }
    }
    expect(lookupResult.diagnostics.button?.matchedSelector).toBe('button')
  })

  it('serializes the updated waitFor selector first after a new input pick', () => {
    const serialized = serializeAutomationConfig({
      version: 2,
      input: '#new-input',
      inputCandidates: ['#new-input'],
      waitFor: '#new-input',
      button: 'button',
      buttonCandidates: ['button'],
      submitMode: 'mixed',
      health: 'ready'
    })
    expect(serialized.waitFor.selectors).toEqual(['#new-input'])
  })

  it('reports a staged-only selector as a recovery, not a primary hit', async () => {
    loadStagedDom()
    resetAutomationCache()
    const config = stagedConfig()
    const serialized = serializeAutomationConfig(config)
    expect(serialized.input.primary).toBeNull()
    expect(serialized.input.repairSelector).toBe('#composer')

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: AutomationSelectorDiagnostics }
    }
    expect(result.diagnostics.input).toMatchObject({
      strategy: 'candidate',
      recovered: true,
      stableSelector: '#composer'
    })
  })

  it('replays recovery evidence on a cache hit for a staged selector', async () => {
    loadStagedDom()
    resetAutomationCache()
    const config = stagedConfig()
    const script = generateValidateSelectorsScript(config)

    const first = (await window.eval(script)) as {
      diagnostics: { input?: AutomationSelectorDiagnostics }
    }
    expect(first.diagnostics.input).toMatchObject({
      strategy: 'candidate',
      recovered: true,
      stableSelector: '#composer'
    })

    const second = (await window.eval(script)) as {
      diagnostics: { input?: AutomationSelectorDiagnostics }
    }
    expect(second.diagnostics.input?.strategy).toBe('cache')
    // Warm cache must not erase the fact that this is a staged recovery, or the
    // promotion counter would stop advancing on later sends.
    expect(second.diagnostics.input?.recovered).toBe(true)
    expect(second.diagnostics.input?.stableSelector).toBe('#composer')
  })

  it('does not let a staged selector overtake a working primary', async () => {
    loadStagedDom()
    resetAutomationCache()
    const config: AiSelectorConfig = {
      ...stagedConfig(),
      input: 'textarea[data-testid="prompt"]',
      inputCandidates: ['textarea[data-testid="prompt"]']
    }

    const result = (await window.eval(generateValidateSelectorsScript(config))) as {
      diagnostics: { input?: AutomationSelectorDiagnostics }
    }
    // The staged #composer has a higher CSS priority than the working primary,
    // but a live primary must still win and stay a direct hit.
    expect(result.diagnostics.input?.matchedSelector).toBe('textarea[data-testid="prompt"]')
    expect(result.diagnostics.input?.strategy).toBe('direct')
    expect(result.diagnostics.input?.recovered).not.toBe(true)
  })
})

describe('dynamic send button on a background verification view', () => {
  it('refuses the pair without writing when the empty composer has no send button', async () => {
    // Chrome picked both elements while its composer had text. The background
    // QuizLab view is empty, so its composer renders no send control at all.
    document.body.innerHTML =
      '<textarea id="composer" data-testid="prompt" placeholder="Ask anything"></textarea>'
    resetAutomationCache()

    const savePatch = vi.fn(async (_hostname: string, _patch: Record<string, unknown>) => true)
    const scripts: string[] = []
    const ingest = createSelectorIngest({
      loadSites: async () => [CHATGPT],
      readConfigs: async () => ({}),
      savePatch,
      findViewForSite: async () => null,
      openViewForSite: async () => ({
        status: 'opened',
        view: {
          viewId: 'temp-view',
          url: 'https://chatgpt.com/',
          documentToken: '1:1',
          background: true
        }
      }),
      executeScript: async (_viewId, script) => {
        scripts.push(script)
        const result = await window.eval(script)
        // jsdom's origin is not chatgpt.com. Normalize only the reported href so
        // the ingest document check sees the same page the fixture represents.
        if (result && typeof result === 'object' && 'href' in result) {
          ;(result as { href: string }).href = 'https://chatgpt.com/'
        }
        return result
      },
      getViewUrl: async () => 'https://chatgpt.com/',
      getViewDocumentToken: async () => '1:1',
      broadcastConfigChanged: vi.fn()
    })

    const result = await ingest({
      version: 1,
      requestId: 'dynamic-button-0123456789',
      hostname: 'chatgpt.com',
      field: 'pair',
      input: {
        selector: '#composer',
        candidates: ['#composer'],
        fingerprint: { tag: 'textarea', dataTestId: 'prompt', placeholder: 'Ask anything' },
        sourceUrl: 'https://chatgpt.com/'
      },
      button: {
        selector: '#send',
        candidates: ['#send'],
        fingerprint: { tag: 'button', type: 'submit', ariaLabel: 'Send message' },
        sourceUrl: 'https://chatgpt.com/'
      },
      sourceUrl: 'https://chatgpt.com/'
    })

    // The input is real and verified, but the pair is refused as a whole. The
    // unverified button is never stored as a primary or a staged candidate.
    expect(result).toEqual({
      status: 'verification_failed',
      reason: 'read_only_verification_failed',
      failedField: 'button'
    })
    expect(savePatch).not.toHaveBeenCalled()
    expect(scripts.some((script) => script.includes('probe: true'))).toBe(false)
    expect(scripts.length).toBe(2)
    expect(scripts[0]).toContain("field: 'input'")
    expect(scripts[1]).toContain("field: 'button'")
  })
})
