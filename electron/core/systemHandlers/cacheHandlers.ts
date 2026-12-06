/**
 * IPC surface for the app's cache: the single manual cleanup, per-partition
 * platform data reset, and the usage readout.
 *
 * Platform cache clearing and platform data reset are deliberately separate.
 * This file only reclaims cache directories; cookies, local storage, IndexedDB
 * and the rest of a platform's session are touched exclusively by the explicit
 * CLEAR_AI_MODEL_DATA handler behind its own confirmation.
 */
import { app, session } from 'electron'

import { GOOGLE_AI_WEB_SESSION_PARTITION } from '../../../shared/constants/googleAiWebApps.js'
import { failure, success } from '../../../shared/lib/typedIpc.js'
import type { CacheCleanupResult } from '../../../shared/types/electronApi.js'
import { APP_CONFIG } from '../../app/constants.js'
import { registerIpcHandler } from '../../core/typedIpcMain.js'
import { getCacheInfo, runManualCleanup } from '../cacheCleanup/index.js'
import { requireTrustedIpcSender } from '../ipcSecurity.js'
import { Logger } from '../logger.js'
import {
  clearSafeCacheDirectories,
  getCachedCacheInfo,
  getStoredPartitions,
  invalidateCacheInfo,
  isProtectedPartition,
  MODEL_STORAGE_TYPES,
  resolveAiModelPartition,
  setCachedCacheInfo
} from './cache.js'

const { IPC_CHANNELS } = APP_CONFIG
type PartitionStorageKind = (typeof APP_CONFIG.CLEANUP.PARTITION_STORAGE_TYPES)[number]

const SHARED_GOOGLE_PARTITION = GOOGLE_AI_WEB_SESSION_PARTITION.replace(/^persist:/, '')

async function clearPartitionCaches(
  partitions: Iterable<string>,
  storages: readonly PartitionStorageKind[],
  parallel = true
): Promise<void> {
  const clear = async (partition: string) => {
    const partitionSession = session.fromPartition(partition)
    await partitionSession.clearCache()
    await partitionSession.clearStorageData({ storages: [...storages] })
  }
  const list = [...partitions]
  if (parallel) {
    await Promise.all(list.map(clear))
    return
  }
  for (const partition of list) {
    await clear(partition)
  }
}

function isSharedGooglePartition(partition: string): boolean {
  return partition.replace(/^persist:/, '') === SHARED_GOOGLE_PARTITION
}

function classifyCleanup(
  filesDeleted: number,
  removedDirectories: number,
  errors: number
): CacheCleanupResult['status'] {
  if (errors === 0) return 'success'
  return filesDeleted > 0 || removedDirectories > 0 ? 'partial' : 'failed'
}

export function registerCacheHandlers(): void {
  registerIpcHandler(
    IPC_CHANNELS.CLEAR_CACHE,
    async () => {
      try {
        const userDataPath = app.getPath('userData')
        const allPartitions = [...(await getStoredPartitions(userDataPath))]
        // A live session, an actively used one, and the shared Google session
        // are all safe skips. They stay on disk and are reported as such.
        const partitions = allPartitions.filter(
          (partition) => !isProtectedPartition(partition) && !isSharedGooglePartition(partition)
        )
        const skippedPartitions = allPartitions.length - partitions.length

        await session.defaultSession.clearCache()

        const cleanup = await runManualCleanup(() =>
          clearSafeCacheDirectories(userDataPath, new Set(partitions))
        )
        invalidateCacheInfo()

        const errors = cleanup.errors + cleanup.blockedDirectories
        const result: CacheCleanupResult = {
          status: classifyCleanup(cleanup.filesDeleted, cleanup.removedDirectories, errors),
          filesDeleted: cleanup.filesDeleted,
          bytesFreed: cleanup.bytesFreed,
          errors,
          skippedPartitions
        }

        if (result.status !== 'success') {
          Logger.warn(
            `[IPC] CLEAR_CACHE finished ${result.status}: ${result.filesDeleted} files, ${result.bytesFreed} bytes, ${result.errors} errors, ${result.skippedPartitions} skipped partitions`
          )
        }

        return success(result)
      } catch (error) {
        invalidateCacheInfo()
        Logger.error('[IPC] Failed to clear cache:', error)
        return success<CacheCleanupResult>({
          status: 'failed',
          filesDeleted: 0,
          bytesFreed: 0,
          errors: 1,
          skippedPartitions: 0
        })
      }
    },
    requireTrustedIpcSender,
    failure('unauthorized', 'untrusted_ipc_sender')
  )

  registerIpcHandler(
    IPC_CHANNELS.CLEAR_AI_MODEL_DATA,
    async (_event, input: { id?: unknown; partition?: unknown }) => {
      try {
        const partition = resolveAiModelPartition(input || {})
        if (!partition) return success(false)

        if (isProtectedPartition(partition)) {
          Logger.warn(
            `[systemHandlers] Skipping CLEAR_AI_MODEL_DATA for protected partition "${partition}" — active sessions are using it`
          )
          return success(false)
        }

        const userDataPath = app.getPath('userData')
        const targetPartitions = new Set<string>([partition])

        await clearPartitionCaches(targetPartitions, MODEL_STORAGE_TYPES)
        await clearSafeCacheDirectories(userDataPath, targetPartitions, false)
        invalidateCacheInfo()

        return success(true)
      } catch (error) {
        invalidateCacheInfo()
        Logger.error('[IPC] Failed to clear model data:', error)
        return success(false)
      }
    },
    requireTrustedIpcSender,
    success(false)
  )

  registerIpcHandler(
    IPC_CHANNELS.CACHE_INFO,
    async () => {
      const cached = getCachedCacheInfo()
      if (cached) return success(cached)

      const now = Date.now()
      const info = await getCacheInfo()
      setCachedCacheInfo(info, now)
      return success(info)
    },
    requireTrustedIpcSender,
    failure('unauthorized', 'untrusted_ipc_sender')
  )
}
