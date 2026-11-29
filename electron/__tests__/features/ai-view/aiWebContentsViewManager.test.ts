import { describe, expect, it, vi } from 'vitest'

const WebContentsViewMock = vi.fn()
const addChildView = vi.fn()
const removeChildView = vi.fn()
const setIgnoreMouseEvents = vi.fn()
const warn = vi.hoisted(() => vi.fn())
const fromPartition = vi.hoisted(() => vi.fn())

vi.mock('../../../core/logger.js', () => ({
  Logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

let createdViews: Array<Record<string, unknown>> = []

class FakeWebContentsView {
  static boundsHistory: Array<{ viewId: string; bounds: unknown }> = []
  static radiusHistory: Array<{ viewId: string; radius: number }> = []
  static visibleHistory: Array<{ viewId: string; visible: boolean }> = []
  /** Number of upcoming `setBorderRadius` calls that fail the way Electron rejects. */
  static radiusFailuresRemaining = 0

  viewId: string
  bounds: unknown
  visible = false

  constructor(options: { webPreferences: { partition: string }; [key: string]: unknown }) {
    WebContentsViewMock(options)
    this.viewId = String((options as Record<string, unknown>).__viewId ?? 'unnamed')
    createdViews.push(options as unknown as Record<string, unknown>)
    this.webContents = createFakeWebContents(this.viewId)
  }

  webContents: ReturnType<typeof createFakeWebContents>

  setBounds(bounds: unknown) {
    this.bounds = bounds
    FakeWebContentsView.boundsHistory.push({ viewId: this.viewId, bounds })
  }

  setBorderRadius(radius: number) {
    FakeWebContentsView.radiusHistory.push({ viewId: this.viewId, radius })
    if (FakeWebContentsView.radiusFailuresRemaining > 0) {
      FakeWebContentsView.radiusFailuresRemaining -= 1
      // Electron's converter throws on a fractional radius; a fake that never
      // fails cannot cover the retry path.
      throw new Error('Error processing argument at index 0, conversion failure')
    }
  }

  setVisible(visible: boolean) {
    this.visible = visible
    FakeWebContentsView.visibleHistory.push({ viewId: this.viewId, visible })
  }
}

interface FakeWebContents {
  id: number
  destroyed: boolean
  listeners: Map<string, Set<(...args: unknown[]) => void>>
  session: object
  loadURL: ReturnType<typeof vi.fn>
  reload: ReturnType<typeof vi.fn>
  reloadIgnoringCache: ReturnType<typeof vi.fn>
  executeJavaScript: ReturnType<typeof vi.fn>
  insertText: ReturnType<typeof vi.fn>
  sendInputEvent: ReturnType<typeof vi.fn>
  paste: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
  getURL: () => string
  setUserAgent: ReturnType<typeof vi.fn>
  setIgnoreMouseEvents: ReturnType<typeof vi.fn>
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  setAudioMuted: ReturnType<typeof vi.fn>
  navigationHistory: { goBack: ReturnType<typeof vi.fn>; goForward: ReturnType<typeof vi.fn> }
  on: (event: string, handler: (...args: unknown[]) => void) => void
  once: (event: string, handler: (...args: unknown[]) => void) => void
  removeListener: (event: string, handler: (...args: unknown[]) => void) => void
  insertCSS: ReturnType<typeof vi.fn>
  emit: (event: string, ...args: unknown[]) => void
}

let nextWebContentsId = 1

function createFakeWebContents(viewId: string): FakeWebContents {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  let currentUrl = ''
  return {
    id: nextWebContentsId++,
    destroyed: false,
    listeners,
    session: { partition: 'test' },
    loadURL: vi.fn(async (url: string) => {
      currentUrl = url
    }),
    reload: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    executeJavaScript: vi.fn(async () => ({ success: true })),
    insertText: vi.fn(),
    sendInputEvent: vi.fn(),
    paste: vi.fn(),
    focus: vi.fn(),
    close: vi.fn(() => {
      listeners.clear()
    }),
    isDestroyed: () => false,
    getURL: () => currentUrl,
    setUserAgent: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    setAudioMuted: vi.fn(),
    navigationHistory: { goBack: vi.fn(), goForward: vi.fn() },
    insertCSS: vi.fn(async () => undefined),
    on: (event: string, handler: (...args: unknown[]) => void) => {
      const set = listeners.get(event) ?? new Set<(...args: unknown[]) => void>()
      set.add(handler)
      listeners.set(event, set)
    },
    once: (event: string, handler: (...args: unknown[]) => void) => {
      const set = listeners.get(event) ?? new Set<(...args: unknown[]) => void>()
      set.add(handler)
      listeners.set(event, set)
    },
    removeListener: (event: string, handler: (...args: unknown[]) => void) => {
      listeners.get(event)?.delete(handler)
    },
    emit: (event: string, ...args: unknown[]) => {
      // Electron commits the navigation before `did-navigate` fires, so `getURL()`
      // already reports the new URL here. Modelling that is what makes the
      // manager's URL snapshot assertion meaningful.
      if (event === 'did-navigate' || event === 'did-navigate-in-page') {
        currentUrl = String(args[1] ?? currentUrl)
      }
      for (const handler of listeners.get(event) ?? []) handler(...args)
    },
    viewId
  } as unknown as FakeWebContents
}

vi.mock('electron', () => ({
  WebContentsView: FakeWebContentsView,
  shell: { openExternal: vi.fn(async () => undefined) },
  session: { fromPartition },
  // The per-view clipboard menu builds a native menu on right-click; these
  // stand in for the main-process APIs it touches.
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  clipboard: { writeText: vi.fn() },
  BrowserWindow: { fromWebContents: () => null },
  app: { getLocale: () => 'en' }
}))

vi.mock('../../../app/windowManager.js', () => ({
  getMainWindow: () => ({
    isDestroyed: () => false,
    setIgnoreMouseEvents,
    contentView: {
      addChildView: (...args: unknown[]) => addChildView(...args),
      removeChildView: (...args: unknown[]) => removeChildView(...args)
    },
    webContents: { isDestroyed: () => false, send: vi.fn() }
  })
}))

vi.mock('../../../app/window/permissionPolicy.js', () => ({
  isAllowedManagedViewPartition: (partition: unknown) =>
    typeof partition === 'string' && partition.startsWith('persist:'),
  // Mirrors the real derivation: the registry origin per partition, exact host or
  // a subdomain of it, and a registered origin for user-added platforms.
  isHostTrustedForPartition: (partition: string, hostname: string) => {
    const roots: Record<string, string[]> = {
      'persist:ai_chatgpt': ['chatgpt.com'],
      'persist:gemini_web_profile': ['gemini.google.com'],
      'persist:ai_custom_custom_1': ['local.test']
    }
    return (
      roots[partition]?.some((root) => hostname === root || hostname.endsWith(`.${root}`)) === true
    )
  }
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
  },
  CHROME_USER_AGENT: 'Mozilla/5.0 Chrome/999'
}))

vi.mock('../../../features/ai/customPlatformStore.js', () => ({
  readCustomPlatforms: async () => ({
    custom_1: {
      id: 'custom_1',
      name: 'Local',
      displayName: 'Local',
      url: 'https://local.test',
      partition: 'persist:ai_custom_custom_1'
    },
    hostile: {
      id: 'hostile',
      name: 'Hostile',
      url: 'http://insecure.test',
      partition: 'persist:ai_custom_hostile'
    },
    noPartition: {
      id: 'noPartition',
      name: 'NoPartition',
      url: 'https://nopartition.test'
    },
    setupFail: {
      id: 'setupFail',
      name: 'SetupFail',
      displayName: 'SetupFail',
      url: 'https://setup-fail.test',
      partition: 'persist:ai_custom_setup_fail'
    }
  })
}))

const manager = await import('../../../features/ai-view/aiWebContentsViewManager.js')

const CHATGPT = { kind: 'ai-platform' as const, modelId: 'chatgpt' }
const GROK = { kind: 'ai-platform' as const, modelId: 'grok' }
const CUSTOM = { kind: 'ai-platform' as const, modelId: 'custom_1' }

async function reset() {
  await manager.destroyAllAiViews()
  manager.setAiViewEventSink(null)
  WebContentsViewMock.mockClear()
  addChildView.mockClear()
  removeChildView.mockClear()
  setIgnoreMouseEvents.mockClear()
  createdViews = []
  FakeWebContentsView.boundsHistory = []
  FakeWebContentsView.radiusHistory = []
  FakeWebContentsView.visibleHistory = []
  FakeWebContentsView.radiusFailuresRemaining = 0
  warn.mockClear()
  fromPartition.mockReset()
  fromPartition.mockReturnValue({
    webRequest: { onBeforeSendHeaders: vi.fn() },
    setDisplayMediaRequestHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn()
  })
  nextWebContentsId = 1
}

describe('AiWebContentsViewManager - creation', () => {
  it('creates exactly one view per tab id and hands it to the window content view', async () => {
    await reset()
    const first = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(first.generation).toBeGreaterThan(0)
    expect(addChildView).toHaveBeenCalledTimes(1)
    expect(addChildView).toHaveBeenCalledWith(expect.any(FakeWebContentsView))

    WebContentsViewMock.mockClear()
    const second = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(second.generation).toBe(first.generation)
    expect(WebContentsViewMock).not.toHaveBeenCalled()
  })

  it('mutes a hidden view from the moment it is attached', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-muted', source: CHATGPT })

    const view = addChildView.mock.calls[0][0] as FakeWebContentsView
    expect(view.webContents.setAudioMuted).toHaveBeenCalledWith(true)
  })

  it('refuses to attach a view when session security setup fails', async () => {
    await reset()
    fromPartition.mockImplementationOnce(() => {
      throw new Error('webRequest conflict')
    })

    await expect(
      manager.attachAiView({
        viewId: 'tab-setup-fail',
        source: { kind: 'ai-platform', modelId: 'setupFail' }
      })
    ).rejects.toThrow(/session_setup_failed/)
    expect(WebContentsViewMock).not.toHaveBeenCalled()
  })

  it('locks down the WebContentsView preferences', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    const prefs = createdViews[0].webPreferences as Record<string, unknown>
    expect(prefs).toMatchObject({
      partition: 'persist:ai_chatgpt',
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      navigateOnDragDrop: false
    })
    expect(prefs.preload).toBeUndefined()
  })

  it('resolves the partition from main-process state, never from the renderer', async () => {
    await reset()
    await manager.attachAiView({
      viewId: 'tab-1',
      // @ts-expect-error - the renderer must not be able to name a partition
      source: { kind: 'ai-platform', modelId: 'chatgpt', partition: 'persist:evil' }
    })
    expect((createdViews[0].webPreferences as { partition: string }).partition).toBe(
      'persist:ai_chatgpt'
    )
  })

  it('resolves custom platform partitions from the store', async () => {
    await reset()
    await manager.attachAiView({
      viewId: 'tab-custom',
      source: { kind: 'ai-platform', modelId: 'custom_1' }
    })
    expect((createdViews[0].webPreferences as { partition: string }).partition).toBe(
      'persist:ai_custom_custom_1'
    )
  })

  it('refuses a custom platform with a non-https origin', async () => {
    await reset()
    await expect(
      manager.attachAiView({
        viewId: 'tab-hostile',
        source: { kind: 'ai-platform', modelId: 'hostile' }
      })
    ).rejects.toThrow(/unknown_view_target/)
    expect(WebContentsViewMock).not.toHaveBeenCalled()
  })

  it('refuses a platform without a partition', async () => {
    await reset()
    await expect(
      manager.attachAiView({
        viewId: 'tab-np',
        source: { kind: 'ai-platform', modelId: 'noPartition' }
      })
    ).rejects.toThrow(/unknown_view_target/)
  })

  it('refuses an unknown model or app id', async () => {
    await reset()
    await expect(
      manager.attachAiView({ viewId: 'tab-x', source: { kind: 'ai-platform', modelId: 'nope' } })
    ).rejects.toThrow(/unknown_view_target/)
    await expect(
      manager.attachAiView({ viewId: 'tab-y', source: { kind: 'google-web-app', appId: 'nope' } })
    ).rejects.toThrow(/unknown_view_target/)
  })

  it('maps a Google web app onto the shared Gemini session partition', async () => {
    await reset()
    await manager.attachAiView({
      viewId: 'gdrive:1',
      source: { kind: 'google-web-app', appId: 'gdrive' }
    })
    expect((createdViews[0].webPreferences as { partition: string }).partition).toBe(
      'persist:gemini_web_profile'
    )
  })

  it('recreates the view when the tab points at a different model', async () => {
    await reset()
    const first = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    WebContentsViewMock.mockClear()
    const second = await manager.attachAiView({ viewId: 'tab-1', source: GROK })

    expect(second.generation).toBeGreaterThan(0)
    expect(second.generation).not.toBe(first.generation)
    expect(removeChildView).toHaveBeenCalledTimes(1)
    expect(WebContentsViewMock).toHaveBeenCalledTimes(1)
  })
})

describe('AiWebContentsViewManager - url restoration', () => {
  it('replays a restored url on the same trusted origin', async () => {
    await reset()
    const response = await manager.attachAiView({
      viewId: 'tab-1',
      source: CHATGPT,
      restoredUrl: 'https://chatgpt.com/c/existing-chat'
    })
    expect(response.currentUrl).toBe('https://chatgpt.com/c/existing-chat')
  })

  it('falls back to the registry entry when the restored url leaves the origin', async () => {
    await reset()
    const response = await manager.attachAiView({
      viewId: 'tab-1',
      source: CHATGPT,
      restoredUrl: 'https://evil.test/steal'
    })
    expect(response.currentUrl).toBe('https://grok.com/'.replace('grok.com', 'chatgpt.com'))
  })

  it('falls back to the registry entry for a non-https restored url', async () => {
    await reset()
    const response = await manager.attachAiView({
      viewId: 'tab-1',
      source: CHATGPT,
      restoredUrl: 'http://chatgpt.com'
    })
    expect(response.currentUrl.startsWith('https://')).toBe(true)
  })

  it('hands the next host the conversation url, not the entry url', async () => {
    // A focus-mode handoff attaches to a view the user has navigated inside.
    // `currentUrl` used to be the entry URL forever, so the new controller was
    // told the guest was sitting on the provider's home page.
    await reset()
    const first = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('did-navigate', {}, 'https://chatgpt.com/c/123', 200, 'OK')

    manager.detachAiViewHost('tab-1', 'h1')
    const second = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    expect(second.generation).toBe(first.generation)
    expect(second.currentUrl).toBe('https://chatgpt.com/c/123')
    expect(second.generation).toBe(first.generation)
    // A pure reposition: no reload, no second entry load.
    expect(entry.webContents.reload).not.toHaveBeenCalled()
    expect(entry.webContents.loadURL).toHaveBeenCalledTimes(1)
  })

  it('follows an in-page navigation too, since providers are single-page apps', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('did-navigate-in-page', {}, 'https://chatgpt.com/c/456', true, 1, 1)

    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(response.currentUrl).toBe('https://chatgpt.com/c/456')
  })
})

describe('AiWebContentsViewManager - navigation policy', () => {
  it('loads a renderer-requested url on a trusted origin of the same partition', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    // The attach itself performs the entry load; only later calls matter here.
    vi.mocked(entry.webContents.loadURL).mockClear()

    expect(manager.loadAiViewUrl('tab-1', 'https://chatgpt.com/c/3')).toBe(true)
    expect(entry.webContents.loadURL).toHaveBeenCalledWith('https://chatgpt.com/c/3')
  })

  it('accepts a subdomain of the registered host, so sign-in flows keep working', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    // The attach itself performs the entry load; only later calls matter here.
    vi.mocked(entry.webContents.loadURL).mockClear()

    expect(manager.loadAiViewUrl('tab-1', 'https://auth.chatgpt.com/login')).toBe(true)
    expect(entry.webContents.loadURL).toHaveBeenCalledWith('https://auth.chatgpt.com/login')
  })

  it('refuses to walk a managed view onto a foreign https origin', async () => {
    // Regression guard. `loadURL` used to be handed any https URL, so a
    // compromised renderer could point a provider partition — session cookies
    // and all — at an origin it controls.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    // The attach itself performs the entry load; only later calls matter here.
    vi.mocked(entry.webContents.loadURL).mockClear()

    expect(manager.loadAiViewUrl('tab-1', 'https://evil.test/steal')).toBe(false)
    expect(manager.loadAiViewUrl('tab-1', 'https://chatgpt.com.evil.test/steal')).toBe(false)
    expect(entry.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('refuses every dangerous scheme', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    vi.mocked(entry.webContents.loadURL).mockClear()

    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'chrome://settings',
      'devtools://devtools/bundled/inspector.html',
      'about:blank',
      'not a url'
    ]) {
      expect(manager.loadAiViewUrl('tab-1', url)).toBe(false)
    }
    expect(entry.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('refuses a host that only another partition trusts', async () => {
    // The trust check is per partition, not global: Grok's origin is not a ChatGPT
    // origin even though both are registry providers.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    // The attach itself performs the entry load; only later calls matter here.
    vi.mocked(entry.webContents.loadURL).mockClear()

    expect(manager.loadAiViewUrl('tab-1', 'https://grok.com/c/1')).toBe(false)
    expect(entry.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('loads the url of a registered custom platform origin', async () => {
    // Custom platforms are user-added arbitrary https origins; registering the
    // origin is what keeps them working, so the policy must not break them.
    await reset()
    await manager.attachAiView({ viewId: 'tab-custom', source: CUSTOM })
    const entry = manager.getManagedAiView('tab-custom')!

    expect(manager.loadAiViewUrl('tab-custom', 'https://local.test/chat')).toBe(true)
    expect(entry.webContents.loadURL).toHaveBeenCalledWith('https://local.test/chat')
  })

  it('refuses an empty or non-string url', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    // The attach itself performs the entry load; only later calls matter here.
    vi.mocked(entry.webContents.loadURL).mockClear()

    expect(manager.loadAiViewUrl('tab-1', '')).toBe(false)
    expect(manager.loadAiViewUrl('tab-1', { url: 'https://chatgpt.com' })).toBe(false)
    expect(entry.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('keeps re-validating against the partition the view was created in', async () => {
    // A later navigation cannot be re-pointed at a different partition either:
    // the target travels with the view, not with the request.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!

    expect(entry.target.partition).toBe('persist:ai_chatgpt')
    expect(manager.loadAiViewUrl('tab-1', 'https://local.test/chat')).toBe(false)
  })
})

describe('AiWebContentsViewManager - host geometry', () => {
  it('starts hidden and collapsed so nothing flashes over the app shell', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
    expect(FakeWebContentsView.boundsHistory.at(-1)?.bounds).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    })
  })

  it('positions and reveals the view from a host sync', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'h1', { x: 10, y: 20, width: 300, height: 400 }, true)

    expect(FakeWebContentsView.boundsHistory.at(-1)?.bounds).toEqual({
      x: 10,
      y: 20,
      width: 300,
      height: 400,
      borderRadius: 0
    })
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(true)
  })

  it('clips the view to the panel corner radius the host measured', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    FakeWebContentsView.radiusHistory = []

    manager.syncAiViewHost(
      'tab-1',
      'h1',
      { x: 0, y: 0, width: 300, height: 400, borderRadius: 15 },
      true
    )

    expect(FakeWebContentsView.radiusHistory.at(-1)?.radius).toBe(15)
  })

  it('re-clips when only the radius changes', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const base = { x: 0, y: 0, width: 300, height: 400 }

    manager.syncAiViewHost('tab-1', 'h1', { ...base, borderRadius: 0 }, true)
    FakeWebContentsView.radiusHistory = []
    manager.syncAiViewHost('tab-1', 'h1', { ...base, borderRadius: 16 }, true)

    expect(FakeWebContentsView.radiusHistory.at(-1)?.radius).toBe(16)
  })

  it('sends the corner radius as an integer the native setter accepts', async () => {
    // The panel's inner radius is `1.25rem` minus its 1px border, which is
    // 17.75px at the 15px root. Electron's `View.setBorderRadius` takes an
    // Integer and throws on anything else, so the contract rounds it before the
    // manager can cache it.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    FakeWebContentsView.radiusHistory = []

    manager.syncAiViewHost(
      'tab-1',
      'h1',
      { x: 0, y: 0, width: 300, height: 400, borderRadius: 17.75 },
      true
    )

    expect(FakeWebContentsView.boundsHistory.at(-1)?.bounds).toMatchObject({ borderRadius: 18 })
    expect(FakeWebContentsView.radiusHistory.at(-1)?.radius).toBe(18)
  })

  it('retries a radius the platform rejected instead of treating it as applied', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    FakeWebContentsView.radiusHistory = []
    const bounds = { x: 0, y: 0, width: 300, height: 400, borderRadius: 18 }

    FakeWebContentsView.radiusFailuresRemaining = 1
    manager.syncAiViewHost('tab-1', 'h1', bounds, true)
    expect(FakeWebContentsView.radiusHistory).toHaveLength(1)

    // Identical rectangle and radius: the only thing left to do is the retry.
    manager.syncAiViewHost('tab-1', 'h1', bounds, true)

    expect(FakeWebContentsView.radiusHistory).toHaveLength(2)
    expect(FakeWebContentsView.radiusHistory.at(-1)?.radius).toBe(18)
  })

  it('logs a rejected radius once per value, not once per geometry message', async () => {
    // The host publishes on every frame of a move now, so a platform without
    // `setBorderRadius` would otherwise write a warning per frame for the whole
    // session.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    FakeWebContentsView.radiusHistory = []
    FakeWebContentsView.radiusFailuresRemaining = 3
    const bounds = { x: 0, y: 0, width: 300, height: 400, borderRadius: 18 }

    manager.syncAiViewHost('tab-1', 'h1', bounds, true)
    manager.syncAiViewHost('tab-1', 'h1', bounds, true)
    manager.syncAiViewHost('tab-1', 'h1', { ...bounds, x: 10 }, true)

    expect(FakeWebContentsView.radiusHistory).toHaveLength(3)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not re-apply an accepted radius when only the rectangle moves', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    FakeWebContentsView.radiusHistory = []

    manager.syncAiViewHost(
      'tab-1',
      'h1',
      { x: 0, y: 0, width: 300, height: 400, borderRadius: 18 },
      true
    )
    manager.syncAiViewHost(
      'tab-1',
      'h1',
      { x: 0, y: 0, width: 320, height: 400, borderRadius: 18 },
      true
    )

    expect(FakeWebContentsView.radiusHistory).toHaveLength(1)
  })

  it('hides the view and releases the claim when the host reports visible=false', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'h1', { x: 0, y: 0, width: 300, height: 400 }, true)
    const entry = manager.getManagedAiView('tab-1')!

    manager.syncAiViewHost('tab-1', 'h1', { x: 0, y: 0, width: 300, height: 400 }, false)

    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
    expect(entry.hostToken).toBeNull()
    expect(entry.bounds).toBeNull()
  })

  it('lets the next host claim immediately after the previous one hides', async () => {
    // The focus-mode handoff: the exiting overlay keeps its props for the exit
    // animation, so it must give the token up on its hide message instead of
    // holding it until unmount — otherwise every claim from the workspace lands
    // in a rejection and the panel comes back blank.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'overlay-host', { x: 2, y: 88, width: 1916, height: 942 }, true)
    manager.syncAiViewHost(
      'tab-1',
      'overlay-host',
      { x: 2, y: 88, width: 1916, height: 942 },
      false
    )

    expect(
      manager.syncAiViewHost(
        'tab-1',
        'workspace-host',
        { x: 903, y: 65, width: 997, height: 944 },
        true
      )
    ).toBe(true)

    const entry = manager.getManagedAiView('tab-1')!
    expect(entry.hostToken).toBe('workspace-host')
    expect(FakeWebContentsView.boundsHistory.at(-1)?.bounds).toMatchObject({
      x: 903,
      y: 65,
      width: 997,
      height: 944
    })
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(true)
  })

  it('does not let a stale host release the current claim by hiding', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'owner', { x: 0, y: 0, width: 100, height: 100 }, true)

    expect(
      manager.syncAiViewHost('tab-1', 'impostor', { x: 0, y: 0, width: 100, height: 100 }, false)
    ).toBe(false)

    expect(manager.getManagedAiView('tab-1')!.hostToken).toBe('owner')
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(true)
  })

  it('re-claims the view when a hidden host shows it again', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const bounds = { x: 0, y: 0, width: 300, height: 400 }
    manager.syncAiViewHost('tab-1', 'h1', bounds, true)
    manager.syncAiViewHost('tab-1', 'h1', bounds, false)

    expect(manager.syncAiViewHost('tab-1', 'h1', bounds, true)).toBe(true)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(true)
    expect(manager.getManagedAiView('tab-1')!.hostToken).toBe('h1')
  })

  it('never shows the view for a collapsed host rectangle', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'h1', { x: 0, y: 0, width: 0, height: 400 }, true)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
  })

  it('deduplicates identical rectangles instead of re-setting them', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const bounds = { x: 1, y: 2, width: 3, height: 4 }
    manager.syncAiViewHost('tab-1', 'h1', bounds, true)
    const after = FakeWebContentsView.boundsHistory.length
    manager.syncAiViewHost('tab-1', 'h1', bounds, true)
    expect(FakeWebContentsView.boundsHistory.length).toBe(after)
  })

  it('rejects a stale host token so an old placeholder cannot move the view', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'active-host', { x: 5, y: 5, width: 100, height: 100 }, true)

    const applied = FakeWebContentsView.boundsHistory.length
    expect(
      manager.syncAiViewHost('tab-1', 'stale-host', { x: 999, y: 999, width: 1, height: 1 }, true)
    ).toBe(false)
    expect(FakeWebContentsView.boundsHistory.length).toBe(applied)
  })

  it('lets the surviving host take over after the previous one releases', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'old-host', { x: 0, y: 0, width: 100, height: 100 }, true)

    // Release from the current owner, then a new host claims the same view.
    expect(manager.detachAiViewHost('tab-1', 'old-host')).toBe(true)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
    expect(
      manager.syncAiViewHost('tab-1', 'new-host', { x: 8, y: 8, width: 200, height: 300 }, true)
    ).toBe(true)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(true)
  })

  it('ignores a release from a host that never owned the view', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'owner', { x: 0, y: 0, width: 100, height: 100 }, true)
    expect(manager.detachAiViewHost('tab-1', 'impostor')).toBe(false)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(true)
  })
})

describe('AiWebContentsViewManager - commands', () => {
  it('routes commands only to a tab it owns', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!

    expect(manager.reloadAiView('tab-1')).toBe(true)
    expect(entry.webContents.reload).toHaveBeenCalledWith()

    expect(manager.navigateAiView('tab-1', -1)).toBe(true)
    expect(entry.webContents.navigationHistory.goBack).toHaveBeenCalledWith()
    expect(manager.navigateAiView('tab-1', 1)).toBe(true)
    expect(entry.webContents.navigationHistory.goForward).toHaveBeenCalledWith()

    expect(manager.insertAiViewText('tab-1', 'hello')).toBe(true)
    expect(entry.webContents.insertText).toHaveBeenCalledWith('hello')

    expect(manager.pasteAiView('tab-1')).toBe(true)
    expect(entry.webContents.paste).toHaveBeenCalledWith()

    expect(manager.focusAiView('tab-1')).toBe(true)
    expect(entry.webContents.focus).toHaveBeenCalledWith()

    expect(manager.getAiViewUrl('tab-1')).toBeTruthy()
  })

  it('rejects every command for an unknown tab id', async () => {
    await reset()
    expect(manager.reloadAiView('ghost')).toBe(false)
    expect(manager.navigateAiView('ghost', 1)).toBe(false)
    expect(manager.insertAiViewText('ghost', 'x')).toBe(false)
    expect(manager.pasteAiView('ghost')).toBe(false)
    expect(manager.focusAiView('ghost')).toBe(false)
    expect(manager.loadAiViewUrl('ghost', 'https://chatgpt.com')).toBe(false)
    expect(manager.getAiViewUrl('ghost')).toBeNull()
    await expect(manager.destroyAiView('ghost')).resolves.toBe(false)
    expect(manager.syncAiViewHost('ghost', 'h', { x: 0, y: 0, width: 1, height: 1 }, true)).toBe(
      false
    )
  })

  it('never asks the window to ignore mouse events', async () => {
    // Regression guard. `setIgnoreMouseEvents` is BrowserWindow-scoped in
    // Electron 42 and `forward: true` only forwards mouse *move*, so arming it
    // swallowed every mousedown in the window -- including the panel divider's,
    // which made the panel unresizable. Nothing may bring it back.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'h1', { x: 0, y: 0, width: 100, height: 100 }, true)
    manager.detachAiViewHost('tab-1', 'h1')

    expect(setIgnoreMouseEvents).not.toHaveBeenCalled()
  })

  it('executes a script through the managed WebContents', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    await expect(manager.executeAiViewScript('tab-1', 'document.readyState')).resolves.toEqual({
      success: true
    })
    await expect(manager.executeAiViewScript('ghost', '1')).rejects.toThrow(/view_not_found/)
  })

  it('normalises input events to Electron modifier names', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!

    manager.sendAiViewInputEvent('tab-1', {
      type: 'keyDown',
      keyCode: 'v',
      modifiers: ['control', 'not-a-modifier']
    })
    expect(entry.webContents.sendInputEvent).toHaveBeenCalledWith({
      type: 'keyDown',
      keyCode: 'v',
      modifiers: ['control']
    })
  })

  it('applies the desktop user agent the old webview attribute used to set', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    expect(entry.webContents.setUserAgent).toHaveBeenCalledWith('Mozilla/5.0 Chrome/999')
  })
})

describe('AiWebContentsViewManager - lifecycle', () => {
  it('closes the view and drops the map entry on destroy', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!

    await expect(manager.destroyAiView('tab-1')).resolves.toBe(true)
    expect(removeChildView).toHaveBeenCalledTimes(1)
    expect(entry.webContents.close).toHaveBeenCalledTimes(1)
    expect(manager.getManagedAiView('tab-1')).toBeNull()
    expect(manager.listManagedAiViewIds()).not.toContain('tab-1')
  })

  it('closes every managed view when the window goes away', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    await manager.attachAiView({ viewId: 'tab-2', source: GROK })
    const tab1 = manager.getManagedAiView('tab-1')!
    const tab2 = manager.getManagedAiView('tab-2')!

    await manager.destroyAllAiViews()

    expect(tab1.webContents.close).toHaveBeenCalledTimes(1)
    expect(tab2.webContents.close).toHaveBeenCalledTimes(1)
    expect(manager.listManagedAiViewIds()).toEqual([])
  })

  it('keeps the view alive when a host unmounts, so a surface swap preserves state', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!

    manager.detachAiViewHost('tab-1', 'h1')

    expect(entry.webContents.close).not.toHaveBeenCalled()
    expect(manager.getManagedAiView('tab-1')).not.toBeNull()
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
  })

  it('forwards lifecycle and console events with the view generation', async () => {
    await reset()
    const received: Array<Record<string, unknown>> = []
    manager.setAiViewEventSink((event) =>
      received.push(event as unknown as Record<string, unknown>)
    )

    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    const generation = entry.generation

    entry.webContents.emit('dom-ready')
    entry.webContents.emit('did-stop-loading')
    entry.webContents.emit('did-navigate', {}, 'https://chatgpt.com/c/1', 200, 'OK')
    entry.webContents.emit('did-navigate-in-page', {}, 'https://chatgpt.com/c/1?x=1', true, 1, 1)
    entry.webContents.emit('did-fail-load', {}, -6, 'FILE_NOT_FOUND', 'https://x.test', true)
    entry.webContents.emit('did-fail-load', {}, -6, 'FILE_NOT_FOUND', 'https://x.test', false)
    entry.webContents.emit('did-fail-load', {}, -2, 'FAILED', 'https://x.test', true)
    entry.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 9 })
    entry.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
    entry.webContents.emit('console-message', {
      level: 'info',
      message: '_aiPicker:result:{}',
      lineNumber: 1,
      sourceId: 'x'
    })
    entry.webContents.emit('console-message', {})
    // The positional tuple is deprecated in favour of the event object and is no
    // longer read: Electron is free to stop passing it, so a bridge that relied
    // on it would silently lose every guest console message.
    entry.webContents.emit('console-message', undefined, 'warning', 'legacy message', 2, 'y')

    const kinds = received.map((event) => event.kind)
    expect(kinds).toContain('dom-ready')
    expect(kinds).toContain('did-stop-loading')
    expect(kinds).toContain('did-navigate')
    expect(kinds).toContain('did-navigate-in-page')
    expect(kinds).toContain('did-fail-load')
    expect(kinds).toContain('render-process-gone')
    expect(kinds).toContain('console-message')
    // Sub-frame load failures and non-crash render-process exits are dropped here.
    // Transient *error codes* are still forwarded; the renderer decides not to
    // surface them as an error.
    expect(received.filter((e) => e.kind === 'did-fail-load')).toHaveLength(2)
    expect(received.filter((e) => e.kind === 'render-process-gone')).toHaveLength(1)
    expect(received.every((event) => event.generation === generation)).toBe(true)
    expect(received.every((event) => event.viewId === 'tab-1')).toBe(true)

    const consoleMessages = received.filter((e) => e.kind === 'console-message')
    // Every field is coerced off the event object, so a malformed payload arrives
    // as empty values the picker bridge filters out rather than as a thrown error.
    expect(consoleMessages).toEqual([
      {
        viewId: 'tab-1',
        generation,
        kind: 'console-message',
        level: 'info',
        message: '_aiPicker:result:{}',
        lineNumber: 1,
        sourceId: 'x'
      },
      {
        viewId: 'tab-1',
        generation,
        kind: 'console-message',
        level: '',
        message: '',
        lineNumber: 0,
        sourceId: ''
      },
      {
        viewId: 'tab-1',
        generation,
        kind: 'console-message',
        level: '',
        message: '',
        lineNumber: 0,
        sourceId: ''
      }
    ])
  })

  it('applies page chrome to each new document, without reinjecting on SPA navigation', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('dom-ready')
    expect(entry.webContents.insertCSS).toHaveBeenCalledTimes(1)
    entry.webContents.emit('did-navigate-in-page', {}, 'https://chatgpt.com/c/1', true, 1, 1)
    expect(entry.webContents.insertCSS).toHaveBeenCalledTimes(1)
    entry.webContents.emit('did-start-loading')
    entry.webContents.emit('did-navigate', {}, 'https://chatgpt.com/c/2', 200, 'OK')
    entry.webContents.emit('dom-ready')
    expect(entry.webContents.insertCSS).toHaveBeenCalledTimes(2)
    await manager.destroyAiView('tab-1')
    entry.webContents.emit('dom-ready')
    expect(entry.webContents.insertCSS).toHaveBeenCalledTimes(2)
  })

  it('gives the guest no draggable regions, so its title bar cannot move this window', async () => {
    // ChatGPT marks its shell header `draggable`; Electron honours that inside
    // a `WebContentsView` and the strip below the app's tab strip then drags the
    // window and swallows the page's own clicks.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('dom-ready')

    const css = vi.mocked(entry.webContents.insertCSS).mock.calls[0]?.[0] as string
    expect(css).toContain('-webkit-app-region: no-drag !important')
  })

  it('stops bridging events once the view is destroyed', async () => {
    await reset()
    const received: unknown[] = []
    manager.setAiViewEventSink((event) => received.push(event))
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!

    await manager.destroyAiView('tab-1')
    entry.webContents.emit('dom-ready')

    expect(received).toHaveLength(0)
  })
})

describe('AiWebContentsViewManager - state snapshot', () => {
  /** Collects only the manager's authoritative snapshots, live. */
  const captureState = (): Array<Record<string, unknown>> => {
    const states: Array<Record<string, unknown>> = []
    manager.setAiViewEventSink((event) => {
      if (event.kind === 'state') states.push(event as unknown as Record<string, unknown>)
    })
    return states
  }

  it('reports a freshly created view as loading, not yet painted', async () => {
    await reset()
    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    expect(response.generation).toBeGreaterThan(0)
    expect(response.isLoading).toBe(true)
    expect(response.hasLoadedOnce).toBe(false)
    expect(response.error).toBeNull()
  })

  it('reports an existing settled view as ready to be shown immediately', async () => {
    // The focus-mode shape: the same generation and no further load event is coming,
    // so this snapshot is the only thing that can release the splash.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('did-stop-loading')

    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    expect(response.generation).toBe(entry.generation)
    expect(response.isLoading).toBe(false)
    expect(response.hasLoadedOnce).toBe(true)
    expect(response.error).toBeNull()
  })

  it('reports an existing still-loading view as loading', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    expect(response.isLoading).toBe(true)
    expect(response.hasLoadedOnce).toBe(false)
  })

  it('carries a fatal load failure to the next host instead of a spinner', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', '', true)
    entry.webContents.emit('did-stop-loading')

    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    expect(response.isLoading).toBe(false)
    expect(response.hasLoadedOnce).toBe(true)
    expect(response.error).toEqual({ code: -105, description: 'ERR_NAME_NOT_RESOLVED' })
  })

  it('does not settle a load that an aborted redirect hop reported as failed', async () => {
    // Providers redirect constantly (consent pages, sign-in hops), and Chromium
    // reports each abandoned hop as ERR_ABORTED. Treating that as "the attempt
    // settled" would reveal the view on a blank page and skip the settled
    // callback for the document that is still on its way.
    await reset()
    captureState()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true)

    const midFlight = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(midFlight.isLoading).toBe(true)
    expect(midFlight.hasLoadedOnce).toBe(false)
    expect(midFlight.error).toEqual({ code: -3, description: 'ERR_ABORTED' })

    entry.webContents.emit('dom-ready')
    entry.webContents.emit('did-stop-loading')

    const settled = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(settled.isLoading).toBe(false)
    expect(settled.hasLoadedOnce).toBe(true)
    expect(settled.error).toBeNull()
  })

  it('stops reporting a crashed guest as loading, which would never settle', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    // Crashed during the first load: no `did-stop-loading` is coming, so the
    // snapshot must not keep claiming it is still loading.
    entry.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 9 })

    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(response.isLoading).toBe(false)
    expect(response.hasLoadedOnce).toBe(false)
  })

  it('clears a recorded failure once a new attempt produces a document', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const entry = manager.getManagedAiView('tab-1')!
    entry.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', '', true)
    entry.webContents.emit('did-start-loading')
    entry.webContents.emit('dom-ready')
    entry.webContents.emit('did-stop-loading')

    const response = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(response.isLoading).toBe(false)
    expect(response.error).toBeNull()
  })

  it('pushes a state event when the load state changes, and not for URL churn', async () => {
    await reset()
    const states = captureState()

    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(states).toHaveLength(0)

    const entry = manager.getManagedAiView('tab-1')!
    // A navigation on its own changes nothing a host depends on; the URL rides
    // on the `did-navigate` event instead.
    entry.webContents.emit('did-navigate', {}, 'https://chatgpt.com/c/1', 200, 'OK')
    expect(states).toHaveLength(0)

    entry.webContents.emit('did-stop-loading')
    expect(states).toHaveLength(1)
    expect(states[0]).toMatchObject({
      viewId: 'tab-1',
      generation: entry.generation,
      isLoading: false,
      hasLoadedOnce: true
    })

    // A re-navigation flips back to loading and then settles again, so a host
    // that missed the original event still converges on the truth.
    entry.webContents.emit('did-start-loading')
    expect(states.map((state) => state.isLoading)).toEqual([false, true])
    entry.webContents.emit('did-stop-loading')
    expect(states.map((state) => state.isLoading)).toEqual([false, true, false])
  })

  it('stops publishing snapshots for a view that a newer generation replaced', async () => {
    await reset()
    const states = captureState()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const first = manager.getManagedAiView('tab-1')!

    // The tab switched model, so the first view is closed and replaced.
    await manager.attachAiView({ viewId: 'tab-1', source: GROK })
    const second = manager.getManagedAiView('tab-1')!
    expect(second.generation).not.toBe(first.generation)

    first.webContents.emit('did-stop-loading')
    expect(states).toHaveLength(0)

    second.webContents.emit('did-stop-loading')
    expect(states).toHaveLength(1)
    expect(states[0].generation).toBe(second.generation)
  })

  it('resets hostToken on re-attach so new host can sync after reload', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    const sync1 = manager.syncAiViewHost(
      'tab-1',
      'host-token-old',
      { x: 0, y: 0, width: 200, height: 200 },
      true
    )
    expect(sync1).toBe(true)
    const entry = manager.getManagedAiView('tab-1')!
    expect(entry.hostToken).toBe('host-token-old')

    // Re-attach with same source (e.g. renderer reload or remount)
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(entry.hostToken).toBeNull()

    // New host with new token can successfully sync
    const sync2 = manager.syncAiViewHost(
      'tab-1',
      'host-token-new',
      { x: 10, y: 10, width: 300, height: 300 },
      true
    )
    expect(sync2).toBe(true)
    expect(entry.hostToken).toBe('host-token-new')
  })
})

describe('AiWebContentsViewManager - provider keyboard guard', () => {
  type GuardListener = (event: { preventDefault: () => void }, input: unknown) => void

  const contentsOf = (viewId: string) =>
    manager.getManagedAiView(viewId)!.webContents as unknown as FakeWebContents

  const guardListeners = (viewId: string) =>
    contentsOf(viewId).listeners.get('before-input-event') ?? new Set<GuardListener>()

  /** Delivers one input and reports whether the guard cancelled it. */
  const press = (viewId: string, input: Record<string, unknown>) => {
    const preventDefault = vi.fn()
    for (const listener of guardListeners(viewId)) listener({ preventDefault }, input)
    return preventDefault
  }

  const ctrlShiftS = {
    type: 'keyDown',
    key: 's',
    control: true,
    shift: true,
    alt: false,
    meta: false
  }

  // The guard keeps macOS's existing Cmd+Shift+S contract untouched, so on a
  // macOS host there is deliberately nothing installed to assert here.
  it.skipIf(process.platform === 'darwin')(
    'installs one guard on the ChatGPT view and none on other providers',
    async () => {
      await reset()
      await manager.attachAiView({ viewId: 'tab-chatgpt', source: CHATGPT })
      await manager.attachAiView({ viewId: 'tab-grok', source: GROK })

      expect(guardListeners('tab-chatgpt').size).toBe(1)
      expect(guardListeners('tab-grok').size).toBe(0)
    }
  )

  it.skipIf(process.platform === 'darwin')(
    'cancels Ctrl+Shift+S but leaves the composer and other chords alone',
    async () => {
      await reset()
      await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

      expect(press('tab-1', ctrlShiftS)).toHaveBeenCalledTimes(1)
      // Copy, paste and ChatGPT's other bindings must still reach the page.
      expect(press('tab-1', { ...ctrlShiftS, key: 'c', shift: false })).not.toHaveBeenCalled()
      expect(press('tab-1', { ...ctrlShiftS, key: 'v', control: false })).not.toHaveBeenCalled()
      expect(press('tab-1', { ...ctrlShiftS, key: 'p' })).not.toHaveBeenCalled()
      expect(press('tab-1', { ...ctrlShiftS, alt: true })).not.toHaveBeenCalled()
    }
  )

  it.skipIf(process.platform === 'darwin')(
    'does not stack a second listener when the same view is attached again',
    async () => {
      await reset()
      await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
      await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

      expect(guardListeners('tab-1').size).toBe(1)
    }
  )

  it.skipIf(process.platform === 'darwin')(
    'removes the guard before the WebContents closes',
    async () => {
      await reset()
      await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
      const contents = contentsOf('tab-1')
      let listenersAtClose = -1
      // Record the listener count at the moment of teardown: `close()` clears the
      // fake's listener map afterwards, so checking later could not tell a
      // correctly disposed guard from a leaked one.
      contents.close.mockImplementationOnce(() => {
        // Read from the captured guest: `destroyEntry` has already removed the
        // view from the manager's map by the time `close()` runs.
        listenersAtClose = contents.listeners.get('before-input-event')?.size ?? 0
      })

      await manager.destroyAiView('tab-1')

      expect(listenersAtClose).toBe(0)
    }
  )

  it.skipIf(process.platform === 'darwin')(
    'guards the replacement view after close and reopen',
    async () => {
      await reset()
      await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
      await manager.destroyAiView('tab-1')
      await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

      expect(guardListeners('tab-1').size).toBe(1)
      expect(press('tab-1', ctrlShiftS)).toHaveBeenCalledTimes(1)
    }
  )
})

describe('AiWebContentsViewManager - renderer reload', () => {
  // A reload replaces the renderer without running any of its cleanups, so the
  // `hostToken` mirror goes on naming a host that no longer exists. The sync
  // channel is fire-and-forget, so a geometry message the manager rejects is
  // gone for good — which used to leave the view painting its previous
  // rectangle with nothing able to correct it, over a DOM it also covered.
  const RECT = { x: 10, y: 20, width: 300, height: 400 }

  it('drops every claim on reload so the next renderer can claim the view', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(manager.syncAiViewHost('tab-1', 'host-token-old', RECT, true)).toBe(true)
    const entry = manager.getManagedAiView('tab-1')!
    expect(entry.visible).toBe(true)
    expect(entry.bounds).not.toBeNull()

    manager.releaseAllAiViewHosts()

    expect(entry.hostToken).toBeNull()
    expect(entry.bounds).toBeNull()
    expect(entry.visible).toBe(false)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
  })

  it('keeps the guests running across a reload', async () => {
    await reset()
    const first = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'host-token-old', RECT, true)

    manager.releaseAllAiViewHosts()

    // Not destroyed: the conversation, the login and the scroll position all
    // survive, and the next host re-attaches onto the same WebContents.
    expect(manager.getManagedAiView('tab-1')).not.toBeNull()
    const second = await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    expect(second.generation).toBe(first.generation)
    expect(second.currentUrl).toBe(first.currentUrl)
  })

  it('releases the claim of every view, not just the first', async () => {
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    await manager.attachAiView({ viewId: 'tab-2', source: GROK })
    manager.syncAiViewHost('tab-1', 'host-a', RECT, true)
    manager.syncAiViewHost('tab-2', 'host-b', RECT, true)

    manager.releaseAllAiViewHosts()

    expect(manager.getManagedAiView('tab-1')!.hostToken).toBeNull()
    expect(manager.getManagedAiView('tab-2')!.hostToken).toBeNull()
    expect(manager.syncAiViewHost('tab-1', 'host-new', RECT, true)).toBe(true)
    expect(manager.syncAiViewHost('tab-2', 'host-new', RECT, true)).toBe(true)
  })

  it('drops the previous rectangle on re-attach, not just the token', async () => {
    // A token reset alone was not enough: the verdict that came with it was the
    // one the *previous* host published, so a message rejected in the window
    // before the re-attach resolved left the old rectangle on screen.
    await reset()
    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })
    manager.syncAiViewHost('tab-1', 'host-token-old', RECT, true)
    const entry = manager.getManagedAiView('tab-1')!
    expect(entry.bounds).toMatchObject(RECT)

    await manager.attachAiView({ viewId: 'tab-1', source: CHATGPT })

    expect(entry.hostToken).toBeNull()
    expect(entry.bounds).toBeNull()
    expect(entry.visible).toBe(false)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)
  })
})

describe('AiWebContentsViewManager - selector verification views', () => {
  it('attaches a hidden, fully laid out view outside the user view list', async () => {
    await reset()
    await manager.attachAiView(
      { viewId: 'selector-verify-1', source: CHATGPT },
      { verificationOwner: 'owner-1' }
    )

    const entry = manager.getManagedAiView('selector-verify-1')!
    expect(entry.verificationOwner).toBe('owner-1')
    // A hidden view must not be offered as "the site is already open", and it
    // must not be reused by automatic discovery or shown in the extension.
    expect(manager.listManagedAiViewIds()).not.toContain('selector-verify-1')
    expect(entry.visible).toBe(false)
    expect(FakeWebContentsView.visibleHistory.at(-1)?.visible).toBe(false)

    // Real geometry, not 0x0: a zero viewport makes every DOM rect zero and
    // would make selector verification reject visible elements.
    const bounds = FakeWebContentsView.boundsHistory.at(-1)?.bounds as {
      width: number
      height: number
    }
    expect(bounds.width).toBeGreaterThan(0)
    expect(bounds.height).toBeGreaterThan(0)

    const options = createdViews.at(-1) as {
      webPreferences: { backgroundThrottling: boolean }
    }
    expect(options.webPreferences.backgroundThrottling).toBe(false)
  })

  it('destroys the temporary view when its owner releases it', async () => {
    await reset()
    await manager.attachAiView(
      { viewId: 'selector-verify-2', source: CHATGPT },
      { verificationOwner: 'owner-2' }
    )

    await expect(manager.releaseVerificationAiView('selector-verify-2', 'owner-2')).resolves.toBe(
      true
    )
    expect(manager.getManagedAiView('selector-verify-2')).toBeNull()
  })

  it('refuses a release from a different owner', async () => {
    await reset()
    await manager.attachAiView(
      { viewId: 'selector-verify-3', source: CHATGPT },
      { verificationOwner: 'owner-3' }
    )

    await expect(
      manager.releaseVerificationAiView('selector-verify-3', 'someone-else')
    ).resolves.toBe(false)
    expect(manager.getManagedAiView('selector-verify-3')).not.toBeNull()
  })

  it('hands a host-claimed verification view to the user instead of destroying it', async () => {
    await reset()
    await manager.attachAiView(
      { viewId: 'selector-verify-4', source: CHATGPT },
      { verificationOwner: 'owner-4' }
    )
    manager.syncAiViewHost(
      'selector-verify-4',
      'host-1',
      { x: 0, y: 0, width: 10, height: 10 },
      true
    )

    await expect(manager.releaseVerificationAiView('selector-verify-4', 'owner-4')).resolves.toBe(
      false
    )
    const entry = manager.getManagedAiView('selector-verify-4')!
    expect(entry).not.toBeNull()
    // Ownership is gone, so the next list must include it as a normal view.
    expect(entry.verificationOwner).toBeNull()
    expect(manager.listManagedAiViewIds()).toContain('selector-verify-4')
  })

  it('re-checks a host claim inside the release lifecycle slot', async () => {
    await reset()
    await manager.attachAiView(
      { viewId: 'selector-verify-5', source: CHATGPT },
      { verificationOwner: 'owner-5' }
    )

    // The release is queued; the claim lands before its slot runs. The check
    // must see the claim at destroy time, not when release was requested.
    const release = manager.releaseVerificationAiView('selector-verify-5', 'owner-5')
    manager.syncAiViewHost(
      'selector-verify-5',
      'host-1',
      { x: 0, y: 0, width: 10, height: 10 },
      true
    )

    await expect(release).resolves.toBe(false)
    const entry = manager.getManagedAiView('selector-verify-5')
    expect(entry).not.toBeNull()
    expect(entry!.verificationOwner).toBeNull()
    expect(entry!.hostToken).toBe('host-1')
  })

  it('cleans a partially attached view and leaves no map entry behind', async () => {
    await reset()
    addChildView.mockImplementationOnce(() => {
      throw new Error('addChildView failed')
    })

    await expect(
      manager.attachAiView(
        { viewId: 'selector-verify-6', source: CHATGPT },
        { verificationOwner: 'owner-6' }
      )
    ).rejects.toThrow('addChildView failed')

    expect(manager.getManagedAiView('selector-verify-6')).toBeNull()
    expect(manager.listManagedAiViewIds()).not.toContain('selector-verify-6')
    expect(removeChildView).toHaveBeenCalled()

    // A retry has to build a fresh view, not attach to a half-retired one.
    const retry = await manager.attachAiView(
      { viewId: 'selector-verify-6', source: CHATGPT },
      { verificationOwner: 'owner-7' }
    )
    expect(retry.generation).toBeGreaterThan(0)
    expect(manager.getManagedAiView('selector-verify-6')!.verificationOwner).toBe('owner-7')
  })
})
