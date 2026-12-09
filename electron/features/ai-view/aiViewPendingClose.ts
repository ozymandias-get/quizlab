import type { WebContents } from 'electron'

import { Logger } from '../../core/logger.js'
import type { ManagedAiView } from './aiViewState.js'

/**
 * A close that was requested but has not produced `destroyed` yet.
 *
 * Electron's `close()` with the default options does not wait for
 * `beforeunload`, but the WebContents is not necessarily destroyed in the same
 * tick. A real Electron probe showed `isDestroyed()` still false immediately
 * and after a 0 ms timer; the `destroyed` event arrives later. Wiping the
 * partition before that event would let the still-live page write its session
 * back. The timeout only covers a close that never settles; it is not a retry
 * loop.
 */
export const PLATFORM_VIEW_CLOSE_TIMEOUT_MS = 1000

/**
 * A guest whose close was requested by the normal teardown path but has not
 * produced `destroyed` yet.
 *
 * `destroyEntry()` removes the view from `views` before it calls `close()`, so
 * a platform deletion that starts in that window cannot find it by scanning
 * the map. The record keeps the source identity and WebContents until the
 * real `destroyed` event arrives, which is what the deletion path has to await
 * before it wipes the partition.
 *
 * One record per WebContents, not per view id: the same id can be re-attached
 * to another platform while the old guest is still closing.
 */
interface PendingGuestClose {
  sourceKey: string
  webContents: WebContents
  destroyed: boolean
  closeFailed: boolean
  waiters: Set<(isDestroyed: boolean) => void>
}

const pendingGuestCloses = new Map<WebContents, PendingGuestClose>()

function settlePendingGuestClose(record: PendingGuestClose): void {
  if (record.destroyed) return
  record.destroyed = true
  pendingGuestCloses.delete(record.webContents)
  // A waiter removes itself from the set; deleting the current entry during
  // Set iteration is safe.
  for (const waiter of record.waiters) waiter(true)
  record.waiters.clear()
}

function trackPendingGuestClose(entry: ManagedAiView): PendingGuestClose {
  const existing = pendingGuestCloses.get(entry.webContents)
  if (existing) return existing

  const record: PendingGuestClose = {
    sourceKey: entry.sourceKey,
    webContents: entry.webContents,
    destroyed: entry.webContents.isDestroyed(),
    closeFailed: false,
    waiters: new Set()
  }

  if (!record.destroyed) {
    entry.webContents.once('destroyed', () => settlePendingGuestClose(record))
  }
  pendingGuestCloses.set(entry.webContents, record)
  return record
}

export function requestGuestClose(entry: ManagedAiView): void {
  const record = trackPendingGuestClose(entry)
  if (record.destroyed) return

  try {
    entry.webContents.close()
    record.closeFailed = false
  } catch (error) {
    record.closeFailed = true
    Logger.warn('[AiView] webContents.close() failed:', error)
  }
}

function waitForPendingGuestClose(record: PendingGuestClose): Promise<boolean> {
  if (record.destroyed) return Promise.resolve(true)
  if (record.closeFailed) return Promise.resolve(false)

  return new Promise((resolve) => {
    let isSettled = false
    let timeout: NodeJS.Timeout | null = null

    const finish = (isDestroyed: boolean) => {
      if (isSettled) return
      isSettled = true
      record.waiters.delete(finish)
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      resolve(isDestroyed)
    }

    record.waiters.add(finish)
    timeout = setTimeout(() => finish(false), PLATFORM_VIEW_CLOSE_TIMEOUT_MS)
  })
}

/**
 * Waits for every closing guest of one platform.
 *
 * The records are collected after the queued strict destroys have run, because
 * a normal destroy that was already ahead in the per-view queue creates its
 * pending-close record there. A failed close, or a close that does not settle
 * within the existing 1000 ms bound, keeps the record for a later retry and
 * makes the deletion fail instead of wiping a live session.
 */
export async function waitForPendingPlatformCloses(sourceKey: string): Promise<boolean> {
  const records: PendingGuestClose[] = []
  for (const record of pendingGuestCloses.values()) {
    if (record.sourceKey !== sourceKey) continue
    // A WebContents already destroyed is closed even when its event was
    // missed; settle removes the record and any waiter.
    if (record.webContents.isDestroyed()) {
      settlePendingGuestClose(record)
      continue
    }
    if (!record.destroyed) records.push(record)
  }
  if (records.length === 0) return true

  for (const record of records) {
    if (!record.closeFailed || record.destroyed) continue
    // The normal path already reported the close failure. Try once more here;
    // if it fails again the platform stays and the user can retry.
    try {
      record.webContents.close()
      record.closeFailed = false
    } catch (error) {
      record.closeFailed = true
      Logger.warn('[AiView] Retrying a pending platform close failed:', error)
    }
  }

  if (records.some((record) => record.closeFailed && !record.destroyed)) return false

  const results = await Promise.all(records.map((record) => waitForPendingGuestClose(record)))
  return results.every(Boolean)
}
