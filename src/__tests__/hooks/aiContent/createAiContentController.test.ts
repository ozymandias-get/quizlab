import type { AiViewAttachResponse, AiViewEvent } from '@shared-core/types/aiView'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { makeController, trackNavigationUrls } from './aiContent.test-helpers'

const aiViewClient = vi.hoisted(() => ({
  attach: vi.fn(),
  detach: vi.fn(),
  destroy: vi.fn(),
  reload: vi.fn(),
  loadUrl: vi.fn(),
  navigate: vi.fn(),
  getUrl: vi.fn(),
  executeScript: vi.fn(),
  insertText: vi.fn(),
  sendInputEvent: vi.fn(),
  paste: vi.fn(),
  focus: vi.fn(),
  syncHost: vi.fn(),
  onEvent: vi.fn()
}))

const electronApi = vi.hoisted(() => ({ aiView: aiViewClient }))

vi.mock('@shared/lib/electronApi', () => ({
  getElectronApi: () => electronApi
}))

vi.mock('@shared/lib/logger', () => ({
  Logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  reportSuppressedError: vi.fn()
}))

type Emitter = (event: AiViewEvent) => void

let emit: Emitter = () => {}

/**
 * The attach response main sends for a view it has just created: the entry load
 * is in flight and nothing has settled yet.
 */
const freshAttachResponse = (generation: number, currentUrl: string) => ({
  generation,
  currentUrl,
  isLoading: true,
  hasLoadedOnce: false,
  error: null
})

const freshResponse = (generation: number): AiViewAttachResponse => ({
  generation,
  currentUrl: 'https://chatgpt.com/',
  isLoading: true,
  hasLoadedOnce: false,
  error: null
})

/** An attach whose answer the test decides when to deliver. */
function deferredAttach() {
  const deferred: { resolve?: (value: AiViewAttachResponse) => void } = {}
  const promise = new Promise<AiViewAttachResponse>((resolve) => {
    deferred.resolve = resolve
  })
  aiViewClient.attach.mockReturnValueOnce(promise)
  return deferred
}

beforeEach(() => {
  vi.clearAllMocks()
  aiViewClient.onEvent.mockImplementation((handler: Emitter) => {
    emit = handler
    return () => {}
  })
  aiViewClient.attach.mockResolvedValue(freshAttachResponse(7, 'https://x.test/'))
  aiViewClient.executeScript.mockResolvedValue('ok')
  aiViewClient.insertText.mockResolvedValue(true)
  aiViewClient.reload.mockResolvedValue(true)
  aiViewClient.navigate.mockResolvedValue(true)
  aiViewClient.paste.mockResolvedValue(true)
  aiViewClient.focus.mockResolvedValue(true)
  aiViewClient.sendInputEvent.mockResolvedValue(true)
  aiViewClient.loadUrl.mockResolvedValue(true)
  aiViewClient.detach.mockResolvedValue(true)
  aiViewClient.destroy.mockResolvedValue(true)
})

describe('createAiContentController - attach', () => {
  it('addresses the managed view by view id and registry key', async () => {
    const controller = makeController('tab-42')
    await controller.attach('https://chatgpt.com/c/1')

    expect(aiViewClient.attach).toHaveBeenCalledWith({
      viewId: 'tab-42',
      source: { kind: 'ai-platform', modelId: 'chatgpt' },
      restoredUrl: 'https://chatgpt.com/c/1'
    })
  })

  it('stays destroyed when the attach is rejected', async () => {
    aiViewClient.attach.mockRejectedValueOnce(new Error('unknown_view_target'))
    const controller = makeController()
    await expect(controller.attach()).resolves.toBe(false)
    expect(controller.isDestroyed?.()).toBe(true)
  })

  it('mirrors the entry URL reported at attach time', async () => {
    const controller = makeController()
    await controller.attach()
    expect(controller.getURL?.()).toBe('https://x.test/')
  })
})

describe('createAiContentController - event bridge', () => {
  it('delivers events for its own view only', async () => {
    const controller = makeController('tab-1')
    await controller.attach()

    const seen = trackNavigationUrls(controller)

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/a',
      isMainFrame: true
    })
    emit({
      viewId: 'tab-2',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/b',
      isMainFrame: true
    })

    expect(seen).toEqual(['https://chatgpt.com/a'])
  })

  it('drops events from a previous generation of the same view', async () => {
    const controller = makeController()
    await controller.attach()

    const seen = trackNavigationUrls(controller)

    emit({
      viewId: 'tab-1',
      generation: 6,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/stale',
      isMainFrame: true
    })
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/fresh',
      isMainFrame: true
    })

    expect(seen).toEqual(['https://chatgpt.com/fresh'])
  })

  it('replays events that arrived while the attach was still in flight', async () => {
    const captured: { resolve?: (value: unknown) => void } = {}
    aiViewClient.attach.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          captured.resolve = resolve
        })
    )

    const controller = makeController()
    const seen = trackNavigationUrls(controller)

    const attached = controller.attach()
    // The guest can finish its first navigation before the invoke resolves.
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/early',
      isMainFrame: true
    })
    expect(seen).toEqual([])

    captured.resolve?.(freshAttachResponse(7, 'https://x.test/'))
    await attached

    expect(seen).toEqual(['https://chatgpt.com/early'])
  })

  it('tracks the loading flag from lifecycle events', async () => {
    const controller = makeController()
    await controller.attach()

    const base = { viewId: 'tab-1', generation: 7 }
    emit({ ...base, kind: 'did-stop-loading', currentUrl: 'https://x.test/' })
    expect(controller.isLoading?.()).toBe(false)

    emit({ ...base, kind: 'did-start-loading', currentUrl: 'https://x.test/' })
    expect(controller.isLoading?.()).toBe(true)
  })

  it('mirrors the current URL from navigation events', async () => {
    const controller = makeController()
    await controller.attach()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/9',
      isMainFrame: true
    })
    expect(controller.getURL?.()).toBe('https://chatgpt.com/c/9')
  })

  it('stops delivering events after dispose', async () => {
    const controller = makeController()
    await controller.attach()

    const seen = trackNavigationUrls(controller)
    controller.dispose()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/9',
      isMainFrame: true
    })
    expect(seen).toEqual([])
  })

  it('releases its own event subscriptions on dispose', async () => {
    const controller = makeController('a')
    await controller.attach()

    const seen = trackNavigationUrls(controller)
    controller.dispose()

    emit({
      viewId: 'a',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/x',
      isMainFrame: true
    })
    expect(seen).toEqual([])
  })
})

describe('createAiContentController - commands', () => {
  it('routes every command through the view id', async () => {
    const controller = makeController('tab-7')
    await controller.attach()

    await controller.executeJavaScript('document.readyState')
    expect(aiViewClient.executeScript).toHaveBeenCalledWith({
      viewId: 'tab-7',
      script: 'document.readyState'
    })

    await controller.reload?.()
    expect(aiViewClient.reload).toHaveBeenCalledWith({ viewId: 'tab-7' })

    await controller.goBack?.()
    expect(aiViewClient.navigate).toHaveBeenCalledWith({ viewId: 'tab-7', delta: -1 })

    await controller.goForward?.()
    expect(aiViewClient.navigate).toHaveBeenCalledWith({ viewId: 'tab-7', delta: 1 })

    await controller.insertText?.('hi')
    expect(aiViewClient.insertText).toHaveBeenCalledWith({ viewId: 'tab-7', text: 'hi' })

    await controller.sendInputEvent?.({ type: 'keyDown', keyCode: 'v' })
    expect(aiViewClient.sendInputEvent).toHaveBeenCalledWith({
      viewId: 'tab-7',
      inputEvent: { type: 'keyDown', keyCode: 'v' }
    })

    await controller.loadURL?.('https://chatgpt.com/c/3')
    expect(aiViewClient.loadUrl).toHaveBeenCalledWith({
      viewId: 'tab-7',
      url: 'https://chatgpt.com/c/3'
    })

    await controller.focus?.()
    expect(aiViewClient.focus).toHaveBeenCalledWith({ viewId: 'tab-7' })
  })

  it('pastes natively by view id, with no webContents id in the request', async () => {
    const controller = makeController('tab-7')
    await controller.attach()

    await expect(controller.paste?.()).resolves.toBe(true)
    expect(aiViewClient.paste).toHaveBeenCalledWith({ viewId: 'tab-7' })
    expect(aiViewClient.paste.mock.calls[0][0]).not.toHaveProperty('webContentsId')
  })

  it('degrades to a no-op while the view is not attached', async () => {
    const controller = makeController()

    await expect(controller.executeJavaScript('1')).resolves.toBeUndefined()
    await expect(controller.reload?.()).resolves.toBe(false)
    await expect(controller.paste?.()).resolves.toBe(false)
    expect(controller.getURL?.()).toBeUndefined()
    expect(aiViewClient.executeScript).not.toHaveBeenCalled()
  })
})

describe('createAiContentController - host and crash lifecycle', () => {
  it('releases the host claim without destroying the view', async () => {
    const controller = makeController('tab-1')
    await controller.attach()

    await controller.releaseHost('h1')
    expect(aiViewClient.detach).toHaveBeenCalledWith({ viewId: 'tab-1', hostToken: 'h1' })
    expect(aiViewClient.destroy).not.toHaveBeenCalled()
  })

  it('recreates the view on crash recovery, restoring the current url', async () => {
    const controller = makeController('tab-1')
    await controller.attach()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/keep',
      isMainFrame: true
    })

    aiViewClient.attach.mockResolvedValueOnce(freshAttachResponse(8, 'https://chatgpt.com/c/keep'))
    await controller.recreate()

    expect(aiViewClient.destroy).toHaveBeenCalledWith({ viewId: 'tab-1' })
    expect(aiViewClient.attach).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewId: 'tab-1', restoredUrl: 'https://chatgpt.com/c/keep' })
    )
    expect(controller.isDestroyed?.()).toBe(false)
  })

  it('accepts events from the new generation after a recreate', async () => {
    const controller = makeController('tab-1')
    await controller.attach()
    aiViewClient.attach.mockResolvedValueOnce(freshAttachResponse(8, 'https://x.test/'))
    await controller.recreate()

    const seen = trackNavigationUrls(controller)
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/old',
      isMainFrame: true
    })
    emit({
      viewId: 'tab-1',
      generation: 8,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/new',
      isMainFrame: true
    })
    expect(seen).toEqual(['https://chatgpt.com/new'])
  })
})

describe('createAiContentController - destroy lifecycle', () => {
  it('mirrors the destroy in its own readiness state', async () => {
    // Regression guard. `destroy()` used to only ask main to tear the view down
    // and left this handle reporting "ready", so the send and picker pipelines
    // treated a destroyed (or slept) view as a live one and injected into a
    // WebContents that no longer existed.
    const controller = makeController('tab-1')

    expect(controller.isDestroyed?.()).toBe(true)
    expect(controller.isReady?.()).toBe(false)

    await controller.attach()
    expect(controller.isDestroyed?.()).toBe(false)
    expect(controller.isReady?.()).toBe(true)

    await controller.destroy()
    expect(aiViewClient.destroy).toHaveBeenCalledWith({ viewId: 'tab-1' })
    expect(controller.isDestroyed?.()).toBe(true)
    expect(controller.isReady?.()).toBe(false)
  })

  it('drives readiness subscribers through attach then destroy', async () => {
    const controller = makeController('tab-1')
    const states: boolean[] = []
    controller.subscribeReady?.((ready) => states.push(ready))

    await controller.attach()
    await controller.destroy()

    expect(states).toEqual([false, true, false])
  })

  it('refuses every automation command once destroyed', async () => {
    // A sleeping or retired view must not be addressed: main answers with a
    // plain `false` / `null`, and the pipeline should see that without a
    // round trip to a view that is gone.
    const controller = makeController('tab-1')
    await controller.attach()
    await controller.destroy()

    aiViewClient.executeScript.mockClear()
    aiViewClient.insertText.mockClear()
    aiViewClient.paste.mockClear()

    expect(controller.isDestroyed?.()).toBe(true)
    await expect(controller.executeJavaScript('1')).resolves.toBeUndefined()
    await expect(controller.insertText?.('hi')).resolves.toBe(false)
    await expect(controller.paste?.()).resolves.toBe(false)
    expect(aiViewClient.executeScript).not.toHaveBeenCalled()
    expect(aiViewClient.insertText).not.toHaveBeenCalled()
    expect(aiViewClient.paste).not.toHaveBeenCalled()
  })

  it('ignores events from the generation that was just destroyed', async () => {
    const controller = makeController('tab-1')
    await controller.attach()

    const seen = trackNavigationUrls(controller)

    await controller.destroy()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/late',
      isMainFrame: true
    })

    expect(seen).toEqual([])
    // The URL mirror is frozen too: a late event must not make a destroyed view
    // look like it is sitting on a real conversation.
    expect(controller.getURL?.()).toBe('https://x.test/')
    expect(controller.isDestroyed?.()).toBe(true)
  })

  it('does not replay events buffered before a destroy into the next generation', async () => {
    const controller = makeController('tab-1')
    await controller.attach()
    await controller.destroy()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/ghost',
      isMainFrame: true
    })

    const seen = trackNavigationUrls(controller)
    aiViewClient.attach.mockResolvedValueOnce(freshAttachResponse(8, 'https://chatgpt.com/c/keep'))
    await controller.attach('https://chatgpt.com/c/keep')

    expect(seen).toEqual([])
  })

  it('re-attaches after a destroy and replays the restored url', async () => {
    // Sleep/wake: the view is destroyed while the tab sleeps and a fresh one is
    // created on wake, and the conversation has to come back. The URL comes from
    // the caller (the panel's per-tab cache), which is the production path.
    const controller = makeController('tab-1')
    await controller.attach()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/keep',
      isMainFrame: true
    })

    await controller.destroy()
    expect(controller.isReady?.()).toBe(false)

    aiViewClient.attach.mockResolvedValueOnce(freshAttachResponse(8, 'https://chatgpt.com/c/keep'))
    await expect(controller.attach('https://chatgpt.com/c/keep')).resolves.toBe(true)

    expect(aiViewClient.attach).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewId: 'tab-1', restoredUrl: 'https://chatgpt.com/c/keep' })
    )
    expect(controller.isReady?.()).toBe(true)
    expect(controller.isDestroyed?.()).toBe(false)
    // A freshly attached view is loading again, so nothing injects into it
    // before its document arrives.
    expect(controller.isLoading?.()).toBe(true)
  })

  it('keeps the last url across a destroy so a recreate can resume it', async () => {
    const controller = makeController('tab-1')
    await controller.attach()

    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/keep',
      isMainFrame: true
    })
    await controller.destroy()
    expect(controller.getURL?.()).toBe('https://chatgpt.com/c/keep')

    aiViewClient.attach.mockResolvedValueOnce(freshAttachResponse(8, 'https://chatgpt.com/c/keep'))
    await controller.recreate()

    expect(aiViewClient.attach).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewId: 'tab-1', restoredUrl: 'https://chatgpt.com/c/keep' })
    )
    expect(controller.isReady?.()).toBe(true)
  })

  it('reports not-ready even when main never answers the destroy', async () => {
    aiViewClient.destroy.mockReturnValueOnce(new Promise<boolean>(() => {}) as Promise<boolean>)

    const controller = makeController('tab-1')
    await controller.attach()
    void controller.destroy()

    expect(controller.isDestroyed?.()).toBe(true)
    expect(controller.isReady?.()).toBe(false)
  })
})
/**
 * Controller lifecycle races. Every operation here is a round trip, and the
 * tab can be closed, slept or evicted while one is still in the air. The
 * controller therefore stamps each lifecycle mutation and drops the
 * completions that belong to a superseded one. The mocks use controlled
 * promises on purpose: resolving an attach *after* a destroy is the only way
 * to reach the stale branch, and an `async` mock that resolves immediately
 * would hide it.
 */ describe('createAiContentController - state invariants', () => {
  it.each(['retirement', 'host disposal'])(
    'does not recreate after %s supersedes its pending destroy',
    async (action) => {
      const controller = makeController()
      await controller.attach()
      let finishDestroy: (value: boolean) => void = () => {}
      aiViewClient.destroy.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishDestroy = resolve
        })
      )
      const recovering = controller.recreate()
      if (action === 'retirement') await controller.destroy()
      else controller.dispose()
      finishDestroy(true)
      await expect(recovering).resolves.toBe(false)
      expect(aiViewClient.attach).toHaveBeenCalledTimes(1)
      expect(controller.isReady?.()).toBe(false)
      expect(controller.isDestroyed?.()).toBe(true)
    }
  )

  it('starts fresh: not ready, destroyed, no generation', () => {
    const controller = makeController()
    expect(controller.isReady?.()).toBe(false)
    expect(controller.isDestroyed?.()).toBe(true)
    expect(controller.getURL?.()).toBeUndefined()
  })

  it('reports nothing usable while the attach is pending', async () => {
    const pending = deferredAttach()
    const controller = makeController()

    const attached = controller.attach()
    expect(controller.isReady?.()).toBe(false)
    expect(controller.isDestroyed?.()).toBe(true)

    pending.resolve?.(freshResponse(7))
    await attached
    expect(controller.isReady?.()).toBe(true)
    expect(controller.isDestroyed?.()).toBe(false)
  })

  it('drops readiness, loading and the generation on destroy', async () => {
    const controller = makeController()
    await controller.attach()
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-stop-loading',
      currentUrl: 'https://chatgpt.com/'
    })

    await controller.destroy()

    expect(controller.isReady?.()).toBe(false)
    expect(controller.isDestroyed?.()).toBe(true)
    expect(controller.isLoading?.()).toBe(false)

    // The generation is gone, so events from the destroyed view are filtered out.
    const seen = trackNavigationUrls(controller)
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/ghost',
      isMainFrame: true
    })
    expect(seen).toEqual([])
  })

  it('bootstraps an existing settled view as ready, idle and already painted', async () => {
    // Exactly what a focus-mode handoff receives: the same generation, and no load
    // event will ever arrive for this generation again.
    aiViewClient.attach.mockResolvedValueOnce({
      generation: 12,
      currentUrl: 'https://chatgpt.com/c/abc',
      isLoading: false,
      hasLoadedOnce: true,
      error: null
    })

    const controller = makeController()
    const states: Array<{ isLoading: boolean; hasLoadedOnce: boolean }> = []
    controller.subscribeEvent?.('state', (event) => {
      states.push({ isLoading: event.isLoading, hasLoadedOnce: event.hasLoadedOnce })
    })

    await controller.attach()

    expect(controller.isReady?.()).toBe(true)
    expect(controller.isLoading?.()).toBe(false)
    expect(controller.getURL?.()).toBe('https://chatgpt.com/c/abc')
    expect(states).toEqual([{ isLoading: false, hasLoadedOnce: true }])
  })

  it('bootstraps an existing still-loading view as ready but still loading', async () => {
    aiViewClient.attach.mockResolvedValueOnce({
      generation: 12,
      currentUrl: 'https://chatgpt.com/',
      isLoading: true,
      hasLoadedOnce: false,
      error: null
    })

    const controller = makeController()
    const settled: boolean[] = []
    controller.subscribeEvent?.('state', (event) => settled.push(event.hasLoadedOnce))

    await controller.attach()

    expect(controller.isReady?.()).toBe(true)
    expect(controller.isLoading?.()).toBe(true)
    expect(settled).toEqual([false])
  })

  it('carries the last load failure of an existing view to its new host', async () => {
    aiViewClient.attach.mockResolvedValueOnce({
      generation: 12,
      currentUrl: 'https://chatgpt.com/',
      isLoading: false,
      hasLoadedOnce: true,
      error: { code: -105, description: 'ERR_NAME_NOT_RESOLVED' }
    })

    const controller = makeController()
    const errors: Array<{ code: number; description: string } | null> = []
    controller.subscribeEvent?.('state', (event) => errors.push(event.error))

    await controller.attach()

    expect(errors).toEqual([{ code: -105, description: 'ERR_NAME_NOT_RESOLVED' }])
    expect(controller.isLoading?.()).toBe(false)
  })
})

describe('createAiContentController - attach/destroy race', () => {
  it('ignores an attach that resolves after the destroy that superseded it', async () => {
    const pending = deferredAttach()
    const controller = makeController()

    // Attach is in the air, and the tab is closed underneath it.
    const attached = controller.attach()
    await controller.destroy()
    expect(controller.isReady?.()).toBe(false)

    // The stale answer now arrives, naming a WebContents main has already closed.
    pending.resolve?.(freshResponse(7))
    await expect(attached).resolves.toBe(false)

    expect(controller.isReady?.()).toBe(false)
    expect(controller.isDestroyed?.()).toBe(true)
    await expect(controller.executeJavaScript('1')).resolves.toBeUndefined()
    expect(aiViewClient.executeScript).not.toHaveBeenCalled()

    // The stale generation must not be resurrected: a late event for it
    // stays filtered out.
    const seen = trackNavigationUrls(controller)
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/ghost',
      isMainFrame: true
    })
    expect(seen).toEqual([])
  })

  it('treats an attach that fails after the destroy superseded it as inert', async () => {
    const rejected: { reject?: (error: unknown) => void } = {}
    aiViewClient.attach.mockReturnValueOnce(
      new Promise<AiViewAttachResponse>((_resolve, reject) => {
        rejected.reject = reject
      })
    )
    const readyStates: boolean[] = []
    const controller = makeController()
    controller.subscribeReady?.((ready) => readyStates.push(ready))

    const attached = controller.attach()
    await controller.destroy()
    rejected.reject?.(new Error('unknown_view_target'))
    await expect(attached).resolves.toBe(false)

    // Exactly the transition the destroy reported: the late failure adds no
    // second notification and does not claim the controller is merely "not
    // ready" about a view main already closed.
    expect(readyStates).toEqual([false])
    expect(controller.isReady?.()).toBe(false)
    expect(controller.isDestroyed?.()).toBe(true)
  })

  it('lets a fresh attach become ready again after the race', async () => {
    const pending = deferredAttach()
    const controller = makeController()

    const staleAttach = controller.attach()
    await controller.destroy()
    pending.resolve?.(freshResponse(7))
    await staleAttach
    expect(controller.isReady?.()).toBe(false)

    aiViewClient.attach.mockResolvedValueOnce(freshResponse(8))
    await expect(controller.attach()).resolves.toBe(true)

    expect(controller.isReady?.()).toBe(true)
    expect(controller.isDestroyed?.()).toBe(false)
    // The replacement generation is live again.
    const seen = trackNavigationUrls(controller)
    emit({
      viewId: 'tab-1',
      generation: 8,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/new',
      isMainFrame: true
    })
    expect(seen).toEqual(['https://chatgpt.com/c/new'])
  })

  it('keeps the newest of two overlapping attaches', async () => {
    const first = deferredAttach()
    aiViewClient.attach.mockResolvedValueOnce(freshResponse(8))
    const controller = makeController()

    const stale = controller.attach()
    // A crash recovery recreates the view before the first attach came back.
    const fresh = controller.recreate('https://chatgpt.com/c/keep')
    first.resolve?.(freshResponse(7))
    await expect(stale).resolves.toBe(false)
    await expect(fresh).resolves.toBe(true)

    // Generation 8 is the one main actually created; 7 never existed.
    const seen = trackNavigationUrls(controller)
    emit({
      viewId: 'tab-1',
      generation: 7,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/old',
      isMainFrame: true
    })
    emit({
      viewId: 'tab-1',
      generation: 8,
      kind: 'did-navigate',
      url: 'https://chatgpt.com/c/keep',
      isMainFrame: true
    })
    expect(seen).toEqual(['https://chatgpt.com/c/keep'])
    expect(controller.isReady?.()).toBe(true)
  })
})
