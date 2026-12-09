import { vi } from 'vitest'

export const mockState = {
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn()
  },
  mockUsePrompts: vi.fn((): { activePromptText: string | null } => ({ activePromptText: '' }))
}

// Registered here so every useAiSender suite imports this module first (before
// the SUT) and inherits both mocks; factories stay lazy, so referencing
// `mockState` inside them is TDZ-safe.
vi.mock('@shared/lib/logger', () => ({
  Logger: mockState.mockLogger,
  reportSuppressedError: vi.fn()
}))

vi.mock('@features/ai/hooks/usePrompts', () => ({
  usePrompts: mockState.mockUsePrompts
}))
