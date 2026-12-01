import { useOnlineStatus } from '@app/hooks/useOnlineStatus'

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockShowSuccess = vi.fn()
const mockShowWarning = vi.fn()

vi.mock('@shared/stores/toastStore', () => ({
  useToastActions: () => ({
    showSuccess: mockShowSuccess,
    showWarning: mockShowWarning
  })
}))

describe('useOnlineStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows a warning when going offline', () => {
    renderHook(() => useOnlineStatus())

    act(() => {
      window.dispatchEvent(new Event('offline'))
    })

    expect(mockShowWarning).toHaveBeenCalledWith('connection_lost')
  })

  it('shows a success when coming back online', () => {
    renderHook(() => useOnlineStatus())

    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    expect(mockShowSuccess).toHaveBeenCalledWith('connection_restored')
  })
})
