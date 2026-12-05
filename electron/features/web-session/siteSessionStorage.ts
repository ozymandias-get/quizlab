/**
 * Writes the allowlisted localStorage entries of a site into its partition.
 *
 * Electron has no direct API for writing DOM storage. The only safe path is a
 * hidden window that loads the site's own origin and sets the values through
 * the page's `localStorage` API. The window uses the same partition, security
 * policy and user agent as the visible AI views; it is destroyed as soon as the
 * write is done, and it is only opened for an explicit import round.
 *
 * Values never reach a log, a renderer message or the settings file. The caller
 * has already validated the keys against the site's allowlist; this module only
 * writes what it is given.
 */
import { BrowserWindow, session as electronSession } from 'electron'

import { applyRemoteContentSecurity } from '../../app/window/remoteContentSecurity.js'
import { setupAiSession } from '../../app/window/sessions.js'
import { Logger } from '../../core/logger.js'
import { CHROME_USER_AGENT } from '../ai/aiManager.js'

/** How long the hidden origin page gets to become scriptable. */
const LOAD_TIMEOUT_MS = 15_000

export interface SiteSessionStorageEntry {
  key: string
  value: string
}

export interface SiteSessionStorageImportResult {
  written: number
  failed: number
  error?: string
}

/**
 * The origin of a URL, or null when it is not an http(s) origin.
 *
 * Only the exact origin is written: localStorage is origin-scoped, and a
 * redirect to another host would put the values into the wrong store.
 */
function storageOriginOf(raw: string): string | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * Waits until the hidden page can run script.
 *
 * `loadURL` resolves on `did-finish-load`, which a site with a long-lived
 * connection can delay. `dom-ready` is enough for DOM storage and fires much
 * earlier.
 */
async function waitForDomReady(window: BrowserWindow, origin: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      window.webContents.removeListener('dom-ready', onReady)
      window.webContents.removeListener('did-fail-load', onFail)
      if (error) reject(error)
      else resolve()
    }
    const onReady = (): void => finish()
    const onFail = (
      _event: Electron.Event,
      code: number,
      description: string,
      _url: string,
      isMainFrame: boolean
    ): void => {
      if (isMainFrame) finish(new Error(`load_failed_${code}: ${description}`))
    }
    const timer = setTimeout(() => finish(new Error('load_timeout')), LOAD_TIMEOUT_MS)
    window.webContents.once('dom-ready', onReady)
    window.webContents.once('did-fail-load', onFail)
    void window.webContents.loadURL(origin).catch((error: unknown) => {
      // The did-fail-load listener reports the useful error; this catch only
      // keeps a rejected navigation from becoming an unhandled rejection.
      Logger.warn('[SiteSessionStorage] The storage window navigation failed:', error)
    })
  })
}

/**
 * The script that sets the entries through the native Storage prototype.
 *
 * Calling `Storage.prototype.setItem` avoids a page-level `localStorage.setItem`
 * override; the entries are JSON-serialized, so no site data is interpolated
 * into the script as code.
 */
function storageWriteScript(entries: readonly SiteSessionStorageEntry[]): string {
  return `(() => {
    const entries = ${JSON.stringify(entries)}
    const storage = window.localStorage
    const setItem = Storage.prototype.setItem
    let written = 0
    for (const entry of entries) {
      try {
        setItem.call(storage, entry.key, entry.value)
        written += 1
      } catch {}
    }
    return written
  })()`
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
  try {
    setupAiSession(partition)
    window = new BrowserWindow({
      show: false,
      skipTaskbar: true,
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
      throw new Error('window_destroyed')
    }
    if (storageOriginOf(window.webContents.getURL()) !== origin) {
      throw new Error('origin_changed')
    }

    const written = await window.webContents.executeJavaScript(storageWriteScript(entries), false)
    const count = typeof written === 'number' && Number.isFinite(written) ? written : 0
    await electronSession.fromPartition(partition).flushStorageData()
    return { written: count, failed: Math.max(0, entries.length - count) }
  } catch (error) {
    Logger.warn(
      `[SiteSessionStorage] The storage of "${origin}" could not be written: ` +
        `${error instanceof Error ? error.message : String(error)}`
    )
    return {
      written: 0,
      failed: entries.length,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    if (window && !window.isDestroyed()) {
      try {
        window.destroy()
      } catch {
        // The window is already gone; nothing else to release.
      }
    }
  }
}
