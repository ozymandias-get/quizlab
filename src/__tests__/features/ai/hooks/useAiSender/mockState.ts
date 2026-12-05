import { vi } from 'vitest'

export const mockState = {
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn()
  },
  mockUsePrompts: vi.fn((): { activePromptText: string | null } => ({ activePromptText: '' }))
}
