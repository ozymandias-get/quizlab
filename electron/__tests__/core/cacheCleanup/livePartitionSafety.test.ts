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

const gate = vi.hoisted(() => ({
  armed: false,
  target: '',
  entered: null as null | (() => void),
  release: null as null | (() => void),
  measureOverride: null as null | Record<string, unknown>
}))

vi.mock('@electron/core/cacheMonitor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@electron/core/cacheMonitor')>()
  return {
    ...actual,
    measureCacheBreakdown: async (...args: Parameters<typeof actual.measureCacheBreakdown>) => {
      if (gate.measureOverride) return gate.measureOverride as never
      return actual.measureCacheBreakdown(...args)
    },
    collectExpiredFiles: async (
      ...args: Parameters<typeof actual.collectExpiredFiles>
    ): Promise<Awaited<ReturnType<typeof actual.collectExpiredFiles>>> => {
      const entries = await actual.collectExpiredFiles(...args)
      if (gate.armed && String(args[0]).includes(gate.target)) {
        gate.armed = false
        gate.entered?.()
        await new Promise<void>((resolve) => {
          gate.release = resolve
        })
      }
      return entries
    }
  }
})

import {
  cleanupExpiredCacheFiles,
  enforceSizeLimits,
  trimPartitionCache
} from '@electron/core/cacheCleanup/operations'
import {
  registerLivePartition,
  resetLivePartitionsForTest
} from '@electron/core/livePartitionRegistry'

const OLD_MS = Date.now() - 8 * 24 * 60 * 60 * 1000
const MAX_TOTAL_CACHE_BYTES = 1024 * 1024 * 1024

async function makeOldCacheFile(root: string, partition: string, dir = 'Cache'): Promise<string> {
  const cacheDir = path.join(root, 'Partitions', partition, dir)
  await fs.mkdir(cacheDir, { recursive: true })
  const file = path.join(cacheDir, 'entry')
  await fs.writeFile(file, '0123456789ab')
  await fs.utimes(file, new Date(OLD_MS), new Date(OLD_MS))
  return file
}

afterEach(() => {
  gate.armed = false
  gate.entered = null
  gate.release = null
  gate.measureOverride = null
  resetLivePartitionsForTest()
})

function armGate(target: string): Promise<void> {
  gate.armed = true
  gate.target = target
  return new Promise<void>((resolve) => {
    gate.entered = resolve
  })
}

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

  it('keeps expired files when ownership changes during collection', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quizlab-live-ttl-race-'))
    try {
      const file = await makeOldCacheFile(root, 'ai_chatgpt')
      const entered = armGate('ai_chatgpt')

      const cleanup = cleanupExpiredCacheFiles(root)
      await entered

      const release = registerLivePartition('persist:ai_chatgpt')
      gate.release?.()
      const result = await cleanup

      expect(result.deleted).toBe(0)
      await expect(fs.access(file)).resolves.toBeUndefined()
      release()
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('keeps files when ownership changes during size measurement', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quizlab-live-trim-race-'))
    try {
      const file = await makeOldCacheFile(root, 'ai_chatgpt')
      const entered = armGate('ai_chatgpt')

      const trim = trimPartitionCache('ai_chatgpt', 0, root, 1)
      await entered

      const release = registerLivePartition('persist:ai_chatgpt')
      gate.release?.()
      const result = await trim

      expect(result.deleted).toBe(0)
      await expect(fs.access(file)).resolves.toBeUndefined()
      release()
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('does not trim a live partition through the size-limit sweep', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quizlab-live-enforce-'))
    try {
      const file = await makeOldCacheFile(root, 'ai_chatgpt')
      const release = registerLivePartition('persist:ai_chatgpt')
      gate.measureOverride = {
        chromiumCache: 0,
        codeCache: 0,
        gpuCache: 0,
        partitionCaches: { ai_chatgpt: 200 * 1024 * 1024 },
        tempFiles: 0,
        total: MAX_TOTAL_CACHE_BYTES + 200 * 1024 * 1024
      }
      const skipped = new Set<string>()

      const result = await enforceSizeLimits(root, skipped)

      expect(result.deleted).toBe(0)
      expect([...skipped]).toEqual(['ai_chatgpt'])
      await expect(fs.access(file)).resolves.toBeUndefined()
      release()
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
