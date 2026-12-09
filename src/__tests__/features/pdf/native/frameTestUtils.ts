import { act } from '@testing-library/react'
import { vi } from 'vitest'

/**
 * Frame helpers for the native PDF tests.
 *
 * These suites stub `requestAnimationFrame`, so a frame runs only when the test
 * says so. The coalesced zoom channel and the resize refit both commit on a
 * frame, which means a plain `waitFor` would wait forever for a value only a
 * frame can produce. The polling loop lives here once; each suite keeps its own
 * frame bookkeeping and passes the two predicates it needs.
 */

export interface FakeAnimationFrames {
  /** Queued callbacks, in schedule order. Suites that inspect or drain stale
   * frames by hand read/splice this array directly. */
  callbacks: FrameRequestCallback[]
  /** The cancelAnimationFrame stub (a no-op, as in the suites' inline stubs). */
  cancelRaf: ReturnType<typeof vi.fn>
  /** Runs every queued callback inside `act`, clearing the queue first. */
  flush: () => void
  pendingCount: () => number
  waitForFrames: (check: () => void, timeoutMs?: number) => Promise<void>
}

/**
 * Installs the array-queue requestAnimationFrame stub several suites share:
 * callbacks queue until `flush()` runs them, and cancel is a no-op (a
 * cancelled callback still runs on flush — production guards, not the queue,
 * are what keep stale frames inert in those suites).
 */
export function installFakeAnimationFrames(): FakeAnimationFrames {
  const callbacks: FrameRequestCallback[] = []
  const cancelRaf = vi.fn()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    callbacks.push(cb)
    return callbacks.length
  })
  vi.stubGlobal('cancelAnimationFrame', cancelRaf)
  const flush = (): void => {
    const pending = callbacks.splice(0)
    act(() => {
      for (const cb of pending) cb(0)
    })
  }
  return {
    callbacks,
    cancelRaf,
    flush,
    pendingCount: () => callbacks.length,
    waitForFrames: (check, timeoutMs = 2000) =>
      waitForFramesWith(check, () => callbacks.length > 0, flush, timeoutMs)
  }
}

/** Let every already-queued microtask (and React update) settle. */
export async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

/**
 * Polls `check`, draining queued animation frames between attempts.
 *
 * `hasPendingFrames` decides whether a drain is needed and `flushPendingFrames`
 * runs it; both stay in the suite because each one stubs frames differently.
 * Gives up after `timeoutMs` and rethrows the last assertion error, so a
 * failure names the condition instead of a bare timeout.
 */
export async function waitForFramesWith(
  check: () => void,
  hasPendingFrames: () => boolean,
  flushPendingFrames: () => void | Promise<void>,
  timeoutMs = 2000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  for (;;) {
    await settle()
    if (hasPendingFrames()) {
      await flushPendingFrames()
      continue
    }
    try {
      check()
      return
    } catch (error) {
      lastError = error
    }
    if (Date.now() > deadline) throw lastError
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
  }
}
