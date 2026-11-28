/**
 * Durable deletion tombstones for the AI chat sessions.
 *
 * The merge in `apiChatSessionMerge` exists for two windows appending to the
 * same session, so it cannot tell a deleted message from one the other window
 * still holds. This module keeps the named deletions: the durable ledger, the
 * in-memory marks of this window and the BroadcastChannel relay that reaches
 * the other open windows when the ledger write fails.
 */

import { getStorageItem, writeStorageItem } from '@shared/hooks/localStorageUtils'

/**
 * Durable tombstones of user deletions.
 *
 * The in-memory marks only cover the debounce window of the window that made
 * the deletion. Another open window still holds the old transcript, and its
 * next save runs in its own module instance where those marks do not exist.
 * The ledger is the small piece of shared state that tells that save what the
 * user removed.
 */
const DELETIONS_STORAGE_KEY = 'quizlab_api_chat_deletions_v1'
const DELETION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/**
 * What a user-initiated destructive mutation removed.
 *
 * The merge below exists for two windows appending to the same session, so it
 * cannot tell a deleted message from one the other window still holds. A
 * deletion therefore has to be named explicitly; without it the union would
 * write the deleted session or message back on the next save.
 */
export interface SessionDeletionMarks {
  sessionIds?: readonly string[]
  messageIdsBySession?: Readonly<Record<string, readonly string[]>>
  /**
   * Sessions whose transcript the user cleared, with the clear time.
   *
   * This is not the same thing as an empty session. A window that loaded an
   * empty transcript before another window appended to it must not wipe those
   * new messages; only an explicit clear may remove the older ones.
   */
  clearedSessions?: Readonly<Record<string, number>>
}

interface StoredDeletionLedger {
  sessions: Record<string, number>
  messages: Record<string, Record<string, number>>
  cleared: Record<string, number>
}

function emptyDeletionLedger(): StoredDeletionLedger {
  return { sessions: {}, messages: {}, cleared: {} }
}

export function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function readDeletionLedger(): StoredDeletionLedger {
  const raw = getStorageItem(DELETIONS_STORAGE_KEY)
  if (!raw) {
    if (!unsavedDeletionLedger) return emptyDeletionLedger()
    const pending = emptyDeletionLedger()
    mergeLedgers(pending, unsavedDeletionLedger)
    return pending
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return emptyDeletionLedger()
    const source = parsed as Record<string, unknown>
    const ledger = emptyDeletionLedger()
    const now = Date.now()

    if (typeof source.sessions === 'object' && source.sessions !== null) {
      for (const [id, at] of Object.entries(source.sessions as Record<string, unknown>)) {
        if (id && isTimestamp(at) && now - at <= DELETION_RETENTION_MS) {
          ledger.sessions[id] = at
        }
      }
    }
    if (typeof source.cleared === 'object' && source.cleared !== null) {
      for (const [id, at] of Object.entries(source.cleared as Record<string, unknown>)) {
        if (id && isTimestamp(at) && now - at <= DELETION_RETENTION_MS) {
          ledger.cleared[id] = at
        }
      }
    }
    if (typeof source.messages === 'object' && source.messages !== null) {
      for (const [sessionId, ids] of Object.entries(source.messages as Record<string, unknown>)) {
        if (!sessionId || typeof ids !== 'object' || ids === null) continue
        const kept: Record<string, number> = {}
        for (const [messageId, at] of Object.entries(ids as Record<string, unknown>)) {
          if (messageId && isTimestamp(at) && now - at <= DELETION_RETENTION_MS) {
            kept[messageId] = at
          }
        }
        if (Object.keys(kept).length > 0) ledger.messages[sessionId] = kept
      }
    }
    if (unsavedDeletionLedger) mergeLedgers(ledger, unsavedDeletionLedger)
    return ledger
  } catch {
    if (!unsavedDeletionLedger) return emptyDeletionLedger()
    const pending = emptyDeletionLedger()
    mergeLedgers(pending, unsavedDeletionLedger)
    return pending
  }
}

/**
 * Tombstones that could not be written to localStorage.
 *
 * Keeping them in memory lets this tab keep filtering stale snapshots and
 * gives the next save another chance to persist them. If the failure is
 * temporary, the deletion becomes durable without user action.
 */
let unsavedDeletionLedger: StoredDeletionLedger | null = null

function mergeLedgers(target: StoredDeletionLedger, source: StoredDeletionLedger): void {
  for (const [id, at] of Object.entries(source.sessions)) {
    target.sessions[id] = Math.max(target.sessions[id] ?? 0, at)
  }
  for (const [sessionId, ids] of Object.entries(source.messages)) {
    const kept = target.messages[sessionId] ?? {}
    for (const [messageId, at] of Object.entries(ids)) {
      kept[messageId] = Math.max(kept[messageId] ?? 0, at)
    }
    target.messages[sessionId] = kept
  }
  for (const [id, at] of Object.entries(source.cleared)) {
    target.cleared[id] = Math.max(target.cleared[id] ?? 0, at)
  }
}

function writeDeletionLedger(ledger: StoredDeletionLedger): boolean {
  const result = writeStorageItem(DELETIONS_STORAGE_KEY, JSON.stringify(ledger))
  if (result.ok) {
    unsavedDeletionLedger = null
    return true
  }

  // Tombstones are a safety net, not the transcript itself: keep them in
  // memory and retry instead of interrupting the user.
  const pending = emptyDeletionLedger()
  mergeLedgers(pending, unsavedDeletionLedger ?? emptyDeletionLedger())
  mergeLedgers(pending, ledger)
  unsavedDeletionLedger = pending
  return false
}

export function retryUnsavedDeletionLedger(): void {
  if (!unsavedDeletionLedger) return
  writeDeletionLedger(unsavedDeletionLedger)
}

/**
 * Deletions accumulate for the whole debounce window: a delete followed by an
 * append must still keep the deleted id out of the final write, and the append
 * snapshot already contains the new message.
 */
const pendingDeletedSessionIds = new Set<string>()
const pendingDeletedMessageIds = new Map<string, Set<string>>()
const pendingClearedSessions = new Map<string, number>()

const DELETIONS_CHANNEL_NAME = 'quizlab-api-chat-deletions'

/**
 * Sends fresh tombstones to the other open renderers.
 *
 * This is the fallback when the durable ledger could not be written: an open
 * tab that still holds the old transcript must apply the deletion before its
 * next save, or it would merge the deleted rows back.
 */
function broadcastDeletionMarks(deletions: SessionDeletionMarks): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(DELETIONS_CHANNEL_NAME)
    channel.postMessage({
      sessionIds: deletions.sessionIds ?? [],
      messageIdsBySession: deletions.messageIdsBySession ?? {},
      clearedSessions: deletions.clearedSessions ?? {}
    })
    channel.close()
  } catch {}
}

function sanitizeDeletionMarks(value: unknown): SessionDeletionMarks | null {
  if (typeof value !== 'object' || value === null) return null
  const source = value as Record<string, unknown>

  const sessionIds = Array.isArray(source.sessionIds)
    ? source.sessionIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : []

  const messageIdsBySession: Record<string, string[]> = {}
  if (typeof source.messageIdsBySession === 'object' && source.messageIdsBySession !== null) {
    for (const [sessionId, ids] of Object.entries(
      source.messageIdsBySession as Record<string, unknown>
    )) {
      if (!sessionId || !Array.isArray(ids)) continue
      const clean = ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
      if (clean.length > 0) messageIdsBySession[sessionId] = clean
    }
  }

  const clearedSessions: Record<string, number> = {}
  if (typeof source.clearedSessions === 'object' && source.clearedSessions !== null) {
    for (const [sessionId, at] of Object.entries(
      source.clearedSessions as Record<string, unknown>
    )) {
      if (sessionId && isTimestamp(at)) clearedSessions[sessionId] = at
    }
  }

  if (
    sessionIds.length === 0 &&
    Object.keys(messageIdsBySession).length === 0 &&
    Object.keys(clearedSessions).length === 0
  ) {
    return null
  }
  return { sessionIds, messageIdsBySession, clearedSessions }
}

export function subscribeToDeletionMarks(
  onMarks: (marks: SessionDeletionMarks) => void
): () => void {
  try {
    if (typeof BroadcastChannel === 'undefined') return () => {}
    const channel = new BroadcastChannel(DELETIONS_CHANNEL_NAME)
    channel.onmessage = (event: MessageEvent) => {
      try {
        const marks = sanitizeDeletionMarks(event.data)
        if (marks) onMarks(marks)
      } catch {}
    }
    return () => {
      try {
        channel.close()
      } catch {}
    }
  } catch {
    return () => {}
  }
}

export function addSessionDeletionMarks(deletions?: SessionDeletionMarks, relay = true): void {
  if (!deletions) return
  const now = Date.now()

  for (const sessionId of deletions.sessionIds ?? []) {
    if (!sessionId) continue
    pendingDeletedSessionIds.add(sessionId)
    // A deleted session no longer needs its message/clear tombstones.
    pendingDeletedMessageIds.delete(sessionId)
    pendingClearedSessions.delete(sessionId)
  }
  for (const [sessionId, at] of Object.entries(deletions.clearedSessions ?? {})) {
    if (!sessionId || !isTimestamp(at)) continue
    const previous = pendingClearedSessions.get(sessionId) ?? 0
    pendingClearedSessions.set(sessionId, Math.max(previous, at))
  }
  for (const [sessionId, ids] of Object.entries(deletions.messageIdsBySession ?? {})) {
    if (!sessionId || ids.length === 0) continue
    const deleted = pendingDeletedMessageIds.get(sessionId) ?? new Set<string>()
    for (const messageId of ids) {
      if (messageId) deleted.add(messageId)
    }
    pendingDeletedMessageIds.set(sessionId, deleted)
  }

  // Persist immediately: another window may save before this debounce fires.
  const ledger = readDeletionLedger()
  let changed = false
  for (const sessionId of deletions.sessionIds ?? []) {
    if (!sessionId) continue
    ledger.sessions[sessionId] = now
    delete ledger.cleared[sessionId]
    delete ledger.messages[sessionId]
    changed = true
  }
  for (const [sessionId, at] of Object.entries(deletions.clearedSessions ?? {})) {
    if (!sessionId || !isTimestamp(at)) continue
    ledger.cleared[sessionId] = Math.max(ledger.cleared[sessionId] ?? 0, at)
    changed = true
  }
  for (const [sessionId, ids] of Object.entries(deletions.messageIdsBySession ?? {})) {
    if (!sessionId || ids.length === 0) continue
    const deleted = ledger.messages[sessionId] ?? {}
    for (const messageId of ids) {
      if (messageId) deleted[messageId] = now
    }
    ledger.messages[sessionId] = deleted
    changed = true
  }
  if (changed) {
    const written = writeDeletionLedger(ledger)
    if (!written && relay) broadcastDeletionMarks(deletions)
  }
}

export function takeSessionDeletionMarks(): SessionDeletionMarks {
  const messageIdsBySession: Record<string, readonly string[]> = {}
  for (const [sessionId, ids] of pendingDeletedMessageIds) {
    if (ids.size > 0) messageIdsBySession[sessionId] = [...ids]
  }
  const clearedSessions: Record<string, number> = {}
  for (const [sessionId, at] of pendingClearedSessions) {
    clearedSessions[sessionId] = at
  }
  const marks: SessionDeletionMarks = {
    sessionIds: [...pendingDeletedSessionIds],
    messageIdsBySession,
    clearedSessions
  }
  pendingDeletedSessionIds.clear()
  pendingDeletedMessageIds.clear()
  pendingClearedSessions.clear()
  return marks
}
