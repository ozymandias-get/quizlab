import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const warn = vi.hoisted(() => vi.fn())
const addChildView = vi.hoisted(() => vi.fn())
const removeChildView = vi.hoisted(() => vi.fn())
const sendToMain = vi.hoisted(() => vi.fn())
const focusMain = vi.hoisted(() => vi.fn())

interface FakeView {
  webContents: {
    loadFile: ReturnType<typeof vi.fn>
    send: ReturnType<typeof vi.fn>
    isDestroyed: () => boolean
    isFocused: () => boolean
    focus: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
    setWindowOpenHandler: ReturnType<typeof vi.fn>
    on: (event: string, handler: (...args: unknown[]) => void) => void
    once: (event: string, handler: (...args: unknown[]) => void) => void
    removeListener: (event: string, handler: (...args: unknown[]) => void) => void
    emit: (event: string, ...args: unknown[]) => void
    getURL: () => string
  }
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
  setBackgroundColor: ReturnType<typeof vi.fn>
  visible: boolean
  bounds: unknown
}

let loadFileImpl: (...args: unknown[]) => Promise<unknown> = async () => undefined

function createFakeView(): FakeView {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  let focused = false
  const webContents = {
    loadFile: vi.fn((...args: unknown[]) => loadFileImpl(...args)),
    send: vi.fn(),
    isDestroyed: () => false,
    isFocused: () => focused,
    focus: vi.fn(),
    close: vi.fn(() => {
      listeners.clear()
    }),
    setWindowOpenHandler: vi.fn(),
    on: (event: string, handler: (...args: unknown[]) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(handler)
      listeners.set(event, set)
    },
    once: (event: string, handler: (...args: unknown[]) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(handler)
      listeners.set(event, set)
    },
    removeListener: (event: string, handler: (...args: unknown[]) => void) => {
      listeners.get(event)?.delete(handler)
    },
    emit: (event: string, ...args: unknown[]) => {
      for (const handler of listeners.get(event) ?? []) handler(...args)
    },
    getURL: () => 'file:///app/dist/index.html?toastOverlay=1'
  }
  const view: FakeView = {
    webContents,
    setBounds: vi.fn((bounds: unknown) => {
      view.bounds = bounds
    }),
    setVisible: vi.fn((visible: boolean) => {
      view.visible = visible
    }),
    setBackgroundColor: vi.fn(),
    visible: false,
    bounds: null
  }
  ;(view.webContents as unknown as { __setFocused: (value: boolean) => void }).__setFocused = (
    value: boolean
  ) => {
    focused = value
  }
  return view
}

let createdViews: FakeView[] = []
const WebContentsViewMock = vi.hoisted(() => vi.fn())

const mainWindow = {
  isDestroyed: () => false,
  getContentSize: () => [1200, 800],
  on: vi.fn(),
  removeListener: vi.fn(),
  webContents: {
    send: sendToMain,
    focus: focusMain,
    isDestroyed: () => false,
    on: vi.fn(),
    removeListener: vi.fn()
  },
  contentView: {
    addChildView,
    removeChildView
  }
}

vi.mock('electron', () => ({
  app: { getAppPath: () => 'C:/app' },
  WebContentsView: class {
    constructor() {
      const view = createFakeView()
      createdViews.push(view)
      WebContentsViewMock(view)
      return view
    }
  }
}))

vi.mock('../../../core/logger.js', () => ({
  Logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

vi.mock('../../../app/windowManager.js', () => ({
  getMainWindow: () => mainWindow
}))

vi.mock('../../../app/window/environment.js', () => ({
  isDev: false,
  DEV_SERVER_URL: 'http://localhost:5173'
}))

const manager = await import('../../../features/toast-overlay/toastOverlayView.js')
const { views: aiViews } = await import('../../../features/ai-view/aiViewState.js')

const STATE = {
  language: 'en',
  theme: 'dark',
  toasts: [{ id: 'toast-1', type: 'info', message: 'hello' }]
} as const

function emitLoadFinished(view: FakeView) {
  view.webContents.emit('did-finish-load')
}

beforeEach(() => {
  vi.useFakeTimers()
  createdViews = []
  aiViews.clear()
  loadFileImpl = async () => undefined
  manager.disposeToastOverlay()
  addChildView.mockClear()
  removeChildView.mockClear()
  sendToMain.mockClear()
  focusMain.mockClear()
  mainWindow.on.mockClear()
  mainWindow.removeListener.mockClear()
  WebContentsViewMock.mockClear()
})

afterEach(() => {
  aiViews.clear()
  manager.disposeToastOverlay()
  vi.useRealTimers()
})

describe('toast overlay view', () => {
  it('stays hidden until the React readiness handshake, then shows the mirrored state', () => {
    expect(manager.syncToastOverlayState(STATE)).toBe(true)
    expect(createdViews).toHaveLength(1)
    const view = createdViews[0]
    expect(addChildView).toHaveBeenCalledWith(view)
    expect(view.visible).toBe(false)

    emitLoadFinished(view)
    expect(view.webContents.send).toHaveBeenCalledWith('toast-overlay-state', STATE)
    expect(view.visible).toBe(false)

    expect(manager.markToastOverlayReady()).toBe(true)
    expect(view.visible).toBe(true)
  })

  it('raises itself after another native view is attached', () => {
    manager.syncToastOverlayState(STATE)
    expect(addChildView).toHaveBeenCalledTimes(1)

    manager.raiseToastOverlay()

    expect(addChildView).toHaveBeenCalledTimes(2)
    expect(addChildView.mock.calls.at(-1)?.[0]).toBe(createdViews[0])
  })

  it('sizes the view to the measured stack and centers it', () => {
    manager.syncToastOverlayState(STATE)
    emitLoadFinished(createdViews[0])
    manager.markToastOverlayReady()

    expect(manager.resizeToastOverlay(140)).toBe(true)

    const bounds = createdViews[0].bounds as { x: number; y: number; width: number; height: number }
    expect(bounds.height).toBe(144)
    expect(bounds.width).toBe(428)
    expect(bounds.x).toBe(Math.round((1200 - 428) / 2))
    // Repeating the same measurement is a no-op (no bounds write / IPC storm).
    expect(manager.resizeToastOverlay(140)).toBe(false)
  })

  it('ignores an early near-zero measurement and starts from one compact card', () => {
    manager.syncToastOverlayState(STATE)
    emitLoadFinished(createdViews[0])

    expect(manager.resizeToastOverlay(8)).toBe(false)
    const bounds = createdViews[0].bounds as { height: number }
    expect(bounds.height).toBe(72)
  })

  it('keeps the overlay visible for the exit animation, then hides it', () => {
    manager.syncToastOverlayState(STATE)
    emitLoadFinished(createdViews[0])
    manager.markToastOverlayReady()
    expect(createdViews[0].visible).toBe(true)

    manager.syncToastOverlayState({ ...STATE, toasts: [] })
    expect(createdViews[0].visible).toBe(true)

    vi.advanceTimersByTime(250)
    expect(createdViews[0].visible).toBe(false)
  })

  it('treats a renderer crash as unavailable and releases the native view', () => {
    manager.syncToastOverlayState(STATE)
    const view = createdViews[0]
    emitLoadFinished(view)
    manager.markToastOverlayReady()

    view.webContents.emit('render-process-gone')

    expect(removeChildView).toHaveBeenCalledWith(view)
    expect(sendToMain).toHaveBeenCalledWith('toast-overlay-unavailable')
    expect(sendToMain).toHaveBeenCalledWith('toast-overlay-interaction', false)
  })

  it('restores focus only to a visible, owned managed view', () => {
    const focusedTarget = {
      webContents: { isDestroyed: () => false, focus: vi.fn() },
      visible: true,
      shown: true,
      hostToken: 'host-1'
    }
    aiViews.set('ai-1', focusedTarget as never)
    manager.noteFocusedSurface('ai', 'ai-1')

    manager.syncToastOverlayState(STATE)
    const view = createdViews[0]
    emitLoadFinished(view)
    manager.markToastOverlayReady()
    ;(view.webContents as unknown as { __setFocused: (value: boolean) => void }).__setFocused(true)

    manager.syncToastOverlayState({ ...STATE, toasts: [] })
    vi.advanceTimersByTime(250)

    expect(focusedTarget.webContents.focus).toHaveBeenCalledTimes(1)
    expect(focusMain).not.toHaveBeenCalled()
  })

  it('falls back to the main surface for a hidden or released managed view', () => {
    const hiddenTarget = {
      webContents: { isDestroyed: () => false, focus: vi.fn() },
      visible: false,
      shown: false,
      hostToken: null
    }
    aiViews.set('ai-1', hiddenTarget as never)
    manager.noteFocusedSurface('ai', 'ai-1')

    manager.syncToastOverlayState(STATE)
    const view = createdViews[0]
    emitLoadFinished(view)
    manager.markToastOverlayReady()
    ;(view.webContents as unknown as { __setFocused: (value: boolean) => void }).__setFocused(true)

    manager.syncToastOverlayState({ ...STATE, toasts: [] })
    vi.advanceTimersByTime(250)

    expect(hiddenTarget.webContents.focus).not.toHaveBeenCalled()
    expect(focusMain).toHaveBeenCalledTimes(1)
  })

  it('forwards overlay decisions to the renderer instead of owning them', () => {
    manager.syncToastOverlayState(STATE)

    expect(manager.forwardToastOverlayIntent({ id: 'toast-1', decision: 'action' })).toBe(true)

    expect(sendToMain).toHaveBeenCalledWith('toast-overlay-intent', {
      id: 'toast-1',
      decision: 'action'
    })
  })

  it('ignores a late load rejection from a replaced overlay instance', async () => {
    const rejects: Array<(error: Error) => void> = []
    loadFileImpl = () =>
      new Promise((_resolve, reject) => {
        rejects.push(reject)
      })

    manager.syncToastOverlayState(STATE)
    const first = createdViews[0]
    manager.disposeToastOverlay()
    manager.syncToastOverlayState(STATE)
    const second = createdViews[1]

    rejects[0]?.(new Error('late load failure'))
    await Promise.resolve()
    await Promise.resolve()

    expect(first.webContents.close).toHaveBeenCalled()
    expect(second.webContents.close).not.toHaveBeenCalled()
    expect(removeChildView).not.toHaveBeenCalledWith(second)
  })

  it('releases the native view and renderer on dispose', () => {
    manager.syncToastOverlayState(STATE)
    const view = createdViews[0]

    manager.disposeToastOverlay()

    expect(removeChildView).toHaveBeenCalledWith(view)
    expect(view.webContents.close).toHaveBeenCalled()
  })
})
