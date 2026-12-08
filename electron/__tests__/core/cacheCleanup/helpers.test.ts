import { beforeEach, describe, expect, it, vi } from 'vitest'

import { formatBytes } from '../../../../src/shared/lib/formatUtils.js'

describe('formatBytes', () => {
  it('formats bytes as B', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1023)).toBe('1023 B')
  })

  it('clamps negative input to 0 B', () => {
    expect(formatBytes(-1)).toBe('0 B')
    expect(formatBytes(-512)).toBe('0 B')
  })

  it('formats kilobytes as KB', () => {
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 * 100)).toBe('100.0 KB')
  })

  it('formats megabytes as MB', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB')
    expect(formatBytes(1024 * 1024 * 100)).toBe('100.0 MB')
  })

  it('formats gigabytes as GB', () => {
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB')
    expect(formatBytes(1024 * 1024 * 1024 * 2.5)).toBe('2.5 GB')
  })
})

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
