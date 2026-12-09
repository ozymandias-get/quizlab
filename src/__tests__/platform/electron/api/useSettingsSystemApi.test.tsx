/**
 * Tests for src/platform/electron/api/useSettingsSystemApi.ts
 *
 * The manual cache cleanup returns a structured outcome and refreshes the cache
 * info; it must not raise a duplicate success toast because the Storage tab
 * renders the same result inline.
 */
import { showErrorMock, showSuccessMock, toastStoreMockFactory } from '../../../toastStoreMock'

import { createQueryClientWrapper, electronApiMockFactory } from '../electronApiMock'

import { useClearCache } from '@platform/electron/api/useSettingsSystemApi'

import { getElectronApi } from '@shared/lib/electronApi'

import { QueryClient } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tMock = vi.fn((key) => `translated_${key}`)

vi.mock('@shared/lib/electronApi', () => electronApiMockFactory())

vi.mock('@shared/stores/toastStore', () => toastStoreMockFactory())

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: tMock,
    i18n: { language: 'en' }
  })
}))

const cleanResult = {
  status: 'success' as const,
  filesDeleted: 2,
  bytesFreed: 4096,
  errors: 0,
  skippedPartitions: 0,
  defaultSessionCleared: true
}

describe('useSettingsSystemApi', () => {
  let queryClient: QueryClient
  let wrapper: React.FC<{ children: React.ReactNode }>
  let mockElectronApi: any

  beforeEach(() => {
    vi.restoreAllMocks()
    showSuccessMock.mockReset()
    showErrorMock.mockReset()
    tMock.mockClear()

    ;({ queryClient, wrapper } = createQueryClientWrapper())

    mockElectronApi = {
      clearCache: vi.fn().mockResolvedValue(cleanResult)
    }
    vi.mocked(getElectronApi).mockReturnValue(mockElectronApi)
  })

  it('useClearCache returns the outcome, invalidates the info and skips the success toast', async () => {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    const clear = renderHook(() => useClearCache(), { wrapper })
    await expect(clear.result.current.mutateAsync()).resolves.toEqual(cleanResult)

    expect(mockElectronApi.clearCache).toHaveBeenCalled()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['system', 'cache-info'] })
    expect(showSuccessMock).not.toHaveBeenCalled()
  })

  it('surfaces a transport failure through the shared error path', async () => {
    mockElectronApi.clearCache.mockRejectedValue(new Error('ipc down'))

    const { result } = renderHook(() => useClearCache(), { wrapper })
    await expect(result.current.mutateAsync()).rejects.toThrow('ipc down')
    expect(showErrorMock).toHaveBeenCalled()
  })
})
