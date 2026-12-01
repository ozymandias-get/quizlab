import { QUERY_KEYS } from '@shared/query/queryKeys'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import { loadSessions } from '../api/sessions.api'
import type { ChatSession } from '../store/apiChatSessionUtils'
import { useChatUiStore } from '../store/chatUiStore'
import { acquireChatSendLock, releaseChatSendLock } from './activeChatRequests'
import { runApiChatGeneration } from './runApiChatGeneration'
import type { EditAndRegenerateParams } from './sendMessageUtils'

export function useEditAndRegenerateMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (params: EditAndRegenerateParams) => {
      const {
        tabId,
        messageId,
        newContent,
        model,
        providerId,
        generalPrompt,
        memoryPrompt,
        characterPrompt
      } = params
      const activeSessionId = useChatUiStore.getState().activeSessionIdByTab[tabId]
      if (!activeSessionId) throw new Error('No active session')

      const baseSessions =
        queryClient.getQueryData<ChatSession[]>(QUERY_KEYS.AI.SESSIONS) ?? (await loadSessions())
      const session = baseSessions.find((candidate) => candidate.id === activeSessionId)
      if (!session) throw new Error('Session not found')

      const messageIndex = session.messages.findIndex((message) => message.id === messageId)
      if (messageIndex === -1) throw new Error('Message not found')

      // Same per-tab send lock as sends/regenerates (see useRegenerateMutation).
      // Acquired only after the read-only validation above, and everything
      // after acquisition runs inside try/finally so a throw can never leak
      // a permanently locked tab.
      if (!acquireChatSendLock(tabId)) {
        throw new Error('Send in progress')
      }

      try {
        const truncatedMessages = session.messages.slice(0, messageIndex + 1)
        truncatedMessages[messageIndex] = {
          ...truncatedMessages[messageIndex],
          content: newContent,
          timestamp: Date.now()
        }

        return await runApiChatGeneration({
          queryClient,
          tabId,
          activeSessionId,
          baseSessions,
          truncatedMessages,
          removedMessageIds: session.messages.slice(messageIndex + 1).map((message) => message.id),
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
