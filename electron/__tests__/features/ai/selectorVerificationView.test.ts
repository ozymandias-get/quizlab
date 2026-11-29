/**
 * The cold path of the Chrome magic selector: the site is not open in QuizLab,
 * so a hidden view is opened only for the check and released afterwards.
 *
 * These tests pin the rules that matter to a user: the view uses the app's own
 * registry/session, concurrent picks share one view, a signed-out redirect and a
 * page that never becomes ready are reported as different outcomes, and no
 * temporary view survives the operation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SelectorSiteTarget } from '../../../features/ai/selectorTargets.js'

const attachAiView = vi.hoisted(() =>
  vi.fn(
    async (
      _request: { viewId: string; source: unknown },
      _options: { verificationOwner: string }
    ) => ({ generation: 1 })
  )
)
const releaseVerificationAiView = vi.hoisted(() =>
  vi.fn(async (_viewId: string, _owner: string) => true)
)
const executeAiViewScript = vi.hoisted(() =>
  vi.fn(async (_viewId: string, _script: string): Promise<unknown> => null)
)
const getAiViewUrl = vi.hoisted(() => vi.fn((): string | null => 'https://chatgpt.com/'))
const getAiViewDocumentToken = vi.hoisted(() => vi.fn((): string | null => '1:1'))
const getManagedAiView = vi.hoisted(() => vi.fn())

const resolveAiViewTarget = vi.hoisted(() =>
  vi.fn(async (source: { kind: string; modelId?: string; appId?: string }) => {
    if (source.kind === 'ai-platform' && source.modelId === 'chatgpt') {
      return { partition: 'persist:ai_chatgpt', url: 'https://chatgpt.com', label: 'ChatGPT' }
    }
    if (source.kind === 'ai-platform' && source.modelId === 'grok') {
      return { partition: 'persist:ai_grok', url: 'https://grok.com', label: 'Grok' }
    }
    return null
  })
)

vi.mock('../../../features/ai-view/aiWebContentsViewManager.js', () => ({
  attachAiView,
  releaseVerificationAiView,
  executeAiViewScript,
  getAiViewUrl,
  getAiViewDocumentToken,
  getManagedAiView
}))

vi.mock('../../../features/ai-view/aiViewTargets.js', () => ({
  resolveAiViewTarget
}))

vi.mock('../../../features/ai/aiManager.js', () => ({
  AI_REGISTRY: {
    chatgpt: {
      id: 'chatgpt',
      name: 'ChatGPT',
      displayName: 'ChatGPT',
      url: 'https://chatgpt.com',
      partition: 'persist:ai_chatgpt'
    }
  },
  INACTIVE_PLATFORMS: {
    grok: {
      id: 'grok',
      name: 'Grok',
      url: 'https://grok.com',
      partition: 'persist:ai_grok'
    }
  }
}))

vi.mock('../../../features/ai/selectorTargets.js', () => ({
  findSelectorSiteMatch: (
    hostname: string,
    sites: readonly SelectorSiteTarget[],
    pathname?: string
  ) => {
    const path = pathname ?? '/'
    if (/^\/(?:auth|login|log-in|signin|sign-in|account)(?:\/|$)/i.test(path)) return null
    const site = sites.find((entry) =>
      entry.hosts.some((allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`))
    )
    return site ? { site, ambiguous: false } : null
  }
}))

// The readiness probe is a self-contained production script; the test only
// needs to distinguish it from the href-only sign-in hint.
const {
  openSelectorVerificationView,
  releaseAllSelectorVerificationViews,
  SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS,
  SELECTOR_VERIFICATION_READY_TIMEOUT_MS
} = await import('../../../features/ai/selectorVerificationView.js')

const CHATGPT: SelectorSiteTarget = {
  siteId: 'chatgpt',
  displayName: 'ChatGPT',
  hostname: 'chatgpt.com',
  hosts: ['chatgpt.com', 'openai.com'],
  fields: ['input', 'button'],
  canonicalHostname: 'openai.com'
}

const SITES = [CHATGPT]

function loadedEntry() {
  return {
    isLoading: false,
    hasLoadedOnce: true,
    loadError: null,
    webContents: {
      on: vi.fn(),
      removeListener: vi.fn(),
      once: vi.fn()
    }
  }
}

beforeEach(async () => {
  vi.useRealTimers()
  attachAiView.mockClear()
  releaseVerificationAiView.mockClear()
  executeAiViewScript.mockReset()
  executeAiViewScript.mockResolvedValue({ ready: true, reason: 'ready' })
  getAiViewUrl.mockReset()
  getAiViewUrl.mockReturnValue('https://chatgpt.com/')
  getAiViewDocumentToken.mockReset()
  getAiViewDocumentToken.mockReturnValue('1:1')
  getManagedAiView.mockReset()
  getManagedAiView.mockReturnValue(loadedEntry())
  resolveAiViewTarget.mockClear()
  await releaseAllSelectorVerificationViews()
})

afterEach(async () => {
  vi.useRealTimers()
  await releaseAllSelectorVerificationViews()
})

describe('selector verification view', () => {
  it('opens a hidden view for the registry target and releases it exactly once', async () => {
    const result = await openSelectorVerificationView(CHATGPT, SITES)

    expect(result.status).toBe('opened')
    if (result.status !== 'opened') return
    expect(result.view.viewId).toMatch(/^selector-verify-/)
    expect(result.view.url).toBe('https://chatgpt.com/')
    expect(result.view.documentToken).toBe('1:1')

    expect(attachAiView).toHaveBeenCalledTimes(1)
    const [request, options] = attachAiView.mock.calls[0]
    expect(request.source).toEqual({ kind: 'ai-platform', modelId: 'chatgpt' })
    expect(options.verificationOwner).toMatch(/^selector-verification-/)
    expect(request.viewId).toBe(result.view.viewId)

    await result.view.release()
    await result.view.release()
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
    expect(releaseVerificationAiView).toHaveBeenCalledWith(
      result.view.viewId,
      options.verificationOwner
    )
  })

  it('shares one view between concurrent picks for the same site', async () => {
    const [first, second] = await Promise.all([
      openSelectorVerificationView(CHATGPT, SITES),
      openSelectorVerificationView(CHATGPT, SITES)
    ])

    expect(first.status).toBe('opened')
    expect(second.status).toBe('opened')
    if (first.status !== 'opened' || second.status !== 'opened') return
    expect(first.view.viewId).toBe(second.view.viewId)
    expect(attachAiView).toHaveBeenCalledTimes(1)

    await first.view.release()
    // The second pick is still verifying against the same document.
    expect(releaseVerificationAiView).not.toHaveBeenCalled()

    await second.view.release()
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('reports a provider sign-in redirect as login_required and cleans up', async () => {
    getAiViewUrl.mockReturnValue('https://auth.openai.com/log-in')

    const result = await openSelectorVerificationView(CHATGPT, SITES)

    expect(result).toEqual({ status: 'login_required' })
    expect(executeAiViewScript).not.toHaveBeenCalled()
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
    expect(releaseVerificationAiView.mock.calls[0][0]).toMatch(/^selector-verify-/)
  })

  it('reports a signed-out page that keeps its URL as login_required', async () => {
    vi.useFakeTimers()
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) => {
      if (script.includes('document.readyState')) return { ready: false }
      return script.includes('accounts.google.com')
    })

    const pending = openSelectorVerificationView(CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(SELECTOR_VERIFICATION_READY_TIMEOUT_MS + 1000)
    const result = await pending

    expect(result).toEqual({ status: 'login_required' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('does not verify against a signed-out landing page that still shows a composer', async () => {
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) =>
      script.includes('document.readyState') ? { ready: true } : true
    )

    const result = await openSelectorVerificationView(CHATGPT, SITES)

    expect(result).toEqual({ status: 'login_required' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('reports a composer that never becomes ready as site_load_failed', async () => {
    vi.useFakeTimers()
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) =>
      script.includes('document.readyState') ? { ready: false } : false
    )

    const pending = openSelectorVerificationView(CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(SELECTOR_VERIFICATION_READY_TIMEOUT_MS + 1000)
    const result = await pending

    expect(result).toEqual({ status: 'site_load_failed', reason: 'composer_not_ready' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('reports a load that never settles as site_load_failed', async () => {
    vi.useFakeTimers()
    getManagedAiView.mockReturnValue({
      isLoading: true,
      hasLoadedOnce: false,
      loadError: null,
      webContents: { on: vi.fn(), removeListener: vi.fn(), once: vi.fn() }
    })

    const pending = openSelectorVerificationView(CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS + 1000)
    const result = await pending

    expect(result).toEqual({ status: 'site_load_failed', reason: 'load_timeout' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('never opens a view for a site outside the app registry', async () => {
    const unknown = { ...CHATGPT, siteId: 'unknown-site' }

    const result = await openSelectorVerificationView(unknown, [unknown])

    expect(result).toEqual({ status: 'site_load_failed', reason: 'unknown_target' })
    expect(attachAiView).not.toHaveBeenCalled()
  })

  it('refuses a registry target whose URL does not belong to the site', async () => {
    const mismatched = { ...CHATGPT, hostname: 'grok.com', hosts: ['grok.com'] }

    const result = await openSelectorVerificationView(mismatched, [mismatched])

    expect(result).toEqual({ status: 'site_load_failed', reason: 'target_mismatch' })
    expect(attachAiView).not.toHaveBeenCalled()
  })
})
