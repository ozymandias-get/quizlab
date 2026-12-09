/**
 * Tests for the shared useDebouncedValue hook. Verifies the trailing-edge
 * semantics: the first update is delayed by `delayMs`, and rapid changes
 * within the window collapse into a single emit of the latest value.
 */
import { useDebouncedValue } from '@shared/hooks'

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The recurring a→b rerender setup, at a given trailing-edge delay. */
function renderDebounced(delayMs = 200) {
  return renderHook(({ value }) => useDebouncedValue(value, delayMs), {
    initialProps: { value: 'a' }
  })
}

describe('useDebouncedValue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the initial value synchronously', () => {
    const { result } = renderHook(() => useDebouncedValue('initial', 200))
    expect(result.current).toBe('initial')
  })

  it('emits only once the delay fully elapses', () => {
    const { result, rerender } = renderDebounced()
    rerender({ value: 'b' })
    // 199ms < 200ms — no emit yet
    act(() => {
      vi.advanceTimersByTime(199)
    })
    expect(result.current).toBe('a')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBe('b')
  })

  it('collapses rapid updates into a single trailing emit', () => {
    const { result, rerender } = renderDebounced()
    rerender({ value: 'b' })
    act(() => {
      vi.advanceTimersByTime(50)
    })
    rerender({ value: 'c' })
    act(() => {
      vi.advanceTimersByTime(50)
    })
    rerender({ value: 'd' })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    // Only the latest value 'd' is emitted, 'b' and 'c' are skipped
    expect(result.current).toBe('d')
  })

  it('cancels a pending update when the component unmounts', () => {
    const { rerender, unmount } = renderDebounced()
    rerender({ value: 'b' })
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    // The cleanup clears the pending timer, so nothing can fire afterwards.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('emits immediately when delayMs is 0', () => {
    const { result, rerender } = renderDebounced(0)
    rerender({ value: 'b' })
    // Synchronous branch: no timer needed
    expect(result.current).toBe('b')
  })

  it('preserves the latest value across debounce cycles', () => {
    const { result, rerender } = renderDebounced()
    rerender({ value: 'b' })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(result.current).toBe('b')
    rerender({ value: 'c' })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(result.current).toBe('c')
  })
})
