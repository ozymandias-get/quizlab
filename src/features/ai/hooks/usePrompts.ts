import { DEFAULT_PROMPTS, type Prompt as BasePrompt } from '@shared/constants/prompts'
import { STORAGE_KEYS } from '@shared/constants/storageKeys'
import { useLocalStorage, useLocalStorageString } from '@shared/hooks/useLocalStorage'
import { useLanguage } from '@shared/stores/languageStore'

import { useCallback, useMemo } from 'react'

interface Prompt extends BasePrompt {
  isDefault?: boolean
}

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
  const language = useLanguage((s) => s.language)
  const [customPrompts, setCustomPrompts] = useLocalStorage<BasePrompt[]>(
    STORAGE_KEYS.CUSTOM_PROMPTS,
    []
  )
  const [selectedPromptId, setSelectedPromptId] = useLocalStorageString(
    STORAGE_KEYS.SELECTED_PROMPT_ID,
    ''
  )

  const allPrompts = useMemo<Prompt[]>(() => {
    const filteredDefaults = DEFAULT_PROMPTS.filter((p) => p.id.endsWith(`_${language}`))
    return [
      ...customPrompts.map((p) => ({ ...p, isDefault: false })),
      ...filteredDefaults.map((p) => ({ ...p, isDefault: true }))
    ]
  }, [customPrompts, language])

  const activePromptText = useMemo<string | null>(() => {
    if (!selectedPromptId) return null
    const prompt = allPrompts.find((p) => p.id === selectedPromptId)
    return prompt?.text || null
  }, [selectedPromptId, allPrompts])

  const addPrompt = useCallback(
    (text: string) => {
      const newPrompt: BasePrompt = {
        id: `custom_${Date.now()}`,
        text: text.trim()
      }
      setCustomPrompts((prev) => [newPrompt, ...prev])
      setSelectedPromptId(newPrompt.id)
      return { ...newPrompt, isDefault: false }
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
          .filter((prompt): prompt is BasePrompt => Boolean(prompt))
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
