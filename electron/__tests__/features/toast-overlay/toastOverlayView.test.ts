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

function createFakeView(): FakeView {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  let focused = false
  const webContents = {
    loadFile: vi.fn(async () => undefined),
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
  manager.disposeToastOverlay()
  vi.useRealTimers()
})

describe('toast overlay view', () => {
  it('stays hidden until the overlay page has loaded, then shows the mirrored state', () => {
    expect(manager.syncToastOverlayState(STATE)).toBe(true)
    expect(createdViews).toHaveLength(1)
    const view = createdViews[0]
    expect(addChildView).toHaveBeenCalledWith(view)
    expect(view.visible).toBe(false)

    emitLoadFinished(view)

    expect(view.webContents.send).toHaveBeenCalledWith('toast-overlay-state', STATE)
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

    expect(manager.resizeToastOverlay(140)).toBe(true)

    const bounds = createdViews[0].bounds as { x: number; y: number; width: number; height: number }
    expect(bounds.height).toBe(148)
    expect(bounds.width).toBe(436)
    expect(bounds.x).toBe(Math.round((1200 - 436) / 2))
  })

  it('ignores an early near-zero measurement from the enter animation', () => {
    manager.syncToastOverlayState(STATE)
    emitLoadFinished(createdViews[0])

    expect(manager.resizeToastOverlay(8)).toBe(false)
    const bounds = createdViews[0].bounds as { height: number }
    expect(bounds.height).toBe(360)
  })

  it('keeps the overlay visible for the exit animation, then hides it', () => {
    manager.syncToastOverlayState(STATE)
    emitLoadFinished(createdViews[0])
    expect(createdViews[0].visible).toBe(true)

    manager.syncToastOverlayState({ ...STATE, toasts: [] })
    expect(createdViews[0].visible).toBe(true)

    vi.advanceTimersByTime(450)
    expect(createdViews[0].visible).toBe(false)
  })

  it('forwards overlay decisions to the renderer instead of owning them', () => {
    manager.syncToastOverlayState(STATE)

    expect(manager.forwardToastOverlayIntent({ id: 'toast-1', decision: 'action' })).toBe(true)

    expect(sendToMain).toHaveBeenCalledWith('toast-overlay-intent', {
      id: 'toast-1',
      decision: 'action'
    })
  })

  it('releases the native view and renderer on dispose', () => {
    manager.syncToastOverlayState(STATE)
    const view = createdViews[0]

    manager.disposeToastOverlay()

    expect(removeChildView).toHaveBeenCalledWith(view)
    expect(view.webContents.close).toHaveBeenCalled()
  })
})
