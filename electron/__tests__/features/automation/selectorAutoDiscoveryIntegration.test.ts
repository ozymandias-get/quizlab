/**
 * End-to-end discovery against a dynamic composer.
 *
 * Unlike the mocked orchestration tests, this suite evaluates the *generated*
 * discovery and verification scripts in the same DOM. The send control only
 * exists while the composer has text, so the only way the flow can succeed is
 * the real differential discovery plus the real probe-based button verification.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  configs: {} as Record<string, Record<string, unknown>>,
  saves: [] as Array<{ hostname: string; patch: Record<string, unknown> }>,
  executed: [] as string[]
}))

vi.mock('../../../features/ai-view/aiViewState.js', () => ({
  listManagedAiViewIds: () => ['view-1']
}))

vi.mock('../../../features/ai-view/aiWebContentsViewManager.js', () => ({
  executeAiViewScript: vi.fn(async (_viewId: string, script: string) => {
    state.executed.push(script)
    return await (0, eval)(script)
  }),
  getAiViewDocumentToken: vi.fn(() => 'doc-1'),
  getAiViewUrl: vi.fn(() => 'https://chatgpt.com/')
}))

vi.mock('../../../features/ai/aiConfigHandlers.js', () => ({
  readAiConfigMap: vi.fn(async () => structuredClone(state.configs)),
  saveAiConfigPatch: vi.fn(async (hostname: string, patch: Record<string, unknown>) => {
    state.saves.push({ hostname, patch })
    state.configs[hostname] = { ...(state.configs[hostname] ?? {}), ...patch }
    return true
  })
}))

vi.mock('../../../app/windowManager.js', () => ({ getMainWindow: () => null }))
vi.mock('../../../app/constants.js', () => ({
  APP_CONFIG: { IPC_CHANNELS: { AI_CONFIG_CHANGED: 'ai-config-changed' } }
}))
vi.mock('../../../core/logger.js', () => ({
  Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import {
  __resetSelectorDiscoveryStateForTests,
  discoverSelectorsForHost
} from '../../../features/ai/selectorAutoDiscovery.js'

function stubRect(el: Element, top: number, left: number, width: number, height: number): void {
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({})
    }) as DOMRect
}

/**
 * A ChatGPT-like composer whose send control is rendered only while text
 * exists. This is the exact shape the differential probe exists for.
 */
function buildDynamicPage() {
  document.body.innerHTML = ''
  Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
  const shell = document.createElement('div')
  shell.setAttribute('data-composer-body', '')
  const composer = document.createElement('div')
  composer.id = 'prompt-textarea'
  composer.setAttribute('contenteditable', 'true')
  composer.setAttribute('role', 'textbox')
  composer.setAttribute('aria-label', 'Message')
  composer.setAttribute('data-testid', 'prompt-textarea')
  composer.innerHTML = '<p><br></p>'
  const controls = document.createElement('div')
  shell.append(composer, controls)
  document.body.append(shell)
  stubRect(shell, 700, 0, 800, 120)
  stubRect(composer, 720, 20, 600, 48)
  stubRect(controls, 720, 640, 120, 48)

  const sync = () => {
    const text = composer.textContent || ''
    const existing = controls.querySelector('[data-testid="send"]')
    if (text.length > 0 && !existing) {
      const button = document.createElement('button')
      button.setAttribute('data-testid', 'send')
      button.setAttribute('type', 'submit')
      button.setAttribute('aria-label', 'Send message')
      stubRect(button, 722, 730, 40, 40)
      controls.append(button)
    } else if (text.length === 0 && existing) {
      existing.remove()
    }
  }
  sync()
  new MutationObserver(sync).observe(composer, {
    childList: true,
    subtree: true,
    characterData: true
  })
  return { composer, controls }
}

beforeEach(() => {
  __resetSelectorDiscoveryStateForTests()
  state.configs = {}
  state.saves = []
  state.executed = []
})

describe('automatic discovery against a dynamic composer', () => {
  it('does not pair a discovered button with a different preserved composer', async () => {
    document.body.innerHTML = ''
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
    const page = document.createElement('div')

    // Preserved default composer: a plain textarea, lower semantic score.
    const firstShell = document.createElement('div')
    firstShell.setAttribute('data-composer-body', '')
    const firstInput = document.createElement('textarea')
    firstInput.id = 'first-box'
    firstInput.setAttribute('data-testid', 'first-box')
    firstInput.setAttribute('placeholder', 'Message')
    firstShell.appendChild(firstInput)

    // A second, stronger composer whose send control only appears with text.
    const secondShell = document.createElement('div')
    secondShell.setAttribute('data-composer-body', '')
    const secondInput = document.createElement('div')
    secondInput.setAttribute('contenteditable', 'true')
    secondInput.setAttribute('role', 'textbox')
    secondInput.setAttribute('data-testid', 'prompt-textarea')
    secondInput.setAttribute('aria-label', 'Message')
    secondInput.innerHTML = '<p><br></p>'
    const secondControls = document.createElement('div')
    const secondSend = document.createElement('button')
    secondSend.setAttribute('data-testid', 'send')
    secondSend.setAttribute('type', 'submit')
    secondSend.setAttribute('aria-label', 'Send message')
    secondControls.appendChild(secondSend)
    secondShell.append(secondInput, secondControls)
    page.append(firstShell, secondShell)
    document.body.append(page)
    stubRect(firstShell, 300, 0, 800, 120)
    stubRect(firstInput, 320, 20, 600, 48)
    stubRect(secondShell, 700, 0, 800, 120)
    stubRect(secondInput, 720, 20, 600, 48)
    stubRect(secondControls, 720, 640, 120, 48)
    stubRect(secondSend, 722, 730, 40, 40)

    const outcome = await discoverSelectorsForHost('chatgpt.com', {
      submitMode: 'mixed',
      missingFields: ['button'],
      preservedInput: {
        selector: '#first-box',
        candidates: ['#first-box'],
        fingerprint: {
          tag: 'textarea',
          dataTestId: 'first-box',
          placeholder: 'Message'
        }
      },
      force: true
    })

    expect(outcome.status).toBe('verification_failed')
    expect(outcome.reason).toBe('pair_mismatch')
    expect(state.saves).toHaveLength(0)
  })

  it('discovers the text-only send control and verifies it through the real probe', async () => {
    const { composer } = buildDynamicPage()

    const outcome = await discoverSelectorsForHost('chatgpt.com')

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['input', 'button'])
    expect(state.saves).toHaveLength(1)
    const patch = state.saves[0].patch as {
      input?: unknown
      button?: unknown
      repair?: {
        input?: { selector?: string; consecutiveSuccessCount?: number }
        button?: { selector?: string; consecutiveSuccessCount?: number }
      }
    }
    expect(patch.input).toBeUndefined()
    expect(patch.button).toBeUndefined()
    expect(patch.repair?.input?.selector).toBeTruthy()
    expect(patch.repair?.button?.selector).toContain('send')
    expect(patch.repair?.input?.consecutiveSuccessCount).toBe(0)
    expect(patch.repair?.button?.consecutiveSuccessCount).toBe(0)

    // The real verification path had to use the bounded probe: a read-only
    // lookup after cleanup would never see the send control.
    expect(state.executed.some((script) => script.includes("action: 'probe_composer'"))).toBe(true)
    // The probe cleaned up: the composer and the page are back to empty.
    expect(composer.textContent).toBe('')
    expect(document.querySelector('[data-testid="send"]')).toBeNull()
  })
})
