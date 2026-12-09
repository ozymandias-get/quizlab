import { type BrowserWindow } from 'electron'

import { APP_CONFIG } from './constants.js'
import { isReloadShortcut } from './reloadShortcut.js'
import {
  DEV_SERVER_URL,
  isDev,
  MAIN_WINDOW_DID_FINISH_LOAD_REVEAL_DELAY_MS,
  MAIN_WINDOW_DOM_READY_REVEAL_DELAY_MS,
  MAIN_WINDOW_REVEAL_TIMEOUT_MS
} from './window/environment.js'
import { loadRenderer } from './window/rendererLoader.js'
import { hardenWindowWebContents } from './window/security.js'
import { setupSessions } from './window/sessions.js'
import { clampWindowStateToDisplay, loadWindowState, saveWindowState } from './window/state.js'
import { createMainBrowserWindow, resolveIconPath } from './window/windows.js'
import { configureWindowReveal } from './windowReveal.js'

let mainWindow: BrowserWindow | null = null

export function getMainWindow() {
  return mainWindow
}

export async function createWindow() {
  const windowState = await loadWindowState()
  windowState.width = Math.max(APP_CONFIG.WINDOW.MIN_WIDTH, windowState.width)
  windowState.height = Math.max(APP_CONFIG.WINDOW.MIN_HEIGHT, windowState.height)
  clampWindowStateToDisplay(windowState)

  const window = createMainBrowserWindow(windowState)
  mainWindow = window

  hardenWindowWebContents(window)

  // Must be armed before the first load: `loadFile`/`loadURL` resolve on
  // `did-finish-load`, so registering `dom-ready` / `did-finish-load` after
  // awaiting them misses the events they exist to observe and leaves a hidden
  // window waiting for the 10-second fallback timer.
  const clearRevealTimer = configureWindowReveal({
    window,
    iconPath: resolveIconPath(),
    isDev,
    devServerUrl: DEV_SERVER_URL,
    revealTimeoutMs: MAIN_WINDOW_REVEAL_TIMEOUT_MS,
    domReadyRevealDelayMs: MAIN_WINDOW_DOM_READY_REVEAL_DELAY_MS,
    didFinishLoadRevealDelayMs: MAIN_WINDOW_DID_FINISH_LOAD_REVEAL_DELAY_MS
  })

  // Drop the module-level reference as soon as the window goes away, including
  // when it closes while the renderer is still loading. Only a window that is
  // still the current main window may clear it (an old window's late `closed`
  // event must not detach a replacement created by `activate`).
  window.on('closed', () => {
    clearRevealTimer()
    if (mainWindow === window) mainWindow = null
  })

  try {
    await loadRenderer(window)
  } catch (error) {
    // Destroy the window so its `closed` handler clears `mainWindow`; the
    // startup error path can then quit without a window left behind.
    if (!window.isDestroyed()) window.destroy()
    throw error
  }

  // The window may have closed while the renderer was loading. Its `closed`
  // handler already cleared `mainWindow` and the reveal timer; do not install
  // lifecycle listeners on a dead window or hand it back to callers — the
  // macOS `activate` path calls show() on whatever createWindow returns.
  if (window.isDestroyed()) return null

  if (windowState.isMaximized && !window.isDestroyed()) {
    window.maximize()
  }

  // The final state write must finish before the window is destroyed: an
  // unawaited write can be cut short by a fast app quit, losing the last
  // bounds. The renderer's own pending writes are synchronous localStorage
  // writes flushed on `beforeunload`, which fires on the closing call below.
  let isCloseInProgress = false
  window.on('close', (event) => {
    if (isCloseInProgress) return
    isCloseInProgress = true
    event.preventDefault()
    void (async () => {
      await saveWindowState(window)
      if (!window.isDestroyed()) window.close()
    })()
  })
  window.webContents.on('before-input-event', (event, input) => {
    if (!isReloadShortcut(input)) return
    event.preventDefault()
    // A close that is already saving its state wins: reloading a window that
    // is about to close would only restart the renderer pointlessly.
    if (isCloseInProgress || window.isDestroyed()) return
    if (input.shift === true) window.webContents.reloadIgnoringCache()
    else window.webContents.reload()
  })

  setupSessions(getMainWindow)

  return window
}
