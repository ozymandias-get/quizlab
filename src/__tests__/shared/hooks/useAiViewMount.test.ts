/**
 * Tests for useAiSurfaceMount — defers mounting the (expensive) content
 * element until either requestIdleCallback fires or 120ms elapses.
 */
import { useAiSurfaceMount } from '@shared/hooks/useAiViewMount'

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Runs `run` with the idle-callback globals stubbed, then restores them. */
function withIdleStubs(stubs: { ric?: unknown; cic?: unknown }, run: () => void): void {
  const w = window as any
  const originalRic = w.requestIdleCallback
  const originalCic = w.cancelIdleCallback
  if ('ric' in stubs) w.requestIdleCallback = stubs.ric
  if ('cic' in stubs) w.cancelIdleCallback = stubs.cic
  try {
    run()
  } finally {
    w.requestIdleCallback = originalRic
    w.cancelIdleCallback = originalCic
  }
}

describe('useAiSurfaceMount', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('mounts after 120ms when requestIdleCallback is unavailable', () => {
    withIdleStubs({ ric: undefined }, () => {
      const { result } = renderHook(() => useAiSurfaceMount())
      expect(result.current).toBe(false)

      act(() => {
        vi.advanceTimersByTime(120)
      })

      expect(result.current).toBe(true)
    })
  })

  it('does not mount if unmounted before the timer fires', () => {
    withIdleStubs({ ric: undefined }, () => {
      const { result, unmount } = renderHook(() => useAiSurfaceMount())
      expect(vi.getTimerCount()).toBe(1)

      // Unmount before the timer fires: the fallback timeout is cleared.
      unmount()
      expect(vi.getTimerCount()).toBe(0)

      // Advance the timer
      act(() => {
        vi.advanceTimersByTime(200)
      })

      // State should not have been updated (last state is false)
      expect(result.current).toBe(false)
    })
  })

  it('passes a 300ms timeout to requestIdleCallback', () => {
    const idleCallback = vi.fn()
    withIdleStubs({ ric: idleCallback }, () => {
      renderHook(() => useAiSurfaceMount())
      expect(idleCallback).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ timeout: 300 })
      )
    })
  })

  it('cancels requestIdleCallback on unmount', () => {
    const cancelIdleCallback = vi.fn()
    let idleId = 42
    const idleCallback = vi.fn(() => idleId)
    withIdleStubs({ ric: idleCallback, cic: cancelIdleCallback }, () => {
      const { unmount } = renderHook(() => useAiSurfaceMount())
      unmount()
      expect(cancelIdleCallback).toHaveBeenCalledWith(idleId)
    })
  })
})
