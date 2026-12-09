import { vi } from 'vitest'

/**
 * The listener registry every fake webContents here and in the toast-overlay
 * suite hand-rolls: a `Map` of handler sets, `once` deliberately identical to
 * `on` (no auto-remove — that is today's behavior in both fakes, do not
 * "fix" it), and `emit` fanning out in registration order.
 */
export function createFakeEmitter(): {
  listeners: Map<string, Set<(...args: unknown[]) => void>>
  on: (event: string, handler: (...args: unknown[]) => void) => void
  once: (event: string, handler: (...args: unknown[]) => void) => void
  removeListener: (event: string, handler: (...args: unknown[]) => void) => void
  emit: (event: string, ...args: unknown[]) => void
} {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const add = (event: string, handler: (...args: unknown[]) => void) => {
    const set = listeners.get(event) ?? new Set<(...args: unknown[]) => void>()
    set.add(handler)
    listeners.set(event, set)
  }
  return {
    listeners,
    on: add,
    once: add,
    removeListener: (event, handler) => {
      listeners.get(event)?.delete(handler)
    },
    emit: (event, ...args) => {
      for (const handler of listeners.get(event) ?? []) handler(...args)
    }
  }
}

/**
 * Shared `WebContentsView` / `WebContents` fakes for the ai-view suites.
 *
 * The two suites genuinely differ in two axes, both parameterized here
 * instead of forked:
 *
 * - `closeMode: 'clearListeners'` (manager suite): `close()` only drops
 *   listeners and `isDestroyed()` stays false — that suite's destroy test
 *   depends on it.
 * - `closeMode: 'lifecycle'` (ordering suite): `close()` flips the destroyed
 *   flag and emits `'destroyed'` on a microtask, with error/hold knobs —
 *   production `once('destroyed')` listeners observe that ordering.
 *
 * The view-id derivation likewise follows the suite: the manager reads an
 * injected `__viewId` option, the ordering suite sequences its own ids.
 * Everything else (listener registry, navigation URL commit before
 * `did-navigate`, border-radius failure injection) is one implementation,
 * because a forked copy is exactly how the two suites drifted.
 */
export interface FakeWebContents {
  id: number
  destroyed: boolean
  viewId: string | undefined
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

export interface FakeWebContentsControl {
  holdDestroyed?: boolean
  closeErrorsRemaining?: number
  failConstructor?: boolean
}

export function createFakeWebContentsViewClass(options: {
  control: FakeWebContentsControl
  viewIdMode: 'options' | 'sequential'
  closeMode: 'clearListeners' | 'lifecycle'
  recordConstruct?: (options: Record<string, unknown>) => void
  onConstruct?: (
    options: Record<string, unknown>,
    viewId: string,
    webContents: FakeWebContents
  ) => void
}) {
  const { control, viewIdMode, closeMode, recordConstruct, onConstruct } = options
  let nextWebContentsId = 1

  function createFakeWebContents(viewId: string | undefined): FakeWebContents {
    const emitter = createFakeEmitter()
    const listeners = emitter.listeners
    let currentUrl = ''
    let destroyed = false
    let closeScheduled = false

    const webContents: FakeWebContents = {
      id: nextWebContentsId++,
      destroyed: false,
      viewId,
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
        if (closeMode === 'clearListeners') {
          listeners.clear()
          return
        }
        if (destroyed || closeScheduled) return
        if ((control.closeErrorsRemaining ?? 0) > 0) {
          control.closeErrorsRemaining = (control.closeErrorsRemaining ?? 0) - 1
          throw new Error('close failed')
        }
        closeScheduled = true
        if (control.holdDestroyed) return
        // Real Electron keeps `isDestroyed()` false immediately after close();
        // the flag flips and `destroyed` fires only when the close completes.
        queueMicrotask(() => {
          destroyed = true
          webContents.destroyed = true
          webContents.emit('destroyed')
        })
      }),
      isDestroyed: () => destroyed,
      getURL: () => currentUrl,
      setUserAgent: vi.fn(),
      setIgnoreMouseEvents: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      setAudioMuted: vi.fn(),
      navigationHistory: { goBack: vi.fn(), goForward: vi.fn() },
      insertCSS: vi.fn(async () => undefined),
      on: emitter.on,
      once: emitter.once,
      removeListener: emitter.removeListener,
      emit: (event: string, ...args: unknown[]) => {
        // Electron commits the navigation before `did-navigate` fires, so
        // `getURL()` already reports the new URL here.
        if (event === 'did-navigate' || event === 'did-navigate-in-page') {
          currentUrl = String(args[1] ?? currentUrl)
        }
        emitter.emit(event, ...args)
      }
    }
    return webContents
  }

  class FakeWebContentsView {
    static boundsHistory: Array<{ viewId: string; bounds: unknown }> = []
    static radiusHistory: Array<{ viewId: string; radius: number }> = []
    static visibleHistory: Array<{ viewId: string; visible: boolean }> = []
    static allWebContents: FakeWebContents[] = []
    /** Number of upcoming `setBorderRadius` calls that fail the way Electron rejects. */
    static radiusFailuresRemaining = 0

    viewId: string
    bounds: unknown
    visible = false
    webContents: FakeWebContents

    constructor(options: { webPreferences: { partition: string }; [key: string]: unknown }) {
      if (control.failConstructor) {
        control.failConstructor = false
        throw new Error('view constructor failed')
      }
      recordConstruct?.(options as Record<string, unknown>)
      this.viewId =
        viewIdMode === 'options'
          ? String((options as Record<string, unknown>).__viewId ?? 'unnamed')
          : `view-${FakeWebContentsView.allWebContents.length}`
      this.webContents = createFakeWebContents(this.viewId)
      FakeWebContentsView.allWebContents.push(this.webContents)
      onConstruct?.(options as Record<string, unknown>, this.viewId, this.webContents)
    }

    setBounds(bounds: unknown) {
      this.bounds = bounds
      FakeWebContentsView.boundsHistory.push({ viewId: this.viewId, bounds })
    }

    setBorderRadius(radius: number) {
      FakeWebContentsView.radiusHistory.push({ viewId: this.viewId, radius })
      if (FakeWebContentsView.radiusFailuresRemaining > 0) {
        FakeWebContentsView.radiusFailuresRemaining -= 1
        // Electron's converter throws on a fractional radius; a fake that
        // never fails cannot cover the retry path.
        throw new Error('Error processing argument at index 0, conversion failure')
      }
    }

    setVisible(visible: boolean) {
      this.visible = visible
      FakeWebContentsView.visibleHistory.push({ viewId: this.viewId, visible })
    }
  }

  return {
    FakeWebContentsView,
    resetWebContentsIds: () => {
      nextWebContentsId = 1
    }
  }
}
