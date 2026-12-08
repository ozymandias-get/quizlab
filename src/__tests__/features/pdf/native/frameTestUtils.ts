import { act } from '@testing-library/react'

/**
 * Frame helpers for the native PDF tests.
 *
 * These suites stub `requestAnimationFrame`, so a frame runs only when the test
 * says so. The coalesced zoom channel and the resize refit both commit on a
 * frame, which means a plain `waitFor` would wait forever for a value only a
 * frame can produce. The polling loop lives here once; each suite keeps its own
 * frame bookkeeping and passes the two predicates it needs.
 */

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
