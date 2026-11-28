/**
 * Merge rules for the AI chat sessions.
 *
 * A save is a read-modify-write: another window may have persisted sessions
 * after this tab last loaded, so the incoming list is merged by session id
 * instead of overwriting storage. The rules also apply the deletions the user
 * made, as recorded in `apiChatDeletionMarks`.
 */

import {
  isTimestamp,
  readDeletionLedger,
  retryUnsavedDeletionLedger,
  type SessionDeletionMarks
} from './apiChatDeletionMarks'
import { readStoredSessions } from './apiChatSessionStorage'
import type { ChatSession } from './apiChatSessionUtils'

/**
 * Merges the incoming list with what another tab already wrote.
 *
 * Read-modify-write: another window/tab may have persisted sessions after this
 * tab last loaded. A blind overwrite would silently drop those
 * (last-write-wins data loss). Merge by session id instead.
 */
export function mergeSessionLists(
  incomingSessions: ChatSession[],
  storedSessions: ChatSession[],
  deletions?: SessionDeletionMarks
): ChatSession[] {
  retryUnsavedDeletionLedger()
  const ledger = readDeletionLedger()
  const deletedSessionIds = new Set([
    ...Object.keys(ledger.sessions),
    ...(deletions?.sessionIds ?? [])
  ])

  const deletedMessageIds = new Map<string, Set<string>>()
  const addMessageDeletions = (marks: Record<string, readonly string[]> | undefined) => {
    for (const [sessionId, ids] of Object.entries(marks ?? {})) {
      if (!sessionId || ids.length === 0) continue
      const removed = deletedMessageIds.get(sessionId) ?? new Set<string>()
      for (const id of ids) if (id) removed.add(id)
      deletedMessageIds.set(sessionId, removed)
    }
  }
  for (const [sessionId, ids] of Object.entries(ledger.messages)) {
    addMessageDeletions({ [sessionId]: Object.keys(ids) })
  }
  addMessageDeletions(deletions?.messageIdsBySession)

  // A clear is a point in time, not "this list happens to be empty": messages
  // the clearing window had not seen yet are older than the clear and go away,
  // while a message another window appends afterwards survives.
  const clearedSessions = new Map<string, number>(Object.entries(ledger.cleared))
  for (const [sessionId, at] of Object.entries(deletions?.clearedSessions ?? {})) {
    if (!sessionId || !isTimestamp(at)) continue
    const previous = clearedSessions.get(sessionId) ?? 0
    clearedSessions.set(sessionId, Math.max(previous, at))
  }

  const withoutDeletedMessages = (session: ChatSession): ChatSession => {
    const removed = deletedMessageIds.get(session.id)
    const clearedAt = clearedSessions.get(session.id)
    let messages = session.messages
    if (removed) {
      messages = messages.filter((message) => !removed.has(message.id))
    }
    if (clearedAt !== undefined) {
      messages = messages.filter(
        (message) => typeof message.timestamp !== 'number' || message.timestamp > clearedAt
      )
    }
    return messages.length === session.messages.length ? session : { ...session, messages }
  }

  const incoming = incomingSessions
    .filter((session) => !deletedSessionIds.has(session.id))
    .map(withoutDeletedMessages)

  // Drop what this mutation deleted before the union below can resurrect it.
  // The snapshot cache keeps the raw storage list; only the merge view is
  // filtered.
  const stored = storedSessions
    .filter((session) => !deletedSessionIds.has(session.id))
    .map(withoutDeletedMessages)
  if (stored.length === 0) return incoming

  const incomingById = new Map(incoming.map((s) => [s.id, s]))
  const storedById = new Map(stored.map((s) => [s.id, s]))
  const merged: ChatSession[] = []

  for (const [id, inc] of incomingById) {
    const prev = storedById.get(id)
    if (!prev) {
      merged.push(inc)
      continue
    }
    // Same session edited in two tabs: union messages by id so neither
    // tab's appended messages are lost; newer session fields win. An empty
    // incoming list is not a clear — the deletion ledger above already
    // removed what the user explicitly deleted, so an old empty snapshot
    // cannot wipe a transcript another window has since appended to.
    const base = inc.updatedAt >= prev.updatedAt ? inc : prev
    const other = inc.updatedAt >= prev.updatedAt ? prev : inc
    const msgById = new Map(other.messages.map((m) => [m.id, m]))
    for (const m of base.messages) msgById.set(m.id, m)
    const messages = [...msgById.values()].sort((a, b) => a.timestamp - b.timestamp)
    merged.push({ ...base, messages, updatedAt: Math.max(inc.updatedAt, prev.updatedAt) })
    storedById.delete(id)
  }
  // Sessions only present in storage (created by the other tab) survive.
  for (const [, s] of storedById) {
    if (!incomingById.has(s.id)) merged.push(s)
  }
  return merged.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function mergeSessionsWithStored(
  incomingSessions: ChatSession[],
  deletions?: SessionDeletionMarks
): ChatSession[] {
  return mergeSessionLists(incomingSessions, readStoredSessions(), deletions)
}
