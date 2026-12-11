/**
 * Shared Zustand store utilities.
 *
 * Reduces boilerplate for persisted stores.
 */
import { reportSuppressedError } from '@shared/lib/logger'

import { createJSONStorage } from 'zustand/middleware'

/**
 * Debounced localStorage adapter for high-frequency stores (e.g. sliders).
 * Coalesces rapid `setItem` calls (e.g. slider drag 60 Hz → 1 write per 250 ms)
 * via `setTimeout`, flushing the last pending write on `beforeunload` /
 * `visibilitychange` so no value is lost if the user closes mid-drag.
 */
export const createDebouncedStorageAdapter = <T>(delayMs = 250) => {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const pending = new Map<string, string>()

  const flush = (key: string) => {
    const pendingValue = pending.get(key)
    if (pendingValue !== undefined) {
      try {
        localStorage.setItem(key, pendingValue)
        pending.delete(key)
      } catch (error) {
        // The write failed (quota, blocked storage). Keeping the value pending
        // is what makes the next set/flush retry it; dropping it would make the
        // in-memory copy the only one and lose it on exit.
        reportSuppressedError('storage.debouncedFlush', { cause: error })
      }
    }
    const t = timers.get(key)
    if (t) {
      clearTimeout(t)
      timers.delete(key)
    }
  }

  const handleFlushAll = () => {
    for (const k of pending.keys()) flush(k)
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', handleFlushAll)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') handleFlushAll()
    })
  }

  const debouncedStorage = {
    getItem: (key: string): string | null => {
      // If a write is pending, return the pending value so getItem is consistent
      if (pending.has(key)) return pending.get(key) ?? null
      try {
        return localStorage.getItem(key)
      } catch {
        return null
      }
    },
    setItem: (key: string, value: string): void => {
      pending.set(key, value)
      const existing = timers.get(key)
      if (existing) clearTimeout(existing)
      const timer = setTimeout(() => flush(key), delayMs)
      timers.set(key, timer)
    },
    removeItem: (key: string): void => {
      const t = timers.get(key)
      if (t) {
        clearTimeout(t)
        timers.delete(key)
      }
      pending.delete(key)
      try {
        localStorage.removeItem(key)
      } catch {}
    }
  }

  return createJSONStorage<T>(() => debouncedStorage)
}
