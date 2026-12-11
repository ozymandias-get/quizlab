/**
 * Tests for usePrompts hook — manages default + custom prompts with
 * language filtering and localStorage persistence. Critical for the
 * AI chat feature (users pick a prompt before sending).
 */
import { useLanguage } from '@shared/stores/languageStore'

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePrompts } from '../../../../features/ai/hooks/usePrompts'
import { DEFAULT_PROMPTS } from '../../../../shared/constants/prompts'
import { STORAGE_KEYS } from '../../../../shared/constants/storageKeys'

describe('usePrompts', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  describe('initial state', () => {
    it('starts with no custom prompts and no selected prompt', () => {
      const { result } = renderHook(() => usePrompts())
      const customPrompts = result.current.allPrompts.filter((p) => !p.isDefault)
      expect(customPrompts).toEqual([])
      expect(result.current.selectedPromptId).toBeNull()
      expect(result.current.activePromptText).toBeNull()
    })

    it('exposes default prompts filtered by the active language', () => {
      const { result } = renderHook(() => usePrompts())
      const currentLang = useLanguage.getState().language
      const expected = DEFAULT_PROMPTS.filter((p) => p.id.endsWith(`_${currentLang}`))
      // Every default prompt in the result should match the current language
      for (const p of result.current.allPrompts.filter((p) => p.isDefault)) {
        expect(p.id).toMatch(new RegExp(`_${currentLang}$`))
      }
      // Should be the same number of prompts (when ignoring custom ones)
      expect(result.current.allPrompts.filter((p) => p.isDefault).length).toBe(expected.length)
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
      expect(added.isDefault).toBe(false)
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

      const customs = result.current.allPrompts.filter((p) => !p.isDefault)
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
      const currentLang = useLanguage.getState().language
      const promptId = `edu_summary_study_${currentLang}`
      localStorage.setItem(STORAGE_KEYS.SELECTED_PROMPT_ID, promptId)

      const { result } = renderHook(() => usePrompts())
      expect(result.current.selectedPromptId).toBe(promptId)
      expect(result.current.activePromptText).toBeTruthy()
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
    it('follows a built-in selection to the same prompt in the new language', () => {
      act(() => {
        useLanguage.setState({ language: 'tr' })
      })
      localStorage.setItem(STORAGE_KEYS.SELECTED_PROMPT_ID, 'edu_summary_study_tr')
      const { result } = renderHook(() => usePrompts())
      expect(result.current.selectedPromptId).toBe('edu_summary_study_tr')

      act(() => {
        useLanguage.setState({ language: 'en' })
      })

      expect(result.current.selectedPromptId).toBe('edu_summary_study_en')
      expect(result.current.activePromptText).toBe(
        DEFAULT_PROMPTS.find((p) => p.id === 'edu_summary_study_en')?.text
      )
    })

    it('clears a selection that has no variant in the new language', () => {
      localStorage.setItem(STORAGE_KEYS.SELECTED_PROMPT_ID, 'custom_missing_tr')
      const { result } = renderHook(() => usePrompts())

      act(() => {
        useLanguage.setState({ language: 'en' })
      })

      expect(result.current.selectedPromptId).toBeNull()
      expect(result.current.activePromptText).toBeNull()
    })
  })
})
