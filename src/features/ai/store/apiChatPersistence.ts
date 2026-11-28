import { queryClient } from '@app/providers/queryClient'
import { TOAST_DURATION } from '@shared/constants/appConstants'
import {
  LOCAL_STORAGE_SYNC_EVENT,
  type LocalStorageChangeDetail,
  writeStorageItem
} from '@shared/hooks/localStorageUtils'
import { getElectronApi } from '@shared/lib/electronApi'
import { Logger } from '@shared/lib/logger'
import { QUERY_KEYS } from '@shared/query/queryKeys'
import { useToastStore } from '@shared/stores/toastStore'

import i18next from 'i18next'

import {
  addSessionDeletionMarks,
  type SessionDeletionMarks,
  subscribeToDeletionMarks,
  takeSessionDeletionMarks
} from './apiChatDeletionMarks'
import {
  notifyIndexedDbSessionsChanged,
  readSessionsFromIndexedDb,
  subscribeToIndexedDbSessionChanges,
  updateSessionsInIndexedDb
} from './apiChatIndexedDb'
import { mergeSessionLists, mergeSessionsWithStored } from './apiChatSessionMerge'
import {
  clearStorageModeMarker,
  getStoredSnapshot,
  isChatSession,
  isIndexedDbAuthoritative,
  isIndexedDbSourceMarked,
  loadSessionsFromStorage,
  loadSessionsFromStorageAsync,
  LOCAL_STORAGE_KEY,
  markIndexedDbAuthoritative,
  readStoredSessions,
  setIndexedDbAuthoritative,
  setStoredSnapshot
} from './apiChatSessionStorage'
import type { ChatSession } from './apiChatSessionUtils'

export { loadSessionsFromStorage, loadSessionsFromStorageAsync, LOCAL_STORAGE_KEY }
export type { SessionDeletionMarks }

const SESSION_SAVE_DEBOUNCE_MS = 300

let isInternalWrite = false
/** Which renderer tab this module lives in, for BroadcastChannel filtering. */
const persistenceTabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

// Surface storage failures exactly once per failure streak so a full quota
// does not spam the user, and reset as soon as a save succeeds again.
let storageFailureNotified = false

function isQuotaExceededError(e: unknown): boolean {
  return (
    e instanceof DOMException &&
    (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  )
}

function notifyStorageFailure(error: unknown): void {
  if (storageFailureNotified) return
  storageFailureNotified = true
  try {
    const message =
      error !== null && isQuotaExceededError(error)
        ? i18next.t('api_chat_storage_quota_error')
        : i18next.t('api_chat_storage_write_error', { error: String(error) })
    useToastStore
      .getState()
      .showWarning(
        message,
        i18next.t('api_chat_storage_error_title'),
        undefined,
        TOAST_DURATION.LONG
      )
  } catch {
    // Toasting must never break persistence itself.
  }
}

/**
 * Merges against the store as it is inside the IndexedDB transaction.
 *
 * `fallbackStored` only matters when the overflow store is still empty (for
 * example the very first quota fallback): the merge then keeps the local copy
 * it is replacing instead of trusting one window's snapshot.
 */
async function writeSessionsThroughIndexedDb(
  sessions: ChatSession[],
  deletions: SessionDeletionMarks | undefined,
  fallbackStored: ChatSession[]
): Promise<boolean> {
  const written = await updateSessionsInIndexedDb((stored) =>
    mergeSessionLists(sessions, stored.length > 0 ? stored : fallbackStored, deletions)
  )
  if (written === null) return false
  markIndexedDbAuthoritative()
  setStoredSnapshot(null, written)
  storageFailureNotified = false
  notifyIndexedDbSessionsChanged(persistenceTabId)
  try {
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.AI.SESSIONS })
  } catch {}
  return true
}

async function saveSessionsToStorage(
  sessions: ChatSession[],
  deletions?: SessionDeletionMarks
): Promise<boolean> {
  // The marker is shared by every renderer. Re-reading it before the save
  // keeps this tab from writing one source while another tab has just switched
  // to the other one.
  setIndexedDbAuthoritative(isIndexedDbSourceMarked())

  // Once the quota forced the sessions into IndexedDB, keep writing there.
  // Falling back to localStorage on every save would only throw again.
  if (isIndexedDbAuthoritative()) {
    if (await writeSessionsThroughIndexedDb(sessions, deletions, [...getStoredSnapshot()])) {
      return true
    }
    setIndexedDbAuthoritative(false)
    clearStorageModeMarker()
  }

  const merged = mergeSessionsWithStored(sessions, deletions)
  const serialized = JSON.stringify(merged)
  // writeStorageItem keeps the raw failure cause so quota errors can be
  // reported with a dedicated message (see notifyStorageFailure).
  isInternalWrite = true
  let result: ReturnType<typeof writeStorageItem>
  try {
    result = writeStorageItem(LOCAL_STORAGE_KEY, serialized)
  } finally {
    isInternalWrite = false
  }
  if (!result.ok) {
    if (
      isQuotaExceededError(result.error) &&
      (await writeSessionsThroughIndexedDb(sessions, deletions, readStoredSessions()))
    ) {
      // The transcript is safe in IndexedDB. Removing the localStorage key is
      // what tells the next start that the local copy is gone and the
      // overflow store has to be read.
      setIndexedDbAuthoritative(true)
      try {
        localStorage.removeItem(LOCAL_STORAGE_KEY)
      } catch {}
      Logger.warn(
        '[ChatPersistence] localStorage quota exceeded; api chat sessions moved to IndexedDB'
      )
      return true
    }

    Logger.error('[ChatPersistence] Failed to save api chat sessions', result.error ?? undefined)
    notifyStorageFailure(result.error)
    return false
  }
  setIndexedDbAuthoritative(false)
  clearStorageModeMarker()
  setStoredSnapshot(serialized, merged)
  storageFailureNotified = false
  // Single source of truth: invalidate the sessions query so any stale
  // in-memory copy (e.g. an open composer holding an old list) is refetched
  // from the freshly written storage value instead of overwriting it.
  try {
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.AI.SESSIONS })
  } catch {}
  return true
}

function handleExternalSessionsChange(): void {
  try {
    queryClient.invalidateQueries({ queryKey: QUERY_KEYS.AI.SESSIONS })
  } catch {}
}

// Cross-tab + same-tab external mutations must refresh the query cache.
// Installed once at module load; safe in non-browser (SSR/test) environments.
if (typeof window !== 'undefined') {
  try {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === LOCAL_STORAGE_KEY) handleExternalSessionsChange()
    }
    const handleLocalSync = (e: Event) => {
      if (isInternalWrite) return
      const detail = (e as CustomEvent<LocalStorageChangeDetail>).detail
      if (detail?.key === LOCAL_STORAGE_KEY) handleExternalSessionsChange()
    }
    window.addEventListener('storage', handleStorage)
    window.addEventListener(LOCAL_STORAGE_SYNC_EVENT, handleLocalSync as EventListener)
  } catch {}

  // IndexedDB writes do not produce a `storage` event. BroadcastChannel
  // restores the cross-tab refresh once the quota fallback is active.
  try {
    subscribeToIndexedDbSessionChanges((source) => {
      if (source === persistenceTabId) return
      if (!isIndexedDbAuthoritative()) {
        handleExternalSessionsChange()
        return
      }
      // Invalidate only after the new snapshot is in memory: querying first
      // lets the UI reread the stale snapshot while it is still the old one.
      void readSessionsFromIndexedDb()
        .then((stored) => {
          if (stored === null) return
          setStoredSnapshot(null, stored.filter(isChatSession))
          handleExternalSessionsChange()
        })
        .catch(() => handleExternalSessionsChange())
    })
  } catch {}

  // A tombstone write that failed still has to reach tabs that hold the old
  // transcript. The receiving tab applies the marks and retries the durable
  // ledger itself.
  try {
    subscribeToDeletionMarks((marks) => addSessionDeletionMarks(marks, false))
  } catch {}
}

let pendingSaveSessions: ChatSession[] | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Saves that have started and not finished yet.
 *
 * The debounce timer is not the only writer: a previous debounce tick may
 * still be inside IndexedDB when the app closes. The shutdown flush has to
 * wait for those promises too, not only for the not-yet-started batch.
 */
const inFlightSaves = new Set<Promise<boolean>>()

function startSave(sessions: ChatSession[], deletions: SessionDeletionMarks): Promise<boolean> {
  const tracked = saveSessionsToStorage(sessions, deletions)
    .then((saved) => {
      if (!saved) {
        // Keep the tombstones for the next write: a failed save must not let
        // the old transcript win once storage has room again.
        addSessionDeletionMarks(deletions)
      }
      return saved
    })
    .finally(() => {
      inFlightSaves.delete(tracked)
    })
  inFlightSaves.add(tracked)
  return tracked
}

export function scheduleSaveSessions(sessions: ChatSession[], deletions?: SessionDeletionMarks) {
  addSessionDeletionMarks(deletions)
  pendingSaveSessions = sessions
  if (saveTimer !== null) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    if (pendingSaveSessions !== null) {
      const pending = pendingSaveSessions
      pendingSaveSessions = null
      const deletions = takeSessionDeletionMarks()
      // The non-IndexedDB path writes localStorage before its first await, so
      // a test or a shutdown sees the value synchronously; the IndexedDB
      // fallback simply finishes a moment later. Tracked so a shutdown can
      // wait for it.
      void startSave(pending, deletions)
    }
  }, SESSION_SAVE_DEBOUNCE_MS)
}

/**
 * Writes any debounced-but-not-yet-persisted session state.
 * Called on `beforeunload` so a message sent right before the app quits is
 * not lost to the save debounce window.
 */
export async function flushPendingSessions(): Promise<boolean> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (pendingSaveSessions !== null) {
    const sessions = pendingSaveSessions
    pendingSaveSessions = null
    void startSave(sessions, takeSessionDeletionMarks())
  }

  // A save started by an earlier timer tick may still be writing IndexedDB.
  // Wait until the set drains, including writes that were queued while we
  // were waiting, and report whether every write reached storage.
  let saved = true
  while (inFlightSaves.size > 0) {
    const results = await Promise.allSettled(inFlightSaves)
    for (const result of results) {
      if (result.status === 'rejected' || result.value === false) saved = false
    }
  }
  return saved
}

if (typeof window !== 'undefined') {
  try {
    window.addEventListener('beforeunload', () => {
      void flushPendingSessions()
    })

    // The main process waits for this answer on window close and app quit:
    // beforeunload cannot await the IndexedDB write.
    const api = getElectronApi()
    api?.onAppFlushPending?.((requestId) => {
      void flushPendingSessions()
        .then((saved) => api.notifyAppFlushComplete(saved, requestId))
        .catch(() => api.notifyAppFlushComplete(false, requestId))
    })
  } catch {}
}
