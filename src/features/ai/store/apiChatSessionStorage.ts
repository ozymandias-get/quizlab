/**
 * Local, synchronous session storage for the AI chat.
 *
 * Holds the localStorage read path, the storage mode marker that records when
 * IndexedDB is authoritative, and the in-memory snapshot shared by the loaders
 * and the save path. The write orchestration (merge, quota fallback, debounce)
 * lives in `apiChatPersistence`.
 */

import { STORAGE_KEYS } from '@shared/constants/storageKeys'
import { getStorageItem } from '@shared/hooks/localStorageUtils'
import { Logger } from '@shared/lib/logger'

import { readSessionsFromIndexedDb } from './apiChatIndexedDb'
import type { ChatSession } from './apiChatSessionUtils'

export const LOCAL_STORAGE_KEY = STORAGE_KEYS.API_CHAT_SESSIONS

export function isChatSession(value: unknown): value is ChatSession {
  if (typeof value !== 'object' || value === null) return false
  const session = value as Record<string, unknown>
  return (
    typeof session.id === 'string' &&
    typeof session.title === 'string' &&
    Array.isArray(session.messages) &&
    typeof session.createdAt === 'number' &&
    typeof session.updatedAt === 'number'
  )
}

let lastRawData: string | null = null
let lastParsedSessions: ChatSession[] = []
/** Whether the localStorage quota forced the sessions into IndexedDB. */
let indexedDbAuthoritative = false

/** The in-memory view of what the local sessions key currently holds. */
export function getStoredSnapshot(): ChatSession[] {
  return lastParsedSessions
}

/** Records the raw value and the parsed sessions the cache now describes. */
export function setStoredSnapshot(raw: string | null, sessions: ChatSession[]): void {
  lastRawData = raw
  lastParsedSessions = sessions
}

/** Whether the sessions are currently read from / written to IndexedDB. */
export function isIndexedDbAuthoritative(): boolean {
  return indexedDbAuthoritative
}

export function setIndexedDbAuthoritative(value: boolean): void {
  indexedDbAuthoritative = value
}

/**
 * Durable source-of-truth marker for the sessions store.
 *
 * The localStorage key is normally removed after a successful IndexedDB move.
 * If that removal fails, the stale local array would win on the next start and
 * the sessions written to IndexedDB would look lost. The marker says which
 * store is authoritative independently of whether the old key could be
 * removed.
 */
const STORAGE_MODE_KEY = 'quizlab_api_chat_storage_mode_v1'
const STORAGE_MODE_INDEXEDDB = 'indexeddb'
/**
 * Fallback marker written into the sessions key itself.
 *
 * A quota error can reject the tiny mode key while the large stale transcript
 * is still there. Replacing that transcript with this small object frees the
 * space and leaves a marker the loader can recognise, without ever exposing it
 * as a session.
 */
const SESSIONS_MODE_SENTINEL = '{"__quizlab_storage_mode__":"indexeddb"}'

export function markIndexedDbAuthoritative(): void {
  try {
    localStorage.setItem(STORAGE_MODE_KEY, STORAGE_MODE_INDEXEDDB)
    return
  } catch {}

  // The dedicated marker could not be written. The sessions key is about to be
  // removed anyway; replacing its stale contents with a small sentinel is the
  // fallback that still identifies IndexedDB as the source on the next start.
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, SESSIONS_MODE_SENTINEL)
  } catch {}
}

export function clearStorageModeMarker(): void {
  try {
    localStorage.removeItem(STORAGE_MODE_KEY)
  } catch {}
}

/** Whether the shared marker currently names IndexedDB as the source. */
export function isIndexedDbSourceMarked(): boolean {
  return (
    getStorageItem(STORAGE_MODE_KEY) === STORAGE_MODE_INDEXEDDB ||
    getStorageItem(LOCAL_STORAGE_KEY) === SESSIONS_MODE_SENTINEL
  )
}

export function loadSessionsFromStorage(): ChatSession[] {
  try {
    const data = getStorageItem(LOCAL_STORAGE_KEY)
    if (!data) {
      lastRawData = null
      lastParsedSessions = []
      return []
    }
    if (data === lastRawData) {
      // A copy, not the cached array: callers receive this list and may sort
      // or otherwise reshape it, and the cache has to keep describing what is
      // actually in storage.
      return [...lastParsedSessions]
    }
    const parsed: unknown = JSON.parse(data)
    if (!Array.isArray(parsed)) return []
    const sessions = parsed.filter(isChatSession)
    lastRawData = data
    lastParsedSessions = sessions
    return sessions
  } catch (e) {
    Logger.error('[ChatPersistence] Failed to load api chat sessions', e)
    return []
  }
}

/**
 * Loads the sessions, falling back to the IndexedDB overflow store.
 *
 * A missing or unreadable localStorage value is the signal that the previous
 * write did not fit (the quota path removes the key after a successful
 * IndexedDB write). A valid local value — including `[]` — stays authoritative.
 */
export async function loadSessionsFromStorageAsync(): Promise<ChatSession[]> {
  // The marker, not the presence of the localStorage key, decides the source.
  // A failed removal after the IndexedDB move leaves a stale local array whose
  // value must not beat the newer overflow store.
  if (isIndexedDbSourceMarked()) {
    const stored = await readSessionsFromIndexedDb()
    if (stored !== null) {
      const sessions = stored.filter(isChatSession)
      indexedDbAuthoritative = true
      lastRawData = null
      lastParsedSessions = sessions
      // Try again to drop the stale local copy. If removal still fails, the
      // marker keeps the next start on IndexedDB.
      try {
        localStorage.removeItem(LOCAL_STORAGE_KEY)
      } catch {}
      return [...sessions]
    }
    // IndexedDB is unavailable: fall back to the local copy and clear the
    // marker so the next successful local write is authoritative again.
    clearStorageModeMarker()
    indexedDbAuthoritative = false
  }

  const local = loadSessionsFromStorage()
  if (local.length > 0) {
    indexedDbAuthoritative = false
    return local
  }

  const raw = getStorageItem(LOCAL_STORAGE_KEY)
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        indexedDbAuthoritative = false
        return local
      }
    } catch {
      // Corrupt local value: the IndexedDB copy is the better answer.
    }
  }

  const stored = await readSessionsFromIndexedDb()
  if (stored === null) return local
  const sessions = stored.filter(isChatSession)
  if (sessions.length === 0) return local

  indexedDbAuthoritative = true
  markIndexedDbAuthoritative()
  lastRawData = null
  lastParsedSessions = sessions
  return [...sessions]
}

/** Reads the locally stored sessions, refreshing the in-memory snapshot. */
export function readStoredSessions(): ChatSession[] {
  try {
    const raw = getStorageItem(LOCAL_STORAGE_KEY)
    if (!raw) {
      lastRawData = null
      lastParsedSessions = []
      return []
    }
    if (raw === lastRawData) {
      // Same reasoning as `loadSessionsFromStorage`: the cached array is
      // shared state and is never handed out directly.
      return [...lastParsedSessions]
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const stored = parsed.filter(isChatSession)
    lastRawData = raw
    lastParsedSessions = stored
    return [...stored]
  } catch {
    return []
  }
}
