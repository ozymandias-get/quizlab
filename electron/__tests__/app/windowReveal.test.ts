import { beforeEach, describe, expect, it, vi } from 'vitest'

import { configureWindowReveal } from '../../app/windowReveal.js'

const { showErrorBox } = vi.hoisted(() => ({
  showErrorBox: vi.fn()
}))

vi.mock('electron', () => ({
  dialog: { showErrorBox }
}))

type Handler = (...args: unknown[]) => void

class MockEmitter {
  private onceMap = new Map<string, Handler[]>()
  private onMap = new Map<string, Handler[]>()

  once(event: string, handler: Handler) {
    const list = this.onceMap.get(event) ?? []
    list.push(handler)
    this.onceMap.set(event, list)
    return this
  }

  on(event: string, handler: Handler) {
    const list = this.onMap.get(event) ?? []
    list.push(handler)
    this.onMap.set(event, list)
    return this
  }

  emit(event: string, ...args: unknown[]) {
    const once = this.onceMap.get(event) ?? []
    this.onceMap.delete(event)
    for (const fn of once) fn(...args)
    const on = this.onMap.get(event) ?? []
    for (const fn of on) fn(...args)
  }
}

function createWindowMock() {
  const windowEmitter = new MockEmitter()
  const webContents = new MockEmitter() as MockEmitter & { isLoadingMainFrame: () => boolean }
  webContents.isLoadingMainFrame = vi.fn(() => false)

  let visible = false
  const window = {
    isDestroyed: vi.fn(() => false),
    isVisible: vi.fn(() => visible),
    show: vi.fn(() => {
      visible = true
    }),
    setIcon: vi.fn(),
    setSkipTaskbar: vi.fn(),
    once: vi.fn((event: 'ready-to-show', listener: () => void) => {
      windowEmitter.once(event, listener)
      return window as never
    }),
    on: vi.fn((event: 'closed', listener: () => void) => {
      windowEmitter.on(event, listener)
      return window as never
    }),
    webContents
  }
  return {
    windowEmitter,
    webContentsEmitter: webContents,
    window
  }
}

describe('windowReveal', () => {
  beforeEach(() => {
    showErrorBox.mockReset()
  })

  it('reveals once when ready-to-show wins the race', () => {
    const { window, windowEmitter, webContentsEmitter } = createWindowMock()
    configureWindowReveal({
      window: window as any,
      iconPath: 'C:\\app\\icon.ico',
      isDev: true,
      devServerUrl: 'http://localhost:5173',
      revealTimeoutMs: 1000,
      domReadyRevealDelayMs: 100,
      didFinishLoadRevealDelayMs: 150
    })

    windowEmitter.emit('ready-to-show')
    webContentsEmitter.emit('dom-ready')
    webContentsEmitter.emit('did-finish-load')

    expect(window.show).toHaveBeenCalledTimes(1)
    expect(window.setSkipTaskbar).toHaveBeenCalledWith(false)
    // The taskbar reads the window icon while creating its button, so the icon
    // must be attached before `show()` rather than only at construction.
    expect(window.setIcon).toHaveBeenCalledWith('C:\\app\\icon.ico')
    expect(window.setIcon.mock.invocationCallOrder[0]).toBeLessThan(
      window.show.mock.invocationCallOrder[0]
    )
  })

  it('reveals on did-fail-load for main frame errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { window, webContentsEmitter } = createWindowMock()
    configureWindowReveal({
      window: window as any,
      isDev: false,
      devServerUrl: 'http://localhost:5173',
      revealTimeoutMs: 1000,
      domReadyRevealDelayMs: 100,
      didFinishLoadRevealDelayMs: 150
    })

    webContentsEmitter.emit('did-fail-load', {}, -100, 'net error', 'https://example.com', true)

    expect(window.show).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalled()
    expect(showErrorBox).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })

  it('cancels pending dom-ready and did-finish-load reveal timers when cleared', () => {
    vi.useFakeTimers()
    try {
      const { window, webContentsEmitter } = createWindowMock()
      const clearRevealTimer = configureWindowReveal({
        window: window as any,
        isDev: false,
        devServerUrl: 'http://localhost:5173',
        revealTimeoutMs: 1000,
        domReadyRevealDelayMs: 100,
        didFinishLoadRevealDelayMs: 150
      })

      webContentsEmitter.emit('dom-ready')
      webContentsEmitter.emit('did-finish-load')
      clearRevealTimer()
      vi.advanceTimersByTime(1500)

      expect(window.show).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
