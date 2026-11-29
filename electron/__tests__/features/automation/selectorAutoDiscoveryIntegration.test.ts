/**
 * End-to-end discovery against real composer DOM shapes.
 *
 * Unlike the mocked orchestration tests, this suite evaluates the *generated*
 * static discovery and verification scripts in the same DOM. It covers the
 * preserved-input/preserved-button pair relation and proves that a send control
 * which only exists while the composer has text falls back to manual selection
 * instead of running an active probe.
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
 * exists. This is the shape automatic discovery must now leave to the manual
 * picker: revealing it would require writing a probe character into the user's
 * composer.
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

function buildTwoComposerPage() {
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
  const firstSend = document.createElement('button')
  firstSend.id = 'first-send'
  firstSend.setAttribute('data-testid', 'first-send')
  firstSend.setAttribute('type', 'submit')
  firstSend.setAttribute('aria-label', 'Send message')
  firstShell.append(firstInput, firstSend)

  // A second, stronger composer with its own send control.
  const secondShell = document.createElement('div')
  secondShell.setAttribute('data-composer-body', '')
  const secondInput = document.createElement('div')
  secondInput.id = 'second-box'
  secondInput.setAttribute('contenteditable', 'true')
  secondInput.setAttribute('role', 'textbox')
  secondInput.setAttribute('data-testid', 'prompt-textarea')
  secondInput.setAttribute('aria-label', 'Message')
  secondInput.innerHTML = '<p><br></p>'
  const secondControls = document.createElement('div')
  const secondSend = document.createElement('button')
  secondSend.id = 'second-send'
  secondSend.setAttribute('data-testid', 'send')
  secondSend.setAttribute('type', 'submit')
  secondSend.setAttribute('aria-label', 'Send message')
  secondControls.appendChild(secondSend)
  secondShell.append(secondInput, secondControls)
  page.append(firstShell, secondShell)
  document.body.append(page)
  stubRect(firstShell, 300, 0, 800, 120)
  stubRect(firstInput, 320, 20, 600, 48)
  stubRect(firstSend, 322, 730, 40, 40)
  stubRect(secondShell, 700, 0, 800, 120)
  stubRect(secondInput, 720, 20, 600, 48)
  stubRect(secondControls, 720, 640, 120, 48)
  stubRect(secondSend, 722, 730, 40, 40)
  return { firstShell, firstInput, firstSend, secondShell, secondInput, secondSend }
}

describe('automatic discovery against a real composer DOM', () => {
  it('does not pair a discovered button with a different preserved composer', async () => {
    buildTwoComposerPage()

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

  it('accepts the discovered button that belongs to the preserved composer', async () => {
    buildTwoComposerPage()

    const outcome = await discoverSelectorsForHost('chatgpt.com', {
      submitMode: 'mixed',
      missingFields: ['button'],
      preservedInput: {
        selector: '#second-box',
        candidates: ['#second-box'],
        // Inherited defaults can arrive without a fingerprint; the main process
        // must derive one from the unique live element instead of casting null.
        fingerprint: null
      },
      force: true
    })

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['button'])
    expect(state.saves).toHaveLength(1)
    const patch = state.saves[0].patch as {
      repair?: { button?: { selector?: string } }
    }
    expect(patch.repair?.button?.selector).toBe('#second-send')
  })

  it('does not pair a discovered composer with a preserved button from another composer', async () => {
    buildTwoComposerPage()

    const outcome = await discoverSelectorsForHost('chatgpt.com', {
      submitMode: 'mixed',
      missingFields: ['input'],
      preservedButton: {
        selector: '#first-send',
        candidates: ['#first-send'],
        fingerprint: {
          tag: 'button',
          type: 'submit',
          dataTestId: 'first-send',
          ariaLabel: 'Send message'
        }
      },
      force: true
    })

    expect(outcome.status).toBe('verification_failed')
    expect(outcome.reason).toBe('pair_mismatch')
    expect(state.saves).toHaveLength(0)
  })

  it('accepts a discovered composer when the preserved button belongs to it', async () => {
    buildTwoComposerPage()

    const outcome = await discoverSelectorsForHost('chatgpt.com', {
      submitMode: 'mixed',
      missingFields: ['input'],
      preservedButton: {
        selector: '#second-send',
        candidates: ['#second-send'],
        fingerprint: {
          tag: 'button',
          type: 'submit',
          dataTestId: 'send',
          ariaLabel: 'Send message'
        }
      },
      force: true
    })

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['input'])
    expect(state.saves).toHaveLength(1)
    const patch = state.saves[0].patch as {
      repair?: { input?: { selector?: string }; button?: unknown }
    }
    expect(patch.repair?.input?.selector).toBe('#second-box')
    expect(patch.repair?.button).toBeUndefined()
  })

  it('does not run the active differential probe for a text-only send control', async () => {
    const { composer } = buildDynamicPage()

    const outcome = await discoverSelectorsForHost('chatgpt.com')

    // The button only exists while the composer has text. Automatic discovery
    // must not type a probe character to reveal it; the manual picker remains
    // the safe path for this shape.
    expect(outcome.status).toBe('input_only')
    expect(state.saves).toHaveLength(0)
    expect(state.executed.some((script) => script.includes('probeWindowMs'))).toBe(false)
    expect(state.executed.some((script) => script.includes("action: 'probe_composer'"))).toBe(false)
    expect(composer.textContent).toBe('')
    expect(document.querySelector('[data-testid="send"]')).toBeNull()
  })
})
