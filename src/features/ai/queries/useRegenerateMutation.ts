import { QUERY_KEYS } from '@shared/query/queryKeys'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import { loadSessions } from '../api/sessions.api'
import type { ChatSession } from '../store/apiChatSessionUtils'
import { useChatUiStore } from '../store/chatUiStore'
import { acquireChatSendLock, releaseChatSendLock } from './activeChatRequests'
import { runApiChatGeneration } from './runApiChatGeneration'
import type { RegenerateParams } from './sendMessageUtils'

export { type RegenerateParams } from './sendMessageUtils'

export function useRegenerateMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (params: RegenerateParams) => {
      const { tabId, messages, model, providerId, generalPrompt, memoryPrompt, characterPrompt } =
        params
      const activeSessionId = useChatUiStore.getState().activeSessionIdByTab[tabId]
      if (!activeSessionId) throw new Error('No active session')
      // Shares the per-tab send lock with plain sends and edits: without it
      // a rapid Regenerate (or Send+Regenerate) would run two requests in
      // parallel and corrupt the transcript order. Callers already swallow
      // this pre-flight error (see handleRegenerateMessage).
      // The lock is acquired before the try/finally below and every path
      // after acquisition runs inside it, so a pre-try throw can never leak
      // a permanently locked tab.
      if (!acquireChatSendLock(tabId)) {
        throw new Error('Send in progress')
      }

      try {
        const truncatedMessages = [...messages]
        if (truncatedMessages[truncatedMessages.length - 1]?.role === 'assistant') {
          truncatedMessages.pop()
        }

        const baseSessions =
          queryClient.getQueryData<ChatSession[]>(QUERY_KEYS.AI.SESSIONS) ?? (await loadSessions())

        return await runApiChatGeneration({
          queryClient,
          tabId,
          activeSessionId,
          baseSessions,
          truncatedMessages,
          removedMessageIds: messages.slice(truncatedMessages.length).map((message) => message.id),
          model,
          providerId,
          generalPrompt,
          memoryPrompt,
          characterPrompt
        })
      } finally {
        releaseChatSendLock(tabId)
      }
    }
  })
}
