import type { ApiChatMessage } from '@shared-core/types'

import { QUERY_KEYS } from '@shared/query/queryKeys'

import type { QueryClient } from '@tanstack/react-query'

import {
  addMessageToSession,
  buildCombinedPrompt,
  buildErrorReply,
  persistSessions,
  sendApiChatRequest
} from '../api/sessions.api'
import type { ChatSession } from '../store/apiChatSessionUtils'
import { useChatUiStore } from '../store/chatUiStore'
import { beginChatRequest, endChatRequest } from './activeChatRequests'
import { getMessagesFromSessions, isCancelledError } from './sendMessageUtils'

interface ApiChatGenerationParams {
  queryClient: QueryClient
  tabId: string
  activeSessionId: string
  /** Sessions read before the truncation, used as the write base. */
  baseSessions: ChatSession[]
  truncatedMessages: ApiChatMessage[]
  /** Messages the truncation removed; persisted as tombstones. */
  removedMessageIds: string[]
  model?: string
  providerId?: string
  generalPrompt?: string
  memoryPrompt?: string
  characterPrompt?: string
}

/**
 * The transcript write and request shared by regenerate and edit-and-regenerate.
 *
 * The caller owns the per-tab send lock (and releases it in `finally`), because
 * it has to validate its own target before the lock is taken. Everything after
 * that point is identical for both operations: write the truncated transcript,
 * mark the tab streaming, send the request, then append either the reply or an
 * error bubble. A user-cancelled request writes no error bubble.
 */
export async function runApiChatGeneration({
  queryClient,
  tabId,
  activeSessionId,
  baseSessions,
  truncatedMessages,
  removedMessageIds,
  model,
  providerId,
  generalPrompt,
  memoryPrompt,
  characterPrompt
}: ApiChatGenerationParams): Promise<{ reply: ApiChatMessage | null; sessionId: string }> {
  const sessionsWithTruncation = baseSessions.map((session) =>
    session.id === activeSessionId
      ? { ...session, messages: truncatedMessages, updatedAt: Date.now() }
      : session
  )
  persistSessions(sessionsWithTruncation, {
    messageIdsBySession: {
      [activeSessionId]: removedMessageIds
    }
  })
  queryClient.setQueryData(QUERY_KEYS.AI.SESSIONS, sessionsWithTruncation)
  queryClient.setQueryData(QUERY_KEYS.AI.MESSAGES(activeSessionId), truncatedMessages)

  useChatUiStore.getState().setStreaming(tabId, true)
  let requestId: string | undefined
  try {
    requestId = beginChatRequest(tabId)
    const combinedPrompt = buildCombinedPrompt({
      memoryPrompt: memoryPrompt || '',
      characterPrompt: characterPrompt || '',
      generalPrompt: generalPrompt || ''
    })

    try {
      const reply = await sendApiChatRequest(
        truncatedMessages,
        model || undefined,
        combinedPrompt || undefined,
        providerId || undefined,
        requestId
      )

      if (!reply) {
        throw new Error('Empty reply')
      }

      const sessionsWithReply = addMessageToSession(
        queryClient.getQueryData<ChatSession[]>(QUERY_KEYS.AI.SESSIONS) || sessionsWithTruncation,
        activeSessionId,
        reply
      )
      persistSessions(sessionsWithReply)
      queryClient.setQueryData(QUERY_KEYS.AI.SESSIONS, sessionsWithReply)
      queryClient.setQueryData(
        QUERY_KEYS.AI.MESSAGES(activeSessionId),
        getMessagesFromSessions(sessionsWithReply, activeSessionId)
      )

      return { reply, sessionId: activeSessionId }
    } catch (error) {
      // A user-initiated cancel (Stop button) must not write an error bubble.
      if (isCancelledError(error)) {
        return { reply: null, sessionId: activeSessionId }
      }

      const errorReply = buildErrorReply(error)
      const sessionsWithError = addMessageToSession(
        queryClient.getQueryData<ChatSession[]>(QUERY_KEYS.AI.SESSIONS) || sessionsWithTruncation,
        activeSessionId,
        errorReply
      )
      persistSessions(sessionsWithError)
      queryClient.setQueryData(QUERY_KEYS.AI.SESSIONS, sessionsWithError)
      queryClient.setQueryData(
        QUERY_KEYS.AI.MESSAGES(activeSessionId),
        getMessagesFromSessions(sessionsWithError, activeSessionId)
      )

      return { reply: errorReply, sessionId: activeSessionId }
    }
  } finally {
    if (requestId !== undefined) {
      endChatRequest(tabId, requestId)
    }
    useChatUiStore.getState().setStreaming(tabId, false)
    useChatUiStore.getState().clearStreamingContent(tabId)
  }
}
