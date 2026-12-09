import { vi } from 'vitest'

interface AppToolMockState {
  showError: any

  showWarning: any

  contentController: Element | null
  autoSend: boolean

  sendTextToAI: any

  sendImageToAI: any

  sendBulkToAI: any
}

export const mockState: AppToolMockState = {
  showError: vi.fn(),
  showWarning: vi.fn(),
  contentController: null,
  autoSend: false,
  sendTextToAI: vi.fn(),
  sendImageToAI: vi.fn(),
  sendBulkToAI: vi.fn()
}
