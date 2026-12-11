import { type Prompt } from '@shared/constants/prompts'
import { STORAGE_KEYS } from '@shared/constants/storageKeys'
import { useLocalStorage, useLocalStorageString } from '@shared/hooks/useLocalStorage'

import { useCallback, useEffect, useMemo } from 'react'

interface UsePromptsReturn {
  allPrompts: Prompt[]
  activePromptText: string | null
  selectedPromptId: string | null
  addPrompt: (text: string) => Prompt
  deletePrompt: (id: string) => void
  selectPrompt: (id: string) => void
  clearSelection: () => void
  /** Reorders custom prompts to match the given id order (drag or Move buttons). */
  reorderPrompts: (orderedIds: string[]) => void
  /** Moves one custom prompt to the front of the list. */
  pinPrompt: (id: string) => void
}

/**
 * Hook for managing prompts system
 * Centralizes logic for fetching, adding, deleting and selecting prompts.
 */
export function usePrompts(): UsePromptsReturn {
  const [customPrompts, setCustomPrompts] = useLocalStorage<Prompt[]>(
    STORAGE_KEYS.CUSTOM_PROMPTS,
    []
  )
  const [selectedPromptId, setSelectedPromptId] = useLocalStorageString(
    STORAGE_KEYS.SELECTED_PROMPT_ID,
    ''
  )

  const allPrompts = useMemo<Prompt[]>(() => customPrompts, [customPrompts])

  const activePromptText = useMemo<string | null>(() => {
    if (!selectedPromptId) return null
    const prompt = allPrompts.find((p) => p.id === selectedPromptId)
    return prompt?.text || null
  }, [selectedPromptId, allPrompts])

  /**
   * A persisted id that no longer resolves to a prompt must not stay attached:
   * the composer would keep showing an instruction the send never uses. Custom
   * prompts are never language-scoped, so a broken selection is simply cleared.
   */
  useEffect(() => {
    if (!selectedPromptId) return
    if (allPrompts.some((prompt) => prompt.id === selectedPromptId)) return
    setSelectedPromptId('')
  }, [allPrompts, selectedPromptId, setSelectedPromptId])

  const addPrompt = useCallback(
    (text: string) => {
      const newPrompt: Prompt = {
        id: `custom_${Date.now()}`,
        text: text.trim()
      }
      setCustomPrompts((prev) => [newPrompt, ...prev])
      setSelectedPromptId(newPrompt.id)
      return newPrompt
    },
    [setCustomPrompts, setSelectedPromptId]
  )

  const deletePrompt = useCallback(
    (id: string) => {
      setCustomPrompts((prev) => prev.filter((p) => p.id !== id))
      if (selectedPromptId === id) {
        setSelectedPromptId('')
      }
    },
    [setCustomPrompts, selectedPromptId, setSelectedPromptId]
  )

  const selectPrompt = useCallback(
    (id: string) => {
      if (selectedPromptId === id) {
        setSelectedPromptId('')
      } else {
        setSelectedPromptId(id)
      }
    },
    [selectedPromptId, setSelectedPromptId]
  )

  const clearSelection = useCallback(() => {
    setSelectedPromptId('')
  }, [setSelectedPromptId])

  const reorderPrompts = useCallback(
    (orderedIds: string[]) => {
      setCustomPrompts((previous) => {
        const byId = new Map(previous.map((prompt) => [prompt.id, prompt]))
        const ordered = orderedIds
          .map((id) => byId.get(id))
          .filter((prompt): prompt is Prompt => Boolean(prompt))
        const missing = previous.filter((prompt) => !orderedIds.includes(prompt.id))
        return [...ordered, ...missing]
      })
    },
    [setCustomPrompts]
  )

  const pinPrompt = useCallback(
    (id: string) => {
      setCustomPrompts((previous) => {
        const target = previous.find((prompt) => prompt.id === id)
        if (!target) return previous
        return [target, ...previous.filter((prompt) => prompt.id !== id)]
      })
    },
    [setCustomPrompts]
  )

  return {
    allPrompts,
    activePromptText,
    selectedPromptId: selectedPromptId || null,

    addPrompt,
    deletePrompt,
    selectPrompt,
    clearSelection,
    reorderPrompts,
    pinPrompt
  }
}
