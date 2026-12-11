/**
 * Tests for usePrompts hook — manages the user's custom prompts with
 * localStorage persistence. The library starts empty; users add their own.
 */
import { useLanguage } from '@shared/stores/languageStore'

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePrompts } from '../../../../features/ai/hooks/usePrompts'
import { STORAGE_KEYS } from '../../../../shared/constants/storageKeys'

describe('usePrompts', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  describe('initial state', () => {
    it('starts with an empty prompt library and no selected prompt', () => {
      const { result } = renderHook(() => usePrompts())
      expect(result.current.allPrompts).toEqual([])
      expect(result.current.selectedPromptId).toBeNull()
      expect(result.current.activePromptText).toBeNull()
    })
  })

  describe('when a prompt is added', () => {
    it('adds a new custom prompt and selects it', () => {
      const { result } = renderHook(() => usePrompts())

      let added: any
      act(() => {
        added = result.current.addPrompt('My new prompt')
      })

      expect(added).toBeDefined()
      expect(added.text).toBe('My new prompt')
      expect(result.current.selectedPromptId).toBe(added.id)
      expect(result.current.activePromptText).toBe('My new prompt')
    })

    it('trims whitespace from the prompt text', () => {
      const { result } = renderHook(() => usePrompts())

      let added: any
      act(() => {
        added = result.current.addPrompt('  trimmed text  ')
      })

      expect(added.text).toBe('trimmed text')
    })

    it('prepends new prompts to the list (most recent first)', async () => {
      const { result } = renderHook(() => usePrompts())

      act(() => {
        result.current.addPrompt('First')
      })
      const firstId = result.current.selectedPromptId

      // Wait a tick so Date.now() produces a different value
      await new Promise((resolve) => setTimeout(resolve, 5))

      act(() => {
        result.current.addPrompt('Second')
      })

      const customs = result.current.allPrompts
      expect(customs[0].id).not.toBe(firstId)
      expect(customs[0].text).toBe('Second')
    })

    it('persists custom prompts to localStorage', () => {
      const { result } = renderHook(() => usePrompts())

      act(() => {
        result.current.addPrompt('Persisted prompt')
      })

      const stored = localStorage.getItem(STORAGE_KEYS.CUSTOM_PROMPTS)
      expect(stored).not.toBeNull()
      const parsed = JSON.parse(stored!)
      expect(parsed[0].text).toBe('Persisted prompt')
    })
  })

  describe('when a prompt is deleted', () => {
    it('removes a custom prompt by id', () => {
      const { result } = renderHook(() => usePrompts())

      let added: any
      act(() => {
        added = result.current.addPrompt('To delete')
      })
      expect(result.current.allPrompts.find((p) => p.id === added.id)).toBeDefined()

      act(() => {
        result.current.deletePrompt(added.id)
      })
      expect(result.current.allPrompts.find((p) => p.id === added.id)).toBeUndefined()
    })

    it('clears selection when deleting the selected prompt', () => {
      const { result } = renderHook(() => usePrompts())

      let added: any
      act(() => {
        added = result.current.addPrompt('Selected prompt')
      })
      expect(result.current.selectedPromptId).toBe(added.id)

      act(() => {
        result.current.deletePrompt(added.id)
      })
      expect(result.current.selectedPromptId).toBeNull()
    })

    it('keeps selection when deleting a different prompt', async () => {
      const { result } = renderHook(() => usePrompts())

      let a: any
      act(() => {
        a = result.current.addPrompt('First')
      })
      await new Promise((resolve) => setTimeout(resolve, 5))
      act(() => {
        result.current.addPrompt('Second')
      })
      // Second is now selected (newest)
      const secondId = result.current.selectedPromptId

      act(() => {
        result.current.deletePrompt(a.id)
      })
      expect(result.current.selectedPromptId).toBe(secondId)
    })
  })

  describe('when a prompt is selected', () => {
    it('selects a prompt by id', async () => {
      const { result } = renderHook(() => usePrompts())

      act(() => {
        result.current.addPrompt('A')
      })
      await new Promise((resolve) => setTimeout(resolve, 5))
      act(() => {
        result.current.addPrompt('B')
      })
      const aId = result.current.allPrompts.find((p) => p.text === 'A')!.id

      act(() => {
        result.current.selectPrompt(aId)
      })
      expect(result.current.selectedPromptId).toBe(aId)
    })

    it('toggles off when re-selecting the already selected prompt', () => {
      const { result } = renderHook(() => usePrompts())

      act(() => {
        result.current.addPrompt('A')
      })
      const aId = result.current.selectedPromptId

      act(() => {
        result.current.selectPrompt(aId!)
      })
      expect(result.current.selectedPromptId).toBeNull()
    })
  })

  describe('when the selection is cleared', () => {
    it('clears the selected prompt', () => {
      const { result } = renderHook(() => usePrompts())

      act(() => {
        result.current.addPrompt('A')
      })
      expect(result.current.selectedPromptId).not.toBeNull()

      act(() => {
        result.current.clearSelection()
      })
      expect(result.current.selectedPromptId).toBeNull()
    })
  })

  describe('persistence', () => {
    it('hydrates custom prompts from localStorage on mount', () => {
      // Pre-populate localStorage BEFORE the hook renders
      const customPrompt = {
        id: 'custom_persisted',
        text: 'Persisted from previous session'
      }
      localStorage.setItem(STORAGE_KEYS.CUSTOM_PROMPTS, JSON.stringify([customPrompt]))

      const { result } = renderHook(() => usePrompts())
      const persisted = result.current.allPrompts.find((p) => p.id === 'custom_persisted')
      expect(persisted).toBeDefined()
      expect(persisted?.text).toBe('Persisted from previous session')
    })

    it('hydrates selected prompt id from localStorage on mount', () => {
      const customPrompt = { id: 'custom_selected', text: 'Persisted selection' }
      localStorage.setItem(STORAGE_KEYS.CUSTOM_PROMPTS, JSON.stringify([customPrompt]))
      localStorage.setItem(STORAGE_KEYS.SELECTED_PROMPT_ID, customPrompt.id)

      const { result } = renderHook(() => usePrompts())
      expect(result.current.selectedPromptId).toBe(customPrompt.id)
      expect(result.current.activePromptText).toBe('Persisted selection')
    })

    it('drops a persisted selection that no longer resolves to a prompt', () => {
      // A stale id must not survive as an "attached" prompt the send never uses.
      localStorage.setItem(STORAGE_KEYS.SELECTED_PROMPT_ID, 'some-removed-prompt-id')

      const { result } = renderHook(() => usePrompts())
      expect(result.current.selectedPromptId).toBeNull()
      expect(result.current.activePromptText).toBeNull()
    })
  })

  describe('when the UI language changes', () => {
    it('keeps a custom prompt selection across a language change', () => {
      act(() => {
        useLanguage.setState({ language: 'tr' })
      })
      const customPrompt = { id: 'custom_language', text: 'Language independent' }
      localStorage.setItem(STORAGE_KEYS.CUSTOM_PROMPTS, JSON.stringify([customPrompt]))
      localStorage.setItem(STORAGE_KEYS.SELECTED_PROMPT_ID, customPrompt.id)
      const { result } = renderHook(() => usePrompts())
      expect(result.current.selectedPromptId).toBe('custom_language')

      act(() => {
        useLanguage.setState({ language: 'en' })
      })

      expect(result.current.selectedPromptId).toBe('custom_language')
      expect(result.current.activePromptText).toBe('Language independent')
    })
  })
})
