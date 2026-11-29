/**
 * End-to-end orchestration of automatic discovery inside the app's managed view.
 *
 * The generator tests prove the injected script; this test proves the decision
 * around it: static pass → differential probe → Electron verification → staged
 * candidate write, with a manual pick and a navigation winning over the stale
 * automatic result.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  configs: {} as Record<string, Record<string, unknown>>,
  saves: [] as Array<{ hostname: string; patch: Record<string, unknown> }>,
  execute: (_script: string): unknown => null,
  sequenceTokens: false,
  tokenCalls: 0,
  beforeInputVerify: null as null | (() => void),
  viewUrls: {} as Record<string, string>
}))

vi.mock('../../../features/ai-view/aiViewState.js', () => ({
  listManagedAiViewIds: () => ['view-1']
}))

vi.mock('../../../features/ai-view/aiWebContentsViewManager.js', () => ({
  executeAiViewScript: vi.fn((_viewId: string, script: string) => state.execute(script)),
  getAiViewDocumentToken: vi.fn(() => {
    state.tokenCalls += 1
    if (state.sequenceTokens) return state.tokenCalls === 1 ? 'doc-1' : 'doc-2'
    return 'doc-1'
  }),
  getAiViewUrl: vi.fn((viewId: string) =>
    viewId === 'view-1' ? 'https://chatgpt.com/' : state.viewUrls[viewId]
  )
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

const INPUT_BUNDLE = {
  selector: '#composer',
  candidates: ['#composer'],
  fingerprint: { tag: 'div', role: 'textbox', contentEditable: true, ariaLabel: 'Message' }
}
const BUTTON_BUNDLE = {
  selector: '#send',
  candidates: ['#send'],
  fingerprint: {
    tag: 'button',
    type: 'submit',
    ariaLabel: 'Send message',
    dataTestId: 'send'
  }
}

function staticResult() {
  return {
    stage: 'semantic',
    href: 'https://chatgpt.com/',
    cancelled: false,
    input: INPUT_BUNDLE,
    button: null,
    inputEvidence: {
      selector: '#composer',
      score: 85,
      scoreGap: 40,
      candidateCount: 1,
      signals: ['role_textbox'],
      rejected: null
    },
    buttonEvidence: {
      selector: null,
      score: 0,
      scoreGap: 0,
      candidateCount: 1,
      signals: [],
      rejected: 'not_found'
    },
    pairEvidence: null,
    differential: null,
    behavioral: null
  }
}

function differentialResult() {
  return {
    ...staticResult(),
    stage: 'differential',
    button: BUTTON_BUNDLE,
    buttonEvidence: {
      selector: '#send',
      score: 90,
      scoreGap: 50,
      candidateCount: 1,
      signals: ['send_signal', 'type_submit'],
      rejected: null
    },
    pairEvidence: {
      score: 80,
      rejected: false,
      signals: ['same_composer'],
      commonAncestorDepth: 2,
      visualDistance: 10,
      sameComposerContainer: true,
      sameForm: false
    },
    differential: {
      phase: 'probe_ran',
      skipReason: null,
      mutationCount: 3,
      appearedControls: 1,
      disappearedControls: 0,
      enabledControls: 0,
      disabledControls: 0,
      cleanedUp: true,
      navigated: false,
      selectedControlAppeared: true
    }
  }
}

function inputVerify() {
  return {
    success: true,
    action: 'verify_locator',
    field: 'input',
    href: 'https://chatgpt.com/',
    matchedSelector: '#composer',
    strategy: 'direct',
    attempts: [
      {
        selector: '#composer',
        matchedSelector: '#composer',
        strategy: 'direct',
        elementKey: 1,
        descriptor: { tag: 'div', role: 'textbox', contentEditable: true, ariaLabel: 'Message' }
      }
    ],
    diagnostics: { input: { ambiguous: false } }
  }
}

function buttonVerify() {
  return {
    success: true,
    action: 'verify_locator',
    field: 'button',
    href: 'https://chatgpt.com/',
    matchedSelector: '#send',
    strategy: 'direct',
    attempts: [
      {
        selector: '#send',
        matchedSelector: '#send',
        strategy: 'direct',
        elementKey: 2,
        pairWithComposer: true,
        descriptor: {
          tag: 'button',
          type: 'submit',
          ariaLabel: 'Send message',
          dataTestId: 'send',
          dataComposerSubmit: false,
          hasDictationAttr: false,
          classTokens: []
        }
      }
    ],
    diagnostics: { button: { ambiguous: false } }
  }
}

function buttonProbeVerify() {
  return {
    success: true,
    action: 'probe_composer',
    field: 'button',
    href: 'https://chatgpt.com/',
    probe: 'ran',
    cleanup: 'cleared',
    composerState: 'empty_probed',
    attempts: [
      {
        selector: '#send',
        matchedSelector: '#send',
        strategy: 'direct',
        elementKey: 2,
        pairWithComposer: true,
        descriptor: {
          tag: 'button',
          type: 'submit',
          ariaLabel: 'Send message',
          dataTestId: 'send',
          dataComposerSubmit: false,
          hasDictationAttr: false,
          classTokens: []
        }
      }
    ],
    diagnostics: { button: { ambiguous: false } }
  }
}

function installExecutor() {
  state.execute = (script: string): unknown => {
    if (script.includes("action: 'probe_composer'")) return buttonProbeVerify()
    if (script.includes("action: 'verify_locator'")) {
      if (script.includes("field: 'button'")) return buttonVerify()
      state.beforeInputVerify?.()
      return inputVerify()
    }
    if (script.includes('probeWindowMs')) return differentialResult()
    return staticResult()
  }
}

beforeEach(() => {
  __resetSelectorDiscoveryStateForTests()
  state.configs = {}
  state.saves = []
  state.sequenceTokens = false
  state.tokenCalls = 0
  state.beforeInputVerify = null
  state.viewUrls = {}
  installExecutor()
})

describe('discoverSelectorsForHost', () => {
  it('stages the discovered pair as candidates instead of making it primary', async () => {
    const outcome = await discoverSelectorsForHost('chatgpt.com')

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['input', 'button'])
    expect(state.saves).toHaveLength(1)
    const patch = state.saves[0].patch as {
      input?: unknown
      button?: unknown
      repair?: {
        input?: { selector: string; consecutiveSuccessCount: number; strategy: string }
        button?: { selector: string; consecutiveSuccessCount: number; strategy: string }
      }
    }
    // Automatic discovery never becomes the persisted primary directly.
    expect(patch.input).toBeUndefined()
    expect(patch.button).toBeUndefined()
    expect(patch.repair?.input).toMatchObject({
      selector: '#composer',
      strategy: 'candidate',
      consecutiveSuccessCount: 0
    })
    expect(patch.repair?.button).toMatchObject({
      selector: '#send',
      strategy: 'candidate',
      consecutiveSuccessCount: 0
    })
  })

  it('preserves a manual pick that landed while discovery was running', async () => {
    state.beforeInputVerify = () => {
      state.configs['chatgpt.com'] = {
        version: 2,
        input: '#manual-input',
        inputCandidates: ['#manual-input'],
        button: '#manual-send',
        buttonCandidates: ['#manual-send']
      }
    }

    const outcome = await discoverSelectorsForHost('chatgpt.com')

    expect(outcome.status).toBe('existing_ok')
    expect(state.saves).toHaveLength(0)
    expect(state.configs['chatgpt.com']).toMatchObject({
      input: '#manual-input',
      button: '#manual-send'
    })
  })

  it('refuses a result from a document that navigated during discovery', async () => {
    state.sequenceTokens = true

    const outcome = await discoverSelectorsForHost('chatgpt.com')

    expect(outcome.status).toBe('cancelled')
    expect(outcome.reason).toBe('view_navigated')
    expect(state.saves).toHaveLength(0)
  })

  it('does not rediscover when the pair is already covered', async () => {
    state.configs['chatgpt.com'] = {
      version: 2,
      input: '#input',
      inputCandidates: ['#input'],
      button: '#button',
      buttonCandidates: ['#button']
    }

    const outcome = await discoverSelectorsForHost('chatgpt.com', { force: true })

    expect(outcome.status).toBe('existing_ok')
    expect(state.execute).toBeDefined()
    expect(state.saves).toHaveLength(0)
  })

  it('preserves an existing staged candidate and its counters', async () => {
    state.configs['chatgpt.com'] = {
      version: 2,
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 90,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2
        }
      }
    }

    const outcome = await discoverSelectorsForHost('chatgpt.com', { force: true })

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['button'])
    const patch = state.saves[0].patch as {
      repair?: {
        input?: { selector?: string; consecutiveSuccessCount?: number }
        button?: { consecutiveSuccessCount?: number }
      }
    }
    expect(patch.repair?.input).toMatchObject({
      selector: '#composer',
      consecutiveSuccessCount: 2
    })
    expect(patch.repair?.button?.consecutiveSuccessCount).toBe(0)
  })

  it('preserves an existing staged button when only the input is discovered', async () => {
    state.configs['chatgpt.com'] = {
      version: 2,
      repair: {
        button: {
          selector: '#send',
          strategy: 'candidate',
          confidenceScore: 90,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2
        }
      }
    }

    const outcome = await discoverSelectorsForHost('chatgpt.com', { force: true })

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['input'])
    const patch = state.saves[0].patch as {
      repair?: {
        input?: { selector?: string; consecutiveSuccessCount?: number }
        button?: { selector?: string; consecutiveSuccessCount?: number }
      }
    }
    expect(patch.repair?.button).toMatchObject({
      selector: '#send',
      consecutiveSuccessCount: 2
    })
    expect(patch.repair?.input?.consecutiveSuccessCount).toBe(0)
  })

  it('uses the exact target view and rejects a different host view', async () => {
    state.viewUrls['view-gemini'] = 'https://gemini.google.com/app'
    const mismatch = await discoverSelectorsForHost('chatgpt.com', {
      viewId: 'view-gemini',
      force: true
    })
    expect(mismatch).toMatchObject({ status: 'view_mismatch' })
    expect(state.saves).toHaveLength(0)

    const missing = await discoverSelectorsForHost('chatgpt.com', {
      viewId: 'view-missing',
      force: true
    })
    expect(missing).toMatchObject({ status: 'site_not_open', reason: 'view_missing' })
    expect(state.saves).toHaveLength(0)
  })

  it('stages only the input for an enter-only platform without probing', async () => {
    const outcome = await discoverSelectorsForHost('chatgpt.com', {
      submitMode: 'enter_key',
      force: true
    })

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['input'])
    const patch = state.saves[0].patch as {
      submitMode?: string
      repair?: { input?: { selector?: string }; button?: unknown }
      button?: unknown
      input?: unknown
    }
    expect(patch.repair?.input?.selector).toBe('#composer')
    expect(patch.repair?.button).toBeUndefined()
    expect(patch.button).toBeUndefined()
    expect(patch.input).toBeUndefined()
    // The effective platform mode is recorded with the first config so the
    // finalized record does not fall back to mixed and start requiring a button.
    expect(patch.submitMode).toBe('enter_key')
  })

  it('discovers only the fields the renderer reports missing', async () => {
    const outcome = await discoverSelectorsForHost('chatgpt.com', {
      submitMode: 'mixed',
      missingFields: ['button'],
      force: true
    })

    expect(outcome.status).toBe('detected')
    expect(outcome.savedFields).toEqual(['button'])
    const patch = state.saves[0].patch as {
      input?: unknown
      button?: unknown
      repair?: { input?: unknown; button?: { selector?: string } }
    }
    // The working default input is not touched or staged.
    expect(patch.input).toBeUndefined()
    expect(patch.repair?.input).toBeUndefined()
    expect(patch.repair?.button?.selector).toBe('#send')
  })
})
