import { app, type WebContents, WebContentsView } from 'electron'
import path from 'path'

import { IPC_CHANNELS } from '../../../shared/constants/ipcChannels.js'
import type { ToastOverlayState } from '../../../shared/types/toastOverlay.js'
import { DEV_SERVER_URL, isDev } from '../../app/window/environment.js'
import { isAllowedMainFrameUrl } from '../../app/window/security.js'
import { getMainWindow } from '../../app/windowManager.js'
import { Logger } from '../../core/logger.js'
import { isAlive, views } from '../ai-view/aiViewState.js'
import {
  parseToastOverlayHeight,
  parseToastOverlayIntent,
  parseToastOverlayState
} from './toastOverlayContract.js'

/**
 * Native toast overlay.
 *
 * A managed `WebContentsView` composites above every DOM layer, so a toast
 * rendered in the main renderer is painted under an open AI/Drive page no matter
 * what z-index it uses. This module owns one transparent `WebContentsView` that
 * sits above the managed views and renders a *mirror* of the renderer toast
 * queue.
 *
 * Ownership rules:
 *
 * - The renderer store and HeroUI queue remain the only notification source.
 *   This process never adds, expires or otherwise owns a toast; it forwards a
 *   snapshot and relays the user's decision back.
 * - The overlay is sized to the measured stack, never to the window. An empty
 *   overlay is hidden, so a 420px strip of the AI page is not left unclickable.
 * - The view is raised after every managed-view attach. Attaching a new AI or
 *   Drive page adds it as the topmost child; without this the overlay would be
 *   buried by the next tab that opens.
 * - Hiding the overlay restores keyboard focus to the surface that had it
 *   before the user clicked a toast. Simply showing the overlay never focuses
 *   it, so a notification cannot steal focus from the AI page.
 */

const OVERLAY_CONTENT_WIDTH = 420
/**
 * The toast cards round their close button 4px outside the content box. Every
 * other transparent pixel in the native rectangle captures the mouse, so the
 * padding is deliberately the minimum that keeps that control clickable.
 */
const OVERLAY_HORIZONTAL_PADDING = 4
const OVERLAY_TOP = 12
const OVERLAY_BOTTOM_PADDING = 4
/**
 * Height used before the mirror reports its first measurement. Kept close to one
 * collapsed card (~61px) so the initial native rectangle is not a 360px
 * invisible click blocker; a taller first stack grows on the next frame.
 */
const OVERLAY_INITIAL_HEIGHT = 72
/** HeroUI exit animation is 200ms; anything longer is an empty click blocker. */
const OVERLAY_EXIT_GRACE_MS = 250
const PRELOAD_RELATIVE_PATH = '../../preload/index.js'

interface FocusedSurface {
  kind: 'main' | 'ai'
  viewId?: string
}

interface ToastOverlayEntry {
  view: WebContentsView
  webContents: WebContents
  loaded: boolean
  /** React has mounted, subscribed to state and confirmed it can paint. */
  ready: boolean
  disposers: Array<() => void>
  lastContentHeight: number
  appliedBounds: Electron.Rectangle | null
  visible: boolean
}

let entry: ToastOverlayEntry | null = null
let latestState: ToastOverlayState | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null
let lastFocusedSurface: FocusedSurface = { kind: 'main' }
/** Last readiness value sent to the main renderer, to avoid repeat IPC. */
let lastReadyNotice: boolean | null = null

function overlayUrl(): string {
  const url = new URL(DEV_SERVER_URL)
  url.searchParams.set('toastOverlay', '1')
  return url.toString()
}

function overlayHeight(): number {
  const window = getMainWindow()
  const windowHeight = window && !window.isDestroyed() ? window.getContentSize()[1] : 0
  const measured = entry?.lastContentHeight ?? 0
  const desired = measured > 0 ? measured + OVERLAY_BOTTOM_PADDING : OVERLAY_INITIAL_HEIGHT
  // Never let the overlay grow past the window: it is the topmost native child,
  // so an oversized rectangle would cover the AI page for no reason.
  const max = windowHeight > 0 ? Math.max(1, windowHeight - OVERLAY_TOP) : OVERLAY_INITIAL_HEIGHT
  return Math.min(max, Math.max(1, desired))
}

function applyOverlayBounds(visible: boolean): void {
  const window = getMainWindow()
  if (!entry) return
  if (!window || window.isDestroyed()) return

  const [windowWidth] = window.getContentSize()
  const width = Math.min(windowWidth, OVERLAY_CONTENT_WIDTH + OVERLAY_HORIZONTAL_PADDING * 2)
  const height = overlayHeight()
  const bounds = {
    x: Math.max(0, Math.round((windowWidth - width) / 2)),
    y: OVERLAY_TOP,
    width,
    height
  }
  const sameBounds =
    entry.appliedBounds !== null &&
    entry.appliedBounds.x === bounds.x &&
    entry.appliedBounds.y === bounds.y &&
    entry.appliedBounds.width === bounds.width &&
    entry.appliedBounds.height === bounds.height
  // A resize observer can re-fire after the view itself reflows the page. Do
  // not write identical bounds back to Electron on every frame.
  if (!sameBounds) {
    entry.view.setBounds(bounds)
    entry.appliedBounds = bounds
  }
  if (entry.visible !== visible) {
    entry.view.setVisible(visible)
    entry.visible = visible
  }
}

function sendToRenderer(channel: string, ...args: unknown[]): void {
  const window = getMainWindow()
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
  window.webContents.send(channel, ...args)
}

function restoreFocusIfOverlayHadIt(): void {
  if (!entry || entry.webContents.isDestroyed() || !entry.webContents.isFocused()) return

  const window = getMainWindow()
  if (!window || window.isDestroyed()) return

  if (lastFocusedSurface.kind === 'ai' && lastFocusedSurface.viewId) {
    const managed = getFocusedManagedView(lastFocusedSurface.viewId)
    if (managed && !managed.isDestroyed()) {
      managed.focus()
      return
    }
  }
  if (!window.webContents.isDestroyed()) window.webContents.focus()
}

/**
 * Looks up a managed AI/Drive view in the registry both modules already share.
 *
 * This is a pure map lookup on the state module (no lifecycle work), so it
 * cannot make the hide path depend on an async round trip.
 */
function getFocusedManagedView(viewId: string): WebContents | null {
  const managed = views.get(viewId)
  if (!managed || !isAlive(managed)) return null
  // A tab that was switched away, a hidden view, or one released by its host
  // (dialog/screenshot ownership) must not receive focus. `shown` is the value
  // Electron was actually given, not the host's intent.
  if (!managed.visible || !managed.shown || managed.hostToken === null) return null
  return managed.webContents
}

function hideOverlay(): void {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
  if (!entry) return
  try {
    restoreFocusIfOverlayHadIt()
    entry.view.setVisible(false)
    entry.visible = false
    // A hidden overlay cannot be hovered or focused; any pause it owned dies
    // with the presentation.
    sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, false)
  } catch (error) {
    Logger.warn('[ToastOverlay] Could not hide the overlay:', error)
  }
}

function scheduleHide(): void {
  if (hideTimer) clearTimeout(hideTimer)
  // Capture the instance: a timer from an old overlay must never hide the
  // replacement that was created while it was pending.
  const target = entry
  hideTimer = setTimeout(() => {
    hideTimer = null
    if (!target || entry !== target) return
    hideOverlay()
  }, OVERLAY_EXIT_GRACE_MS)
}

function showOverlay(): void {
  if (!entry || !entry.loaded || !entry.ready) return
  if (!latestState || latestState.toasts.length === 0) return
  applyOverlayBounds(true)
}

function publishState(): void {
  if (!entry || !entry.loaded || !latestState) return
  if (entry.webContents.isDestroyed()) return
  entry.webContents.send(IPC_CHANNELS.TOAST_OVERLAY_STATE, latestState)
}

function notifyReady(ready: boolean): void {
  if (lastReadyNotice === ready) return
  lastReadyNotice = ready
  sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_READY, ready)
}

function notifyUnavailable(): void {
  // The overlay may have been the source of a paused queue when it died. Clear
  // that before handing presentation back to the in-DOM stack.
  sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, false)
  notifyReady(false)
  sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_UNAVAILABLE)
}

function destroyEntry(notify: boolean): void {
  if (!entry) return
  const current = entry
  entry = null
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }

  for (const dispose of current.disposers) {
    try {
      dispose()
    } catch {
      // Teardown is best-effort; the window may already be gone.
    }
  }

  const window = getMainWindow()
  if (window && !window.isDestroyed()) {
    try {
      window.contentView.removeChildView(current.view)
    } catch (error) {
      Logger.warn('[ToastOverlay] removeChildView failed:', error)
    }
  }
  try {
    current.view.setVisible(false)
  } catch {
    // The view may already be detached.
  }
  if (!current.webContents.isDestroyed()) {
    try {
      current.webContents.close()
    } catch (error) {
      Logger.warn('[ToastOverlay] webContents.close() failed:', error)
    }
  }

  if (notify) notifyUnavailable()
}

function createEntry(): ToastOverlayEntry | null {
  const window = getMainWindow()
  if (!window || window.isDestroyed()) return null

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, PRELOAD_RELATIVE_PATH),
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      plugins: false
    }
  })
  const webContents = view.webContents

  // Every popup is refused. Navigation is allowed only inside the already
  // trusted local renderer (a same-origin dev/HMR reload); leaving that surface
  // is blocked instead of relying on the page never doing it.
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event, url) => {
    if (!isAllowedMainFrameUrl(url)) event.preventDefault()
  })

  const created: ToastOverlayEntry = {
    view,
    webContents,
    loaded: false,
    ready: false,
    disposers: [],
    lastContentHeight: 0,
    appliedBounds: null,
    visible: false
  }

  const onDidFinishLoad = () => {
    if (entry !== created) return
    created.loaded = true
    // The document is loaded, but React has not rendered or subscribed yet.
    // Publication is safe; visibility waits for the explicit readiness signal.
    publishState()
  }
  const onDidFailLoad = (
    _event: unknown,
    _errorCode: number,
    _errorDescription: string,
    _url: string,
    isMainFrame: boolean
  ) => {
    if (!isMainFrame || entry !== created) return
    Logger.warn('[ToastOverlay] The overlay page failed to load')
    destroyEntry(true)
  }
  const onDidStartNavigation = (
    _event: unknown,
    _url: string,
    isInPlace: boolean,
    isMainFrame: boolean
  ) => {
    if (!isMainFrame || isInPlace || entry !== created) return
    // A reload replaces the React tree that confirmed readiness. Hide the
    // native view and hand presentation back before the old document goes away.
    created.loaded = false
    created.ready = false
    created.appliedBounds = null
    try {
      created.view.setVisible(false)
      created.visible = false
    } catch {
      // Detached view: the destroy path will finish it.
    }
    notifyReady(false)
    sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, false)
  }
  const onRenderProcessGone = () => {
    if (entry !== created) return
    Logger.warn('[ToastOverlay] The overlay renderer is gone; falling back to the DOM stack')
    destroyEntry(true)
  }
  const onDestroyed = () => {
    if (entry !== created) return
    // `webContents.close()` inside `destroyEntry` is guarded for the already
    // destroyed case, so this still removes the native child and detaches the
    // listeners instead of leaving a dead view on the window.
    destroyEntry(true)
  }
  const onWindowClosed = () => {
    if (entry !== created) return
    destroyEntry(false)
  }
  const applyOnResize = () => {
    if (entry !== created) return
    applyOverlayBounds(entry.ready && Boolean(latestState?.toasts.length))
  }

  webContents.on('did-finish-load', onDidFinishLoad)
  webContents.on('did-fail-load', onDidFailLoad)
  webContents.on('did-start-navigation', onDidStartNavigation)
  webContents.on('render-process-gone', onRenderProcessGone)
  webContents.on('destroyed', onDestroyed)
  window.on('resize', applyOnResize)
  window.on('closed', onWindowClosed)

  created.disposers.push(
    () => webContents.removeListener('did-finish-load', onDidFinishLoad),
    () => webContents.removeListener('did-fail-load', onDidFailLoad),
    () => webContents.removeListener('did-start-navigation', onDidStartNavigation),
    () => webContents.removeListener('render-process-gone', onRenderProcessGone),
    () => webContents.removeListener('destroyed', onDestroyed),
    () => window.removeListener('resize', applyOnResize),
    () => window.removeListener('closed', onWindowClosed)
  )

  // Track the main surface so a toast click can hand keyboard focus back to the
  // renderer (or the AI page) that had it before the overlay took the click.
  const onMainFocus = () => noteFocusedSurface('main')
  window.webContents.on('focus', onMainFocus)
  created.disposers.push(() => window.webContents.removeListener('focus', onMainFocus))

  try {
    window.contentView.addChildView(view)
    view.setBackgroundColor('#00000000')
    const initialBounds = {
      x: 0,
      y: OVERLAY_TOP,
      width: OVERLAY_CONTENT_WIDTH,
      height: OVERLAY_INITIAL_HEIGHT
    }
    view.setBounds(initialBounds)
    created.appliedBounds = initialBounds
    view.setVisible(false)

    if (isDev) {
      void webContents.loadURL(overlayUrl()).catch((error: unknown) => {
        if (entry !== created) return
        Logger.warn('[ToastOverlay] Could not load the dev overlay page:', error)
        destroyEntry(true)
      })
    } else {
      void webContents
        .loadFile(path.join(app.getAppPath(), 'dist', 'index.html'), {
          query: { toastOverlay: '1' }
        })
        .catch((error: unknown) => {
          if (entry !== created) return
          Logger.warn('[ToastOverlay] Could not load the overlay page:', error)
          destroyEntry(true)
        })
    }
  } catch (error) {
    // Partial creation: detach everything this instance installed before the
    // failure so a retry cannot inherit a listener or an orphan native child.
    for (const dispose of created.disposers) {
      try {
        dispose()
      } catch {
        // Best-effort teardown.
      }
    }
    try {
      window.contentView.removeChildView(view)
    } catch {
      // The child may not have been attached.
    }
    try {
      if (!webContents.isDestroyed()) webContents.close()
    } catch {
      // Best-effort teardown.
    }
    throw error
  }

  return created
}

function ensureEntry(): ToastOverlayEntry | null {
  if (entry && !entry.webContents.isDestroyed()) return entry
  entry = null
  try {
    entry = createEntry()
  } catch (error) {
    // A failed native view creation must not take the main process (and with it
    // every AI view) down; the renderer falls back to the in-DOM toast stack.
    Logger.warn('[ToastOverlay] Could not create the overlay view:', error)
    entry = null
    notifyUnavailable()
  }
  return entry
}

/** Publishes the renderer's presentation snapshot; the store stays authoritative. */
export function syncToastOverlayState(rawState: unknown): boolean {
  const state = parseToastOverlayState(rawState)
  if (!state) return false
  const wasEmpty = !latestState || latestState.toasts.length === 0
  latestState = state

  if (state.toasts.length === 0) {
    // Creating the overlay on an empty snapshot is deliberate: the renderer
    // mounts at startup, so its readiness handshake and load complete before
    // the first user-visible toast arrives.
    const current = ensureEntry()
    if (current) {
      publishState()
      // A renderer reload starts with `overlayReady = false`; if the overlay
      // itself is still alive, tell the new renderer it can take ownership
      // again as soon as the fresh snapshot is mirrored.
      if (current.ready) notifyReady(true)
      // The overlay owns its exit animation; keep it visible just long enough
      // to finish, then leave the AI page fully clickable again.
      scheduleHide()
    }
    return true
  }

  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }

  const current = ensureEntry()
  if (!current) return false
  if (wasEmpty) {
    // Start from the small default while the new card enters. The mirror
    // reports the settled height on its next frame and the view resizes to the
    // stack; starting from a stale (possibly tiny) height clipped the card.
    current.lastContentHeight = 0
  }
  publishState()
  if (current.ready) notifyReady(true)
  showOverlay()
  return true
}

/** Applies the overlay's measured stack height. */
export function resizeToastOverlay(rawHeight: unknown): boolean {
  const height = parseToastOverlayHeight(rawHeight)
  if (height === null || !entry) return false
  // An empty measurement arrives while the last toast is animating out; the
  // empty snapshot already scheduled the hide.
  if (!latestState || latestState.toasts.length === 0) return false
  // A card mid-enter can report an almost-zero bottom before its height is
  // applied; keep the default until a real row is measurable.
  if (height < 24) return false
  if (height === entry.lastContentHeight) return false
  entry.lastContentHeight = height
  applyOverlayBounds(entry.ready)
  return true
}

/**
 * The overlay renderer confirms that React has mounted, subscribed and drawn the
 * snapshot it was handed. Only now may the native view take visual ownership
 * from the DOM stack.
 */
export function markToastOverlayReady(): boolean {
  if (!entry || !entry.loaded || entry.webContents.isDestroyed()) return false
  if (entry.ready) return true
  entry.ready = true
  publishState()
  showOverlay()
  // Sent after the state so the renderer switches ownership with content
  // already available in the native document.
  notifyReady(true)
  return true
}

/** Raises the overlay above the managed views after a new one is attached. */
export function raiseToastOverlay(): void {
  if (!entry) return
  const window = getMainWindow()
  if (!window || window.isDestroyed()) return
  try {
    window.contentView.addChildView(entry.view)
  } catch (error) {
    Logger.warn('[ToastOverlay] Could not raise the overlay:', error)
  }
}

/** The overlay asks for the current snapshot after it finishes mounting. */
export function requestToastOverlayState(): void {
  publishState()
}

/** Relays a user decision to the renderer that owns the store. */
export function forwardToastOverlayIntent(rawIntent: unknown): boolean {
  const intent = parseToastOverlayIntent(rawIntent)
  if (!intent) return false
  sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_INTENT, intent)
  return true
}

/** Relays hover/focus pause to the renderer queue, never to a second timer. */
export function forwardToastOverlayInteraction(paused: boolean): boolean {
  if (typeof paused !== 'boolean') return false
  sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, paused)
  return true
}

/** The overlay renderer, for the sender check on its fire-and-forget channels. */
export function getToastOverlayWebContents(): WebContents | null {
  if (!entry || entry.webContents.isDestroyed()) return null
  return entry.webContents
}

/** Remembers which surface had focus so hiding the overlay can give it back. */
export function noteFocusedSurface(kind: 'main' | 'ai', viewId?: string): void {
  lastFocusedSurface = kind === 'ai' && viewId ? { kind, viewId } : { kind: 'main' }
}

/**
 * A main-frame reload replaces the renderer that owns the store without running
 * a single cleanup. The overlay still shows the last mirrored stack, and the new
 * renderer starts from an empty store, so that stack would stay on top until the
 * next toast. Clearing it on the same signal that releases the managed hosts
 * keeps both native layers describing the renderer that actually exists.
 */
export function resetToastOverlayForRendererReload(): void {
  latestState = { toasts: [], language: 'en', theme: 'dark' }
  if (entry) {
    try {
      entry.view.setVisible(false)
      entry.visible = false
    } catch {
      // The native child may already be gone; the reload path will recreate it.
    }
  }
  // The overlay renderer survives a main-renderer reload, so its own readiness
  // is still valid. Only the newly loaded main renderer has to be told again;
  // clearing the dedupe lets the next sync repeat the true value.
  lastReadyNotice = null
  sendToRenderer(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, false)
  publishState()
  if (entry) scheduleHide()
}

export function disposeToastOverlay(): void {
  destroyEntry(false)
  latestState = null
  lastFocusedSurface = { kind: 'main' }
  lastReadyNotice = null
}
