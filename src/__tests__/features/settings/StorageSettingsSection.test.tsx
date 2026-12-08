/**
 * Render coverage for the storage section inside About.
 *
 * The section exposes exactly two things: a measured cache size and one manual
 * cleanup button. These tests pin the removed controls, the truthful loading /
 * error states, and the result wording that must not turn a partial cleanup
 * into a full success.
 */
import StorageSettingsSection from '@features/settings/ui/about/StorageSettingsSection'

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { clearCache, refetchCache, clearState, cacheState } = vi.hoisted(() => ({
  clearCache: vi.fn(),
  refetchCache: vi.fn(),
  clearState: {
    isPending: false,
    data: undefined as unknown,
    error: null as Error | null
  },
  cacheState: {
    data: undefined as unknown,
    isLoading: false,
    isError: false
  }
}))

vi.mock('@platform/electron/api/useSettingsSystemApi', () => ({
  useCacheInfo: () => ({
    data: cacheState.data,
    isLoading: cacheState.isLoading,
    isError: cacheState.isError,
    refetch: refetchCache
  }),
  useClearCache: () => ({
    mutate: clearCache,
    isPending: clearState.isPending,
    data: clearState.data,
    error: clearState.error
  })
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
    i18n: { language: 'en' }
  })
}))

function setCacheInfo(overrides: Record<string, unknown> = {}) {
  cacheState.data = {
    breakdown: {
      chromiumCache: 10,
      codeCache: 20,
      gpuCache: 30,
      partitionCaches: {},
      tempFiles: 40,
      total: 1536
    },
    lastCleanup: null,
    isIdle: false,
    ...overrides
  }
}

describe('StorageSettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cacheState.data = undefined
    cacheState.isLoading = false
    cacheState.isError = false
    clearState.isPending = false
    clearState.data = undefined
    clearState.error = null
  })

  it('shows a loading state instead of a fake 0 B while measuring', () => {
    cacheState.isLoading = true

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_measuring')).toBeInTheDocument()
    expect(screen.queryByText('0 B')).not.toBeInTheDocument()
  })

  it('shows the measured total in readable units and the last cleanup time', () => {
    setCacheInfo({ lastCleanup: Date.now() - 5 * 60 * 1000 })

    render(<StorageSettingsSection />)

    expect(screen.getByText('1.5 KB')).toBeInTheDocument()
    expect(screen.getByText(/^cache_last_cleanup:/)).toBeInTheDocument()
  })

  it('does not invent a cleanup history when none is known', () => {
    setCacheInfo()

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_never_cleaned')).toBeInTheDocument()
  })

  it('shows a measurement error without pretending the cache is empty', () => {
    cacheState.isError = true

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_measure_failed')).toBeInTheDocument()
    expect(screen.queryByText('0 B')).not.toBeInTheDocument()
  })

  it('removes the auto-clean switch and the duplicate cleanup controls', () => {
    setCacheInfo()

    render(<StorageSettingsSection />)

    expect(screen.queryByLabelText('cache_auto_clean')).not.toBeInTheDocument()
    expect(screen.queryByText('deep_clean')).not.toBeInTheDocument()
    expect(screen.queryByText('smart_clean_cold')).not.toBeInTheDocument()
    expect(screen.queryByText('refresh')).not.toBeInTheDocument()
    expect(screen.queryByText('root_caches')).not.toBeInTheDocument()
    expect(screen.queryByText('browser_cache')).not.toBeInTheDocument()
    expect(screen.queryByText('storage_services_count')).not.toBeInTheDocument()
  })

  it('does not start a cleanup just by rendering', () => {
    setCacheInfo()

    render(<StorageSettingsSection />)

    expect(clearCache).not.toHaveBeenCalled()
  })

  it('fires the single manual cleanup button', () => {
    setCacheInfo()

    render(<StorageSettingsSection />)

    fireEvent.click(screen.getByText('clear_cache'))

    expect(clearCache).toHaveBeenCalledTimes(1)
  })

  it('blocks a second cleanup while the first is still running', () => {
    setCacheInfo()
    clearState.isPending = true

    render(<StorageSettingsSection />)

    const button = screen.getByText('clearing').closest('button')
    expect(button).toBeDisabled()
    fireEvent.click(button as HTMLButtonElement)
    expect(clearCache).not.toHaveBeenCalled()
  })

  it('reports a partial cleanup without claiming the whole cache was removed', () => {
    setCacheInfo()
    clearState.data = {
      status: 'partial',
      filesDeleted: 4,
      bytesFreed: 2048,
      errors: 2,
      skippedPartitions: 1
    }

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_clear_partial')).toBeInTheDocument()
    expect(screen.queryByText('cache_clear_success')).not.toBeInTheDocument()
    expect(screen.getByText(/^cache_clear_bytes_freed:/)).toBeInTheDocument()
    expect(screen.getByText(/^cache_clear_skipped_partitions:/)).toBeInTheDocument()
  })

  it('reports a failed cleanup as an error', () => {
    setCacheInfo()
    clearState.data = {
      status: 'failed',
      filesDeleted: 0,
      bytesFreed: 0,
      errors: 3,
      skippedPartitions: 0
    }

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_clear_failed')).toBeInTheDocument()
    expect(screen.queryByText('cache_clear_success')).not.toBeInTheDocument()
  })

  it('shows the freed bytes for a successful cleanup only when some were measured', () => {
    setCacheInfo()
    clearState.data = {
      status: 'success',
      filesDeleted: 2,
      bytesFreed: 2048,
      errors: 0,
      skippedPartitions: 0
    }

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_clear_success')).toBeInTheDocument()
    expect(screen.getByText(/^cache_clear_bytes_freed:/)).toBeInTheDocument()
  })

  it('does not present unmeasured freed bytes as a definite result', () => {
    setCacheInfo()
    clearState.data = {
      status: 'success',
      filesDeleted: 0,
      bytesFreed: 0,
      errors: 0,
      skippedPartitions: 0,
      defaultSessionCleared: true
    }

    render(<StorageSettingsSection />)

    expect(screen.getByText('cache_clear_success')).toBeInTheDocument()
    expect(screen.queryByText(/^cache_clear_bytes_freed:/)).not.toBeInTheDocument()
  })
})
