import { vi } from 'vitest'

// Import before anything that loads `@features/ai`: the mock factory body runs lazily, so this stays TDZ-safe.
export function featuresAiPromptPresetOverrides() {
  return {
    usePrompts: () => ({
      allPrompts: [],
      activePromptText: null,
      selectedPromptId: null,
      addPrompt: vi.fn(),
      deletePrompt: vi.fn(),
      selectPrompt: vi.fn(),
      clearSelection: vi.fn()
    }),
    useQuickAiPresets: () => ({ presets: [], primaryPresets: [], secondaryPresets: [] })
  }
}
