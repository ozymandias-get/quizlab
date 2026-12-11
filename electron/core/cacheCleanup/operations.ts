import { promises as fs } from 'fs'
import path from 'path'

import { APP_CONFIG } from '../../app/constants.js'
import { collectExpiredFiles, getDirectorySize, measureCacheBreakdown } from '../cacheMonitor.js'
import {
  compareEvictionPriority,
  getActivityCategory,
  getCacheRules,
  isManagedCachePartition
} from '../cacheRegistry.js'
import {
  isLivePartition,
  normalizePartitionKey,
  tryBeginPartitionCleanup
} from '../livePartitionRegistry.js'
import { Logger } from '../logger.js'
import { getPartitionDirectoryName } from '../partitionPaths.js'
import { deleteBatch } from './cacheCleanupHelpers.js'

const {
  MAX_TOTAL_CACHE_BYTES,
  MAX_PARTITION_CACHE_BYTES,
  CACHE_FILE_TTL_MS,
  BATCH_DELETE_SIZE,
  BATCH_DELETE_SIZE_HEAVY,
  SAFE_CACHE_DIRS
} = APP_CONFIG.CLEANUP

async function cleanupExpiredCacheFiles(
  userDataPath: string,
  skippedPartitions?: Set<string>
): Promise<{ deleted: number; freed: number; errors: number }> {
  let totalDeleted = 0
  let totalFreed = 0
  let totalErrors = 0

  const rules = getCacheRules()
  for (const rule of rules) {
    if (!rule.ttlMs) continue

    const partitionKey = rule.partitionKey
    const release = partitionKey ? tryBeginPartitionCleanup(partitionKey) : null
    if (partitionKey && !release) {
      skippedPartitions?.add(normalizePartitionKey(partitionKey))
      continue
    }

    try {
      // A live guest still has its cache mapped. Deleting expired files under
      // it would remove data the running page can be actively reading or
      // rewriting. Re-check after taking the lease: attach is now waiting, but
      // an ownership path outside the attach lifecycle must still be respected.
      if (partitionKey && isLivePartition(partitionKey)) {
        skippedPartitions?.add(normalizePartitionKey(partitionKey))
        continue
      }

      const dirPath = path.join(userDataPath, rule.relativePath)
      try {
        const stat = await fs.lstat(dirPath)
        if (!stat.isDirectory()) continue
      } catch {
        continue
      }

      const expired = await collectExpiredFiles(dirPath, userDataPath, rule.ttlMs)
      if (expired.length === 0) continue

      // Collection is asynchronous. If ownership changed while it ran, stop
      // before the first destructive operation instead of trusting the earlier
      // check.
      if (partitionKey && isLivePartition(partitionKey)) {
        skippedPartitions?.add(normalizePartitionKey(partitionKey))
        continue
      }

      const sorted = expired.sort((a, b) => a.mtimeMs - b.mtimeMs)
      const batchSize = sorted.length > 100 ? BATCH_DELETE_SIZE_HEAVY : BATCH_DELETE_SIZE

      for (let i = 0; i < sorted.length; i += batchSize) {
        if (partitionKey && isLivePartition(partitionKey)) {
          skippedPartitions?.add(normalizePartitionKey(partitionKey))
          break
        }
        const batch = sorted.slice(i, i + batchSize)
        const result = await deleteBatch(batch, userDataPath, batchSize)
        totalDeleted += result.deleted
        totalFreed += result.freed
        totalErrors += result.errors

        if (i + batchSize < sorted.length) {
          await new Promise((resolve) => setImmediate(resolve))
        }
      }
    } finally {
      release?.()
    }
  }

  return { deleted: totalDeleted, freed: totalFreed, errors: totalErrors }
}

async function trimPartitionCache(
  partitionKey: string,
  targetBytes: number,
  userDataPath: string,
  batchSize: number,
  skippedPartitions?: Set<string>
): Promise<{ deleted: number; freed: number; errors: number }> {
  let totalDeleted = 0
  let totalFreed = 0
  let totalErrors = 0

  // Defence in depth: the size sweep filters this before calling, but the
  // helper must never trim a partition that a live guest still owns.
  const release = tryBeginPartitionCleanup(partitionKey)
  if (!release || isLivePartition(partitionKey)) {
    release?.()
    skippedPartitions?.add(normalizePartitionKey(partitionKey))
    Logger.warn(`[CacheCleanup] Skipping live or busy partition ${partitionKey} during trim`)
    return { deleted: 0, freed: 0, errors: 0 }
  }

  try {
    const dirName = getPartitionDirectoryName(partitionKey)
    const dirs = SAFE_CACHE_DIRS.map((dir) => path.join(userDataPath, 'Partitions', dirName, dir))
    const sizes = await Promise.all(dirs.map((dir) => getDirectorySize(dir)))
    let currentSize = sizes.reduce((total, size) => total + size.totalBytes, 0)
    const files = (await Promise.all(dirs.map((dir) => collectExpiredFiles(dir, userDataPath, 0))))
      .flat()
      .sort((a, b) => a.mtimeMs - b.mtimeMs)

    // Measurement and collection both await. Ownership may have changed in a
    // path that does not use the attach lifecycle; do not delete under it.
    if (isLivePartition(partitionKey)) {
      skippedPartitions?.add(normalizePartitionKey(partitionKey))
      return { deleted: totalDeleted, freed: totalFreed, errors: totalErrors }
    }

    for (let i = 0; i < files.length && currentSize > targetBytes; i += batchSize) {
      if (isLivePartition(partitionKey)) {
        skippedPartitions?.add(normalizePartitionKey(partitionKey))
        break
      }
      const result = await deleteBatch(files.slice(i, i + batchSize), userDataPath, batchSize)
      totalDeleted += result.deleted
      totalFreed += result.freed
      totalErrors += result.errors
      currentSize -= result.freed
      if (i + batchSize < files.length) await new Promise((resolve) => setImmediate(resolve))
    }

    return { deleted: totalDeleted, freed: totalFreed, errors: totalErrors }
  } finally {
    release()
  }
}

async function enforceSizeLimits(
  userDataPath: string,
  skippedPartitions?: Set<string>
): Promise<{ deleted: number; freed: number; errors: number }> {
  let totalDeleted = 0
  let totalFreed = 0
  let totalErrors = 0

  const breakdown = await measureCacheBreakdown()

  if (breakdown.total <= MAX_TOTAL_CACHE_BYTES) {
    return { deleted: 0, freed: 0, errors: 0 }
  }

  const excessBytes = breakdown.total - MAX_TOTAL_CACHE_BYTES
  let bytesToFree = excessBytes
  const batchSize = BATCH_DELETE_SIZE_HEAVY

  // Akıllı eviction: soğuk > pasif > aktif, aynı kategoride büyük önce.
  // Only app-managed partitions are eligible, and a live guest always wins over
  // its activity category: the category is a recent-use hint, not ownership.
  const partitionEntries = Object.entries(breakdown.partitionCaches)
    .filter(([key]) => {
      if (!isManagedCachePartition(key)) return false
      if (isLivePartition(key)) {
        skippedPartitions?.add(normalizePartitionKey(key))
        return false
      }
      return true
    })
    .map(([key, size]) => ({ key, size, category: getActivityCategory(key) }))
    .sort(compareEvictionPriority)

  const remainingSizes = new Map(partitionEntries.map(({ key, size }) => [key, size]))

  // 1. Önce limiti aşan partition'ları hedefle (soğuk öncelikli)
  for (const { key, size } of partitionEntries) {
    if (bytesToFree <= 0) break
    if (size <= MAX_PARTITION_CACHE_BYTES) continue

    const targetBytes = Math.max(MAX_PARTITION_CACHE_BYTES, size - bytesToFree)
    Logger.info(
      `[enforceSizeLimits] Trimming over-limit ${key} (${(size / 1024 / 1024).toFixed(1)}MB → ${(targetBytes / 1024 / 1024).toFixed(1)}MB, cat=${getActivityCategory(key)})`
    )
    const result = await trimPartitionCache(
      key,
      targetBytes,
      userDataPath,
      batchSize,
      skippedPartitions
    )
    totalDeleted += result.deleted
    totalFreed += result.freed
    totalErrors += result.errors
    bytesToFree -= result.freed
    remainingSizes.set(key, Math.max(0, (remainingSizes.get(key) ?? size) - result.freed))
  }

  // 2. Hala fazla varsa, tüm partition'lardan soğuk öncelikli tam temizlik
  if (bytesToFree > 0) {
    for (const { key } of partitionEntries) {
      if (bytesToFree <= 0) break
      // Aktif partition'lar için sadece %50'sini hedefle, soğuk/pasif için tamamı
      const cat = getActivityCategory(key)
      const isAggressiveCleanup = cat === 'cold' || cat === 'passive'
      const current = remainingSizes.get(key) ?? breakdown.partitionCaches[key]
      const target = isAggressiveCleanup ? 0 : Math.floor(current * 0.5)
      // Aktif ve zaten küçükse atla
      if (!isAggressiveCleanup && current < 20 * 1024 * 1024) continue
      Logger.info(
        `[enforceSizeLimits] Aggressive trim ${key} (cat=${cat}) → target ${target} bytes`
      )
      const result = await trimPartitionCache(
        key,
        target,
        userDataPath,
        batchSize,
        skippedPartitions
      )
      totalDeleted += result.deleted
      totalFreed += result.freed
      totalErrors += result.errors
      bytesToFree -= result.freed
    }
  }

  if (bytesToFree > 0) {
    const rootDirs = SAFE_CACHE_DIRS.map((dir) => ({
      dir,
      size:
        dir === 'Cache'
          ? breakdown.chromiumCache
          : dir === 'Code Cache'
            ? breakdown.codeCache
            : breakdown.gpuCache
    })).sort((a, b) => a.size - b.size)

    for (const { dir } of rootDirs) {
      if (bytesToFree <= 0) break

      const dirPath = path.join(userDataPath, dir)
      const expired = await collectExpiredFiles(dirPath, userDataPath, CACHE_FILE_TTL_MS / 2)

      const sorted = expired.sort((a, b) => a.mtimeMs - b.mtimeMs)
      for (let i = 0; i < sorted.length && bytesToFree > 0; i += batchSize) {
        const batch = sorted.slice(i, i + batchSize)
        const result = await deleteBatch(batch, userDataPath, batchSize)
        totalDeleted += result.deleted
        totalFreed += result.freed
        totalErrors += result.errors
        // Account ACTUALLY freed bytes (locked files may fail to delete);
        // subtracting the planned size would stop early while pressure remains.
        bytesToFree -= result.freed

        if (i + batchSize < sorted.length) {
          await new Promise((resolve) => setImmediate(resolve))
        }
      }
    }
  }

  if (bytesToFree > 0) {
    // The sweep could not reach the budget. This is not a silent success: keep
    // the pressure on record so the next tick and the logs agree with reality.
    Logger.warn(
      `[enforceSizeLimits] ${Math.ceil(bytesToFree / 1024 / 1024)}MB still over budget after cleanup; live or protected partitions were skipped`
    )
  }

  return { deleted: totalDeleted, freed: totalFreed, errors: totalErrors }
}

export { cleanupExpiredCacheFiles, enforceSizeLimits, trimPartitionCache }
