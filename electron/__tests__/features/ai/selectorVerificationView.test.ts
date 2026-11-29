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
const getAiViewUrl = vi.hoisted(() =>
  vi.fn((_viewId: string): string | null => 'https://chatgpt.com/')
)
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
    if (source.kind === 'ai-platform' && source.modelId === 'claude') {
      return { partition: 'persist:ai_claude', url: 'https://claude.ai', label: 'Claude' }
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
    },
    claude: {
      id: 'claude',
      name: 'Claude',
      displayName: 'Claude',
      url: 'https://claude.ai',
      partition: 'persist:ai_claude'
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
    if (/^\/unsupported(?:\/|$)/i.test(path)) return null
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
  SELECTOR_VERIFICATION_HINT_TIMEOUT_MS,
  SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS,
  SELECTOR_VERIFICATION_READY_TIMEOUT_MS,
  waitForLiveViewComposer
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

const GROK: SelectorSiteTarget = {
  siteId: 'grok',
  displayName: 'Grok',
  hostname: 'grok.com',
  hosts: ['grok.com'],
  fields: ['input', 'button'],
  canonicalHostname: 'grok.com'
}

const CLAUDE: SelectorSiteTarget = {
  siteId: 'claude',
  displayName: 'Claude',
  hostname: 'claude.ai',
  hosts: ['claude.ai'],
  fields: ['input', 'button'],
  canonicalHostname: 'claude.ai'
}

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
  attachAiView.mockReset()
  attachAiView.mockImplementation(async () => ({ generation: 1 }))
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

  it('uses a valid composer even when the page also has an independent login link', async () => {
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) =>
      script.includes('document.readyState') ? { ready: true } : true
    )

    const result = await openSelectorVerificationView(CHATGPT, SITES)

    expect(result.status).toBe('opened')
    if (result.status === 'opened') await result.view.release()
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('does not turn an unsupported same-host route into a login requirement', async () => {
    getAiViewUrl.mockReturnValue('https://chatgpt.com/unsupported')

    const result = await openSelectorVerificationView(CHATGPT, SITES)

    expect(result).toEqual({ status: 'site_load_failed', reason: 'navigation_away' })
    expect(executeAiViewScript).not.toHaveBeenCalled()
  })

  it('does not read a login link inside a conversation as a signed-out landing page', async () => {
    vi.useFakeTimers()
    getAiViewUrl.mockReturnValue('https://chatgpt.com/c/123')
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) =>
      script.includes('document.readyState') ? { ready: false } : true
    )

    const pending = openSelectorVerificationView(CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(SELECTOR_VERIFICATION_READY_TIMEOUT_MS + 1000)
    const result = await pending

    expect(result).toEqual({ status: 'site_load_failed', reason: 'composer_not_ready' })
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

  it('stops at the readiness deadline when the probe never resolves', async () => {
    vi.useFakeTimers()
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) => {
      if (script.includes('document.readyState')) return new Promise(() => undefined)
      return false
    })

    const pending = openSelectorVerificationView(CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(
      SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS + SELECTOR_VERIFICATION_READY_TIMEOUT_MS + 2000
    )
    const result = await pending

    expect(result).toEqual({ status: 'site_load_failed', reason: 'composer_not_ready' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('bounds the final sign-in hint when that script never resolves', async () => {
    vi.useFakeTimers()
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) => {
      if (script.includes('document.readyState')) return { ready: false }
      return new Promise(() => undefined)
    })

    const pending = openSelectorVerificationView(CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(
      SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS +
        SELECTOR_VERIFICATION_READY_TIMEOUT_MS +
        SELECTOR_VERIFICATION_HINT_TIMEOUT_MS +
        2000
    )
    const result = await pending

    expect(result).toEqual({ status: 'site_load_failed', reason: 'composer_not_ready' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('aborts while readiness is waiting and releases the view', async () => {
    const controller = new AbortController()
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) => {
      if (script.includes('document.readyState')) return new Promise(() => undefined)
      return false
    })

    const pending = openSelectorVerificationView(CHATGPT, SITES, controller.signal)
    await vi.waitFor(() => expect(attachAiView).toHaveBeenCalled())
    await vi.waitFor(() => expect(executeAiViewScript).toHaveBeenCalled())
    controller.abort()

    await expect(pending).resolves.toEqual({ status: 'cancelled' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('aborts while the attach is in flight without leaking the view', async () => {
    const controller = new AbortController()
    const attached: { resolve: ((value: { generation: number }) => void) | null } = {
      resolve: null
    }
    attachAiView.mockImplementation(
      async () =>
        new Promise((resolve) => {
          attached.resolve = resolve
        })
    )

    const pending = openSelectorVerificationView(CHATGPT, SITES, controller.signal)
    await vi.waitFor(() => expect(attached.resolve).not.toBeNull())
    controller.abort()
    attached.resolve?.({ generation: 1 })

    await expect(pending).resolves.toEqual({ status: 'cancelled' })
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('does not cancel a shared view when only one waiting request aborts', async () => {
    const controller = new AbortController()
    const readiness: { resolve: ((value: unknown) => void) | null } = { resolve: null }
    executeAiViewScript.mockImplementation(async (_viewId: string, script: string) => {
      if (!script.includes('document.readyState')) return false
      return new Promise((resolve) => {
        readiness.resolve = resolve
      })
    })

    const first = openSelectorVerificationView(CHATGPT, SITES, controller.signal)
    const second = openSelectorVerificationView(CHATGPT, SITES)
    await vi.waitFor(() => expect(readiness.resolve).not.toBeNull())

    controller.abort()
    await expect(first).resolves.toEqual({ status: 'cancelled' })
    expect(releaseVerificationAiView).not.toHaveBeenCalled()

    readiness.resolve?.({ ready: true })
    const result = await second
    expect(result.status).toBe('opened')
    if (result.status !== 'opened') return
    await result.view.release()
    expect(releaseVerificationAiView).toHaveBeenCalledTimes(1)
  })

  it('bounds temporary verification views across different sites', async () => {
    const urls = new Map<string, string>()
    attachAiView.mockImplementation(async (request: { viewId: string; source: unknown }) => {
      const modelId = (request.source as { modelId?: string }).modelId
      const host =
        modelId === 'grok' ? 'grok.com' : modelId === 'claude' ? 'claude.ai' : 'chatgpt.com'
      urls.set(request.viewId, `https://${host}/`)
      return { generation: 1 }
    })
    getAiViewUrl.mockImplementation((viewId: string) => urls.get(viewId) ?? null)

    const first = await openSelectorVerificationView(CHATGPT, SITES)
    const second = await openSelectorVerificationView(GROK, [GROK])
    const third = await openSelectorVerificationView(CLAUDE, [CLAUDE])

    expect(first.status).toBe('opened')
    expect(second.status).toBe('opened')
    expect(third).toEqual({ status: 'site_load_failed', reason: 'verification_busy' })
    expect(attachAiView).toHaveBeenCalledTimes(2)

    if (first.status === 'opened') await first.view.release()
    if (second.status === 'opened') await second.view.release()
  })

  it('waits for an existing view composer without opening or destroying it', async () => {
    executeAiViewScript.mockResolvedValue({ ready: true, reason: 'ready' })

    const result = await waitForLiveViewComposer('tab-live', CHATGPT, SITES)

    expect(result).toBe('ready')
    expect(attachAiView).not.toHaveBeenCalled()
    expect(releaseVerificationAiView).not.toHaveBeenCalled()
  })

  it('bounds an existing view that never becomes ready without destroying it', async () => {
    vi.useFakeTimers()
    executeAiViewScript.mockResolvedValue({ ready: false, reason: 'composer_not_ready' })

    const pending = waitForLiveViewComposer('tab-live', CHATGPT, SITES)
    await vi.advanceTimersByTimeAsync(SELECTOR_VERIFICATION_READY_TIMEOUT_MS + 1000)
    await expect(pending).resolves.toBe('not_ready')

    expect(releaseVerificationAiView).not.toHaveBeenCalled()
  })
})
