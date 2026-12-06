/**
 * CACHE-04 regression: a partition that is still owned by a live guest must not
 * be swept, even when its activity category says it has been idle long enough
 * for the TTL to expire. `trimPartitionCache` is also tested directly so the
 * size-limit path cannot bypass the ownership check.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))

import {
  cleanupExpiredCacheFiles,
  trimPartitionCache
} from '@electron/core/cacheCleanup/operations'
import {
  registerLivePartition,
  resetLivePartitionsForTest
} from '@electron/core/livePartitionRegistry'

const OLD_MS = Date.now() - 8 * 24 * 60 * 60 * 1000

async function makeOldCacheFile(root: string, partition: string, dir = 'Cache'): Promise<string> {
  const cacheDir = path.join(root, 'Partitions', partition, dir)
  await fs.mkdir(cacheDir, { recursive: true })
  const file = path.join(cacheDir, 'entry')
  await fs.writeFile(file, '0123456789ab')
  await fs.utimes(file, new Date(OLD_MS), new Date(OLD_MS))
  return file
}

afterEach(() => {
  resetLivePartitionsForTest()
})

describe('live partition safety', () => {
  it('does not delete expired files from a live partition', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quizlab-live-ttl-'))
    try {
      const file = await makeOldCacheFile(root, 'ai_chatgpt')
      const release = registerLivePartition('persist:ai_chatgpt')

      const liveResult = await cleanupExpiredCacheFiles(root)
      expect(liveResult.deleted).toBe(0)
      await expect(fs.access(file)).resolves.toBeUndefined()

      release()
      const idleResult = await cleanupExpiredCacheFiles(root)
      expect(idleResult.deleted).toBe(1)
      await expect(fs.access(file)).rejects.toThrow()
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('refuses to trim a live partition even when a caller asks for it', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quizlab-live-trim-'))
    try {
      const file = await makeOldCacheFile(root, 'ai_chatgpt')
      const release = registerLivePartition('persist:ai_chatgpt')

      await expect(trimPartitionCache('ai_chatgpt', 0, root, 1)).resolves.toEqual({
        deleted: 0,
        freed: 0,
        errors: 0
      })
      await expect(fs.access(file)).resolves.toBeUndefined()

      release()
      const result = await trimPartitionCache('ai_chatgpt', 0, root, 1)
      expect(result.deleted).toBe(1)
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
