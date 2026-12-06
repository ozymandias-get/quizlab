/**
 * Automatic and manual sweeps share the same cache tree. They must not delete
 * concurrently: a file removed by one run would be counted as a lock/error by
 * the other and the freed-byte totals would double-count.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/mock-userData' } }))

interface Tracker {
  active: number
  maxActive: number
}

const tracker = vi.hoisted<Tracker>(() => ({ active: 0, maxActive: 0 }))

async function step(): Promise<{ deleted: number; freed: number; errors: number }> {
  tracker.active += 1
  tracker.maxActive = Math.max(tracker.maxActive, tracker.active)
  await new Promise((resolve) => setTimeout(resolve, 5))
  tracker.active -= 1
  return { deleted: 0, freed: 0, errors: 0 }
}

vi.mock('../../../core/cacheCleanup/operations.js', () => ({
  cleanupExpiredCacheFiles: step,
  enforceSizeLimits: step
}))

vi.mock('../../../core/cacheCleanup/cacheCleanupHelpers.js', () => ({
  cleanupOrphanedTempFiles: step,
  formatBytes: String
}))

const { runIdleCleanup, runManualCleanup } = await import('../../../core/cacheCleanup/index.js')

describe('cleanup lock', () => {
  it('runs a manual and an idle sweep one after the other', async () => {
    tracker.active = 0
    tracker.maxActive = 0

    await Promise.all([runIdleCleanup(), runManualCleanup()])

    expect(tracker.maxActive).toBe(1)
  })

  it('keeps the queue usable after a cleanup rejects', async () => {
    await expect(
      runManualCleanup(async () => {
        throw new Error('prelude failed')
      })
    ).rejects.toThrow('prelude failed')

    await expect(runManualCleanup()).resolves.toMatchObject({
      filesDeleted: 0,
      bytesFreed: 0,
      errors: 0
    })
  })
})
