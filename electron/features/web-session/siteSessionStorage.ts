/**
 * Writes the allowlisted localStorage entries of a site into its partition.
 *
 * Electron has no direct API for writing DOM storage. The only safe path is a
 * hidden window that loads the site's own origin and sets the values through
 * the page's `localStorage` API. The window uses the same partition, security
 * policy and user agent as the visible AI views; it is destroyed as soon as the
 * write is done, and it is only opened for an explicit import round.
 *
 * The write runs in an isolated JavaScript world, not the page's main world:
 * the page can replace its own prototypes and globals, but it cannot reach the
 * isolated world's `Storage` prototype. The origin is locked while the window
 * exists, so a navigation or redirect cannot move the write to another origin
 * between the check and the script.
 *
 * The write is all-or-nothing: the current values are snapshotted first, every
 * value is read back after writing, and a failure restores the snapshot. A
 * partial token set must not be left behind as if it were a valid session.
 *
 * Values never reach a log, a renderer message or the settings file. Errors are
 * reduced to safe codes; raw page or navigation errors are not logged.
 */
import { BrowserWindow, session as electronSession } from 'electron'

import { applyRemoteContentSecurity } from '../../app/window/remoteContentSecurity.js'
import { setupAiSession } from '../../app/window/sessions.js'
import { Logger } from '../../core/logger.js'
import { CHROME_USER_AGENT } from '../ai/aiManager.js'

/** How long the hidden origin page gets to become scriptable. */
const LOAD_TIMEOUT_MS = 15_000
/** How long the isolated-world write and read-back may take. */
const WRITE_TIMEOUT_MS = 5_000
/** The isolated world is separate from the page's main world and its globals. */
const STORAGE_WORLD_ID = 999

export interface SiteSessionStorageEntry {
  key: string
  value: string
}

export interface SiteSessionStorageImportResult {
  written: number
  failed: number
  rolledBack?: boolean
  rollbackFailed?: boolean
  error?: string
}

/**
 * The origin of a URL, or null when it is not an https origin.
 *
 * Only https is accepted: the values are credentials, and loading the write
 * target over plain HTTP would let a network attacker serve the page that
 * receives them. Built-in sites and custom sites with storage keys are https.
 */
function storageOriginOf(raw: string): string | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * A visible app window to parent the hidden write window to.
 *
 * A child window is destroyed with its parent, so an app quit does not wait
 * for a hidden load to time out. The focused window is preferred; when the app
 * is in the background, the first visible window is the main one. If none is
 * available (shutdown, tests), the write window stays unparented and the
 * timeout still bounds its life.
 */
function parentWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed()) return focused
  return BrowserWindow.getAllWindows().find(
    (candidate) => !candidate.isDestroyed() && candidate.isVisible()
  )
}

/**
 * Locks the window's main frame to one origin.
 *
 * The initial load and same-origin navigations are allowed. Every navigation
 * or redirect whose origin differs is cancelled, so the origin check before
 * the write cannot be invalidated by a page-initiated navigation.
 */
function installNavigationGuard(window: BrowserWindow, origin: string): () => void {
  const guard = (event: Electron.Event, url: string): void => {
    if (storageOriginOf(url) !== origin) event.preventDefault()
  }
  window.webContents.on('will-navigate', guard)
  window.webContents.on('will-redirect', guard)
  return () => {
    window.webContents.removeListener('will-navigate', guard)
    window.webContents.removeListener('will-redirect', guard)
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, code: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error(code))
    }, ms)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * Waits until the hidden page can run script.
 *
 * `loadURL` resolves on `did-finish-load`, which a site with a long-lived
 * connection can delay. `dom-ready` is enough for DOM storage and fires much
 * earlier. Every exit path (ready, main-frame failure, renderer crash, window
 * teardown, navigation rejection, timeout) settles the promise and removes its
 * listeners.
 */
async function waitForDomReady(window: BrowserWindow, origin: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const removeListeners = (): void => {
      window.webContents.removeListener('dom-ready', onReady)
      window.webContents.removeListener('did-fail-load', onFail)
      window.webContents.removeListener('render-process-gone', onGone)
      window.webContents.removeListener('destroyed', onDestroyed)
    }
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      removeListeners()
      if (error) reject(error)
      else resolve()
    }
    const onReady = (): void => finish()
    const onFail = (
      _event: Electron.Event,
      _code: number,
      _description: string,
      _url: string,
      isMainFrame: boolean
    ): void => {
      // `on`, not `once`: a failed subframe must not consume the listener that
      // still has to catch a later main-frame failure.
      if (isMainFrame) finish(new Error('load_failed'))
    }
    const onGone = (): void => finish(new Error('renderer_gone'))
    const onDestroyed = (): void => finish(new Error('window_closed'))

    timer = setTimeout(() => finish(new Error('load_timeout')), LOAD_TIMEOUT_MS)
    window.webContents.once('dom-ready', onReady)
    window.webContents.on('did-fail-load', onFail)
    window.webContents.once('render-process-gone', onGone)
    window.webContents.once('destroyed', onDestroyed)
    void window.webContents.loadURL(origin).catch(() => finish(new Error('load_failed')))
  })
}

/**
 * The script that sets the entries in the isolated world.
 *
 * It snapshots the previous values, writes the new ones, reads them back, and
 * restores the snapshot on any failure. The page cannot replace the isolated
 * world's `Storage` prototype, so the prototype calls are the native ones.
 */
function storageWriteScript(entries: readonly SiteSessionStorageEntry[]): string {
  return `(() => {
    const entries = ${JSON.stringify(entries)}
    const storage = window.localStorage
    const getItem = Storage.prototype.getItem
    const setItem = Storage.prototype.setItem
    const removeItem = Storage.prototype.removeItem
    let snapshot
    try {
      snapshot = entries.map((entry) => ({
        key: entry.key,
        value: getItem.call(storage, entry.key)
      }))
    } catch {
      return { written: 0, failed: entries.length, rolledBack: false, rollbackFailed: false, error: 'write_failed' }
    }
    let written = 0
    let failed = false
    for (const entry of entries) {
      try {
        setItem.call(storage, entry.key, entry.value)
        written += 1
      } catch {
        failed = true
        break
      }
    }
    if (!failed) {
      try {
        failed = !entries.every((entry) => getItem.call(storage, entry.key) === entry.value)
      } catch {
        failed = true
      }
    }
    if (!failed) {
      return { written, failed: 0, rolledBack: false, rollbackFailed: false }
    }
    let rollbackFailed = false
    for (const item of snapshot) {
      try {
        if (item.value === null) removeItem.call(storage, item.key)
        else setItem.call(storage, item.key, item.value)
      } catch {
        rollbackFailed = true
      }
    }
    return {
      written: 0,
      failed: entries.length,
      rolledBack: !rollbackFailed,
      rollbackFailed,
      error: 'write_failed'
    }
  })()`
}

/** Reduces an internal failure to a safe code that carries no page data. */
function safeErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  switch (message) {
    case 'origin_changed':
    case 'load_timeout':
    case 'write_timeout':
    case 'window_closed':
    case 'renderer_gone':
      return message
    default:
      return message.startsWith('load_failed') ? 'load_failed' : 'storage_write_failed'
  }
}

export async function importSiteSessionStorage(
  partition: string,
  rawOrigin: string,
  entries: readonly SiteSessionStorageEntry[]
): Promise<SiteSessionStorageImportResult> {
  if (entries.length === 0) return { written: 0, failed: 0 }

  const origin = storageOriginOf(rawOrigin)
  if (!origin) return { written: 0, failed: entries.length, error: 'invalid_origin' }

  let window: BrowserWindow | null = null
  let removeNavigationGuard = (): void => {}
  try {
    setupAiSession(partition)
    window = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      // A child of a visible app window dies with it. Without this, a hidden
      // window still loading would keep `window-all-closed` from firing and
      // delay the app quit until the load timeout.
      parent: parentWindow(),
      webPreferences: {
        partition,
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
    removeNavigationGuard = installNavigationGuard(window, origin)
    applyRemoteContentSecurity({ webContents: window.webContents, partition })
    if (CHROME_USER_AGENT) window.webContents.setUserAgent(CHROME_USER_AGENT)
    try {
      window.webContents.setAudioMuted(true)
    } catch {
      // Older Electron builds may not expose muting; the window is hidden and
      // destroyed as soon as the write finishes.
    }

    await waitForDomReady(window, origin)
    if (window.webContents.isDestroyed()) {
      throw new Error('window_closed')
    }
    if (storageOriginOf(window.webContents.getURL()) !== origin) {
      throw new Error('origin_changed')
    }

    const raw = await withTimeout(
      window.webContents.executeJavaScriptInIsolatedWorld(STORAGE_WORLD_ID, [
        { code: storageWriteScript(entries) }
      ]),
      WRITE_TIMEOUT_MS,
      'write_timeout'
    )
    const result = Array.isArray(raw) ? raw[raw.length - 1] : raw
    const written =
      result && typeof result === 'object' && Number.isFinite(result.written)
        ? Math.max(0, Math.min(entries.length, Number(result.written)))
        : 0
    const rolledBack = result && typeof result === 'object' && result.rolledBack === true
    const rollbackFailed = result && typeof result === 'object' && result.rollbackFailed === true
    const error =
      result && typeof result === 'object' && typeof result.error === 'string'
        ? result.error
        : written === entries.length
          ? undefined
          : 'write_failed'

    await electronSession.fromPartition(partition).flushStorageData()
    return {
      written,
      failed: Math.max(0, entries.length - written),
      rolledBack,
      rollbackFailed,
      ...(error ? { error } : {})
    }
  } catch (error) {
    const code = safeErrorCode(error)
    Logger.warn(`[SiteSessionStorage] The storage of "${origin}" could not be written (${code}).`)
    return { written: 0, failed: entries.length, error: code }
  } finally {
    removeNavigationGuard()
    if (window && !window.isDestroyed()) {
      try {
        window.destroy()
      } catch {
        // The window is already gone; nothing else to release.
      }
    }
  }
}
