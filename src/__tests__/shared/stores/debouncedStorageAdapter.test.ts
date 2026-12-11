/**
 * The debounced localStorage adapter.
 *
 * The adapter is what makes a slider drag write once instead of 60 times, so
 * the behaviour worth pinning is not "it writes" but "a refused write is not
 * dropped on the floor".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reportSuppressedError = vi.fn()
vi.mock('@shared/lib/logger', () => ({ reportSuppressedError }))

const { createDebouncedStorageAdapter } = await import('@shared/stores/storeUtils')

const storageOf = (adapter: ReturnType<typeof createDebouncedStorageAdapter>) =>
  // `createJSONStorage` wraps the adapter: the raw object is what zustand calls.
  adapter as unknown as {
    getItem: (key: string) => string | null
    setItem: (key: string, value: string) => void
    removeItem: (key: string) => void
  }

describe('createDebouncedStorageAdapter', () => {
  const store = new Map<string, string>()
  let setItemSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    store.clear()
    reportSuppressedError.mockReset()
    setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation((key: string, value: string) => {
        store.set(key, value)
      })
  })

  afterEach(() => {
    setItemSpy.mockRestore()
    vi.useRealTimers()
  })

  it('coalesces rapid writes into one', () => {
    const storage = storageOf(createDebouncedStorageAdapter(250))
    storage.setItem('k', 'a')
    storage.setItem('k', 'b')
    expect(setItemSpy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(250)
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(JSON.parse(store.get('k') ?? 'null')).toBe('b')
  })

  it('keeps the value and reports the failure when the write is refused', () => {
    const storage = storageOf(createDebouncedStorageAdapter(250))
    setItemSpy.mockImplementationOnce(() => {
      throw new Error('QuotaExceededError')
    })

    storage.setItem('k', 'v')
    vi.advanceTimersByTime(250)

    expect(reportSuppressedError).toHaveBeenCalledWith('storage.debouncedFlush', {
      cause: expect.any(Error)
    })
    // The value is still the pending one, so a later flush can write it.
    expect(storage.getItem('k')).toBe('v')
    expect(store.has('k')).toBe(false)

    storage.setItem('k', 'v2')
    vi.advanceTimersByTime(250)
    expect(JSON.parse(store.get('k') ?? 'null')).toBe('v2')
  })
})
