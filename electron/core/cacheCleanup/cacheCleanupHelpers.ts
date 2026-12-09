import { promises as fs } from 'fs'
import path from 'path'

import { APP_CONFIG } from '../../app/constants.js'
import type { CacheFileEntry } from '../cacheMonitor.js'
import { isProtectedPath, isSymlinkSafe } from '../cacheRegistry.js'

const { BATCH_DELETE_SIZE, TEMP_FILE_TTL_MS } = APP_CONFIG.CLEANUP

function isWithinUserData(targetPath: string, userDataPath: string): boolean {
  const resolved = path.resolve(targetPath)
  const normalized = path.normalize(resolved)
  const userNormalized = path.normalize(userDataPath)
  return normalized.startsWith(userNormalized + path.sep) || normalized === userNormalized
}

export async function safeDeleteFile(filePath: string, userDataPath: string): Promise<boolean> {
  try {
    if (!isWithinUserData(filePath, userDataPath)) return false
    if (isProtectedPath(filePath, userDataPath)) return false

    const stat = await fs.lstat(filePath)
    if (stat.isSymbolicLink()) {
      if (!isSymlinkSafe(filePath)) return false
      await fs.unlink(filePath)
      return true
    }

    await fs.rm(filePath, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

export async function deleteBatch(
  files: CacheFileEntry[],
  userDataPath: string,
  batchSize: number = BATCH_DELETE_SIZE
): Promise<{ deleted: number; freed: number; errors: number }> {
  let deleted = 0
  let freed = 0
  let errors = 0

  const batch = files.slice(0, batchSize)
  const results = await Promise.allSettled(
    batch.map(async (file) => {
      const isDeleted = await safeDeleteFile(file.absolutePath, userDataPath)
      if (isDeleted) {
        deleted++
        freed += file.size
      } else {
        errors++
      }
    })
  )

  errors += results.filter((r) => r.status === 'rejected').length
  return { deleted, freed, errors }
}

export async function cleanupOrphanedTempFiles(
  userDataPath: string
): Promise<{ deleted: number; freed: number; errors: number }> {
  let totalDeleted = 0
  let totalFreed = 0
  let totalErrors = 0
  const now = Date.now()

  try {
    const entries = await fs.readdir(userDataPath, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!entry.name.endsWith('.tmp')) continue

      const tmpPath = path.join(userDataPath, entry.name)
      try {
        const stat = await fs.lstat(tmpPath)
        if (stat.isSymbolicLink()) continue

        if (now - stat.mtimeMs > TEMP_FILE_TTL_MS) {
          const isDeleted = await safeDeleteFile(tmpPath, userDataPath)
          if (isDeleted) {
            totalDeleted++
            totalFreed += stat.size
          } else {
            totalErrors++
          }
        }
      } catch {
        totalErrors++
      }
    }
  } catch {
    // Not accessible
  }

  return { deleted: totalDeleted, freed: totalFreed, errors: totalErrors }
}
