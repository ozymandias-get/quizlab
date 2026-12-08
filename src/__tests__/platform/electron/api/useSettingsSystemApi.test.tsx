/**
 * Tests for src/platform/electron/api/useSettingsSystemApi.ts
 *
 * The manual cache cleanup returns a structured outcome and refreshes the cache
 * info; it must not raise a duplicate success toast because the Storage tab
 * renders the same result inline.
 */
import { electronApiMockFactory } from '../electronApiMock'

import {
  useAppVersion,
  useCacheInfo,
  useClearCache
} from '@platform/electron/api/useSettingsSystemApi'

import { getElectronApi } from '@shared/lib/electronApi'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const showSuccessMock = vi.fn()
const showErrorMock = vi.fn()
const tMock = vi.fn((key) => `translated_${key}`)

vi.mock('@shared/lib/electronApi', () => electronApiMockFactory())

vi.mock('@shared/stores/toastStore', () => ({
  useToastActions: () => ({
    showSuccess: showSuccessMock,
    showError: showErrorMock
  })
}))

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

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    })
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    mockElectronApi = {
      getAppVersion: vi.fn().mockResolvedValue('4.0.0'),
      clearCache: vi.fn().mockResolvedValue(cleanResult),
      getCacheInfo: vi.fn().mockResolvedValue({ breakdown: { total: 1024 } })
    }
    vi.mocked(getElectronApi).mockReturnValue(mockElectronApi)
  })

  it('useAppVersion should call getAppVersion', async () => {
    const { result } = renderHook(() => useAppVersion(), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockElectronApi.getAppVersion).toHaveBeenCalled()
    expect(result.current.data).toBe('4.0.0')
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

  it('useCacheInfo should return cache info', async () => {
    const { result } = renderHook(() => useCacheInfo(), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockElectronApi.getCacheInfo).toHaveBeenCalled()
    expect(result.current.data).toEqual({ breakdown: { total: 1024 } })
  })
})
