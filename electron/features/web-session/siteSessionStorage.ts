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
 * The write is best-effort atomic inside the isolated script: the current
 * values are snapshotted first, every value is read back after writing, and a
 * failure restores the snapshot. This is not a transaction across a renderer
 * crash, a timeout or a forced window close; when the script cannot report a
 * verified result, the caller marks the outcome uncertain instead of claiming
 * success or a clean rollback.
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
  /**
   * The process could not prove what the partition now holds.
   *
   * This is set when the write was interrupted (timeout, renderer crash,
   * window close, flush failure) or the script returned no readable result.
   * The caller must not present such an outcome as a clean failure or a clean
   * rollback.
   */
  uncertain?: boolean
  error?: string
}

/**
 * The origin of a URL, or null when it is not an https origin.
 *
 * Only https is accepted: the values are credentials, and loading the write
 * target over plain HTTP would let a network attacker serve the page that
 * receives them. Every built-in platform with storage keys is https.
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
    try {
      window.webContents.removeListener('will-navigate', guard)
    } catch {
      // A destroyed WebContents cannot be reached; the window is already gone.
    }
    try {
      window.webContents.removeListener('will-redirect', guard)
    } catch {
      // Same as above.
    }
  }
}

/**
 * Rejects the caller after a deadline; it does not cancel the underlying work.
 *
 * The caller destroys the hidden window to stop the renderer, but a timed-out
 * write may already have changed the partition. The caller marks that result
 * uncertain rather than reporting it as a clean failure.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, code: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let isSettled = false
    const timer = setTimeout(() => {
      if (isSettled) return
      isSettled = true
      reject(new Error(code))
    }, ms)
    promise.then(
      (value) => {
        if (isSettled) return
        isSettled = true
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        if (isSettled) return
        isSettled = true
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
    let isSettled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const removeListeners = (): void => {
      try {
        window.webContents.removeListener('dom-ready', handleReady)
      } catch {}
      try {
        window.webContents.removeListener('did-fail-load', handleFail)
      } catch {}
      try {
        window.webContents.removeListener('render-process-gone', handleGone)
      } catch {}
      try {
        window.webContents.removeListener('destroyed', handleDestroyed)
      } catch {}
    }
    const finish = (error?: Error): void => {
      if (isSettled) return
      isSettled = true
      if (timer) clearTimeout(timer)
      removeListeners()
      if (error) reject(error)
      else resolve()
    }
    const handleReady = (): void => finish()
    const handleFail = (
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
    const handleGone = (): void => finish(new Error('renderer_gone'))
    const handleDestroyed = (): void => finish(new Error('window_closed'))

    timer = setTimeout(() => finish(new Error('load_timeout')), LOAD_TIMEOUT_MS)
    window.webContents.once('dom-ready', handleReady)
    window.webContents.on('did-fail-load', handleFail)
    window.webContents.once('render-process-gone', handleGone)
    window.webContents.once('destroyed', handleDestroyed)
    void window.webContents.loadURL(origin).catch(() => finish(new Error('load_failed')))
  })
}

/**
 * The script that sets the entries in the isolated world.
 *
 * It snapshots the previous values, writes the new ones, reads them back, and
 * restores the snapshot on any failure. The page cannot replace the isolated
 * world's `Storage` prototype, so the prototype calls are the native ones.
 *
 * `changed` says whether any write may have reached the store. The caller uses
 * it to tell a clean failure (nothing changed) from an uncertain one (a
 * rollback may not have run, or may not have been verified).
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
      return {
        written: 0,
        failed: entries.length,
        changed: false,
        rolledBack: false,
        rollbackFailed: false,
        error: 'write_failed'
      }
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
      return { written, failed: 0, changed: true, rolledBack: false, rollbackFailed: false }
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
    if (!rollbackFailed) {
      try {
        rollbackFailed = !snapshot.every(
          (item) => getItem.call(storage, item.key) === item.value
        )
      } catch {
        rollbackFailed = true
      }
    }
    return {
      written: 0,
      failed: entries.length,
      changed: written > 0,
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
  let hasWriteStarted = false
  try {
    setupAiSession(partition)
    window = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      // A child of a visible app window dies with it. Without this, a hidden
      // window still loading would keep `window-all-closed` from firing and
      // delay the app quit until the load timeout.
      parent: parentWindow(),
      // SECURITY: this literal stays inline (not the shared
      // RESTRICTED_WEB_PREFERENCES spread) so the static Electronegativity
      // gate can verify context isolation on the one window that loads an
      // untrusted origin. Keep the values in sync with webPreferences.ts.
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

    hasWriteStarted = true
    const raw = await withTimeout(
      window.webContents.executeJavaScriptInIsolatedWorld(STORAGE_WORLD_ID, [
        { code: storageWriteScript(entries) }
      ]),
      WRITE_TIMEOUT_MS,
      'write_timeout'
    )
    const result = Array.isArray(raw) ? raw[raw.length - 1] : raw
    const isReadable = result !== null && typeof result === 'object'
    const written =
      isReadable && Number.isFinite(result.written)
        ? Math.max(0, Math.min(entries.length, Number(result.written)))
        : 0
    const hasChanged = isReadable ? result.changed === true : written > 0
    const isRolledBack = isReadable && result.rolledBack === true
    const hasRollbackFailed = isReadable && result.rollbackFailed === true
    const scriptError = isReadable && typeof result.error === 'string' ? result.error : undefined
    // The isolated script owns this code; anything else is treated as the
    // generic write failure so a page cannot invent a code of its own.
    const safeScriptError = scriptError === 'write_failed' ? 'write_failed' : undefined
    const isWriteConfirmed = written === entries.length && safeScriptError === undefined
    // A rollback that the script verified is a clean failure. Anything that
    // changed the store without a verified rollback is uncertain.
    const isUncertain = !isReadable || (hasChanged && !isRolledBack && !isWriteConfirmed)

    let hasFlushFailed = false
    try {
      await electronSession.fromPartition(partition).flushStorageData()
    } catch {
      hasFlushFailed = true
    }

    if (hasFlushFailed) {
      return {
        written,
        failed: Math.max(0, entries.length - written),
        uncertain: true,
        error: 'storage_write_failed'
      }
    }

    return {
      written,
      failed: Math.max(0, entries.length - written),
      ...(isRolledBack ? { rolledBack: isRolledBack } : {}),
      ...(hasRollbackFailed ? { rollbackFailed: hasRollbackFailed } : {}),
      ...(isUncertain ? { uncertain: isUncertain } : {}),
      ...(!isWriteConfirmed ? { error: safeScriptError ?? 'write_failed' } : {})
    }
  } catch (error) {
    const code = safeErrorCode(error)
    Logger.warn(`[SiteSessionStorage] The storage of "${origin}" could not be written (${code}).`)
    const isUncertain =
      hasWriteStarted &&
      (code === 'write_timeout' ||
        code === 'renderer_gone' ||
        code === 'window_closed' ||
        code === 'storage_write_failed')
    return {
      written: 0,
      failed: entries.length,
      ...(isUncertain ? { uncertain: true } : {}),
      error: code
    }
  } finally {
    try {
      removeNavigationGuard()
    } catch {
      // A cleanup failure must not skip the window teardown below.
    }
    if (window) {
      try {
        if (!window.isDestroyed()) window.destroy()
      } catch {
        // The window is already gone; nothing else to release.
      }
    }
  }
}
