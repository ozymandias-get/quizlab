import { act } from '@testing-library/react'
import { vi } from 'vitest'

import { FakeAnnotationLayer } from './nativeAnnotationLayerDouble'
import { FakeTextLayer } from './nativeTextLayerDouble'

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
  /** Queued callbacks, in schedule order (array mode). Suites that inspect or
   * drain stale frames by hand read/splice this array directly. */
  callbacks: FrameRequestCallback[]
  /** Pending frames by id (map mode only); ids are monotonic. */
  pending?: Map<number, FrameRequestCallback>
  /** The cancelAnimationFrame stub (a no-op in array mode, as in the suites'
   * inline stubs; removes the pending frame in map mode). */
  cancelRaf: ReturnType<typeof vi.fn>
  /** Runs every queued callback inside `act` (unless `act: false`), clearing
   * the queue first. Act-less suites are already inside an `act` at the
   * flush site, so wrapping again would change batching. */
  flush: (options?: { act?: boolean }) => void
  pendingCount: () => number
  waitForFrames: (check: () => void, timeoutMs?: number) => Promise<void>
  /** Runs frames until the viewer stops producing them, so fit scale commits. */
  drain: () => Promise<void>
  /** Polls `check`, draining frames between attempts (see `drain`). */
  waitForDrained: (check: () => void, timeoutMs?: number) => Promise<void>
}

/**
 * Installs the requestAnimationFrame stub several suites share: callbacks
 * queue until `flush()` runs them. Array mode (default) keeps the suites'
 * no-op cancel — a cancelled callback still runs on flush, and production
 * guards, not the queue, keep stale frames inert there. Map mode gives each
 * frame a monotonic id and cancel removes it.
 */
export function installFakeAnimationFrames(
  options: { queue?: 'array' | 'map' } = {}
): FakeAnimationFrames {
  const useMap = options.queue === 'map'
  const callbacks: FrameRequestCallback[] = []
  const pending = useMap ? new Map<number, FrameRequestCallback>() : undefined
  let nextId = 1
  const cancelRaf = useMap
    ? vi.fn((id: number) => {
        pending?.delete(id)
      })
    : vi.fn()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    if (pending) {
      const id = nextId++
      pending.set(id, cb)
      return id
    }
    callbacks.push(cb)
    return callbacks.length
  })
  vi.stubGlobal('cancelAnimationFrame', cancelRaf)
  const pendingCount = (): number => pending?.size ?? callbacks.length
  const flush = (options?: { act?: boolean }): void => {
    const run = (fn: () => void): void => {
      if (options?.act === false) fn()
      else act(fn)
    }
    if (pending) {
      const frames = [...pending.entries()]
      pending.clear()
      run(() => {
        for (const [, cb] of frames) cb(0)
      })
      return
    }
    const queued = callbacks.splice(0)
    run(() => {
      for (const cb of queued) cb(0)
    })
  }
  const drain = async (): Promise<void> => {
    for (let i = 0; i < 12; i++) {
      await settle()
      if (pendingCount() === 0) continue
      flush()
    }
    await settle()
  }
  const waitForDrained = async (check: () => void, timeoutMs = 2000): Promise<void> => {
    const deadline = Date.now() + timeoutMs
    let lastError: unknown
    for (;;) {
      await drain()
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
  return {
    callbacks,
    pending,
    cancelRaf,
    flush,
    pendingCount,
    waitForFrames: (check, timeoutMs = 2000) =>
      waitForFramesWith(check, () => pendingCount() > 0, flush, timeoutMs),
    drain,
    waitForDrained
  }
}

/**
 * The per-test reset every native-viewer suite starts with, in the original
 * order: clear mocks, reset both layer doubles, install the frame stub.
 */
export function resetNativeViewerTestDoubles(): FakeAnimationFrames {
  vi.clearAllMocks()
  FakeTextLayer.reset()
  FakeAnnotationLayer.reset()
  return installFakeAnimationFrames()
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
async function waitForFramesWith(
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
