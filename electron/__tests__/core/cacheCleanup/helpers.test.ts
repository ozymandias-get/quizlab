import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('safeDeleteFile', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('returns false for paths outside userData', async () => {
    const { safeDeleteFile } = await import('../../../core/cacheCleanup/cacheCleanupHelpers.js')
    const result = await safeDeleteFile('/etc/passwd', '/tmp/userdata')
    expect(result).toBe(false)
  })

  it('returns false for protected paths', async () => {
    const { safeDeleteFile } = await import('../../../core/cacheCleanup/cacheCleanupHelpers.js')
    const result = await safeDeleteFile('/tmp/userdata/Config', '/tmp/userdata')
    expect(result).toBe(false)
  })

  it('returns false for non-existent files', async () => {
    const { safeDeleteFile } = await import('../../../core/cacheCleanup/cacheCleanupHelpers.js')
    const result = await safeDeleteFile('/tmp/userdata/nonexistent.txt', '/tmp/userdata')
    expect(result).toBe(false)
  })
})

describe('missing-path entry points', () => {
  // deleteBatch / cleanupOrphanedTempFiles report the same {deleted, freed,
  // errors} tally, so one table pins both: each must report zero work instead
  // of throwing on a path that is not there.
  it.each([
    [
      'deleteBatch',
      (helpers: typeof import('../../../core/cacheCleanup/cacheCleanupHelpers.js')) =>
        helpers.deleteBatch([], '/tmp/userdata')
    ],
    [
      'cleanupOrphanedTempFiles',
      (helpers: typeof import('../../../core/cacheCleanup/cacheCleanupHelpers.js')) =>
        helpers.cleanupOrphanedTempFiles('/tmp/userdata/nonexistent')
    ]
  ])('%s reports zero work for a missing path', async (_name, call) => {
    const helpers = await import('../../../core/cacheCleanup/cacheCleanupHelpers.js')
    await expect(call(helpers)).resolves.toEqual({ deleted: 0, freed: 0, errors: 0 })
  })
})
