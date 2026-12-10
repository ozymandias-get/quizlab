import { promises as fs } from 'fs'
import path from 'path'

import { GOOGLE_AI_WEB_SESSION_PARTITION } from '../../../shared/constants/googleAiWebApps.js'
import { APP_CONFIG } from '../../app/constants.js'
import { AI_REGISTRY, INACTIVE_PLATFORMS } from '../../features/ai/aiManager.js'
import type { getCacheInfo } from '../cacheCleanup/index.js'
import { getActivityCategory } from '../cacheRegistry.js'
import {
  isLivePartition,
  normalizePartitionKey,
  tryBeginPartitionCleanup
} from '../livePartitionRegistry.js'
import { Logger } from '../logger.js'
import { getPartitionDirectory, getPartitionDirectoryName } from '../partitionPaths.js'

const SAFE_CACHE_DIRS = APP_CONFIG.CLEANUP.SAFE_CACHE_DIRS
const MODEL_STORAGE_TYPES = [...APP_CONFIG.CLEANUP.PARTITION_STORAGE_TYPES] as const

export { MODEL_STORAGE_TYPES }

/**
 * A partition must be left untouched when a live guest owns it, or when its
 * recent activity makes it the working session of the user. The activity
 * category is only a hint; live ownership is the hard safety gate.
 */
export function isProtectedPartition(partition: string): boolean {
  return isLivePartition(partition) || getActivityCategory(partition) === 'active'
}

let cachedCacheInfo: Awaited<ReturnType<typeof getCacheInfo>> | null = null
let cachedCacheInfoTime = 0
const CACHE_INFO_TTL_MS = 2000

export function invalidateCacheInfo(): void {
  cachedCacheInfo = null
}

export function getCachedCacheInfo(): Awaited<ReturnType<typeof getCacheInfo>> | null {
  const now = Date.now()
  if (cachedCacheInfo && now - cachedCacheInfoTime < CACHE_INFO_TTL_MS) {
    return cachedCacheInfo
  }
  return null
}

export function setCachedCacheInfo(
  info: Awaited<ReturnType<typeof getCacheInfo>>,
  time: number
): void {
  cachedCacheInfo = info
  cachedCacheInfoTime = time
}

function getPartitionCacheRoot(userDataPath: string, partition: string): string | null {
  // A partition without a name addresses no folder at all.
  if (!getPartitionDirectoryName(partition)) return null

  return getPartitionDirectory(userDataPath, partition)
}

/** Windows keeps cache files mapped while Chromium is running, so a locked
 *  directory surfaces as EBUSY/EACCES/EPERM/ENOTEMPTY and may clear after the
 *  handle is released. A transient error is worth another attempt. */
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'ENOTEMPTY', 'ETXTBSY'])

async function fsRetry<T>(
  operation: () => Promise<T>,
  options?: { maxRetries?: number; baseDelayMs?: number }
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 3
  const baseDelayMs = options?.baseDelayMs ?? 200
  let lastError: Error | undefined
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation()
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
      const code = (err as NodeJS.ErrnoException)?.code
      if (!code || !RETRYABLE_FS_CODES.has(code)) throw lastError
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * Math.pow(2, attempt)))
      }
    }
  }
  throw lastError!
}

export interface SafeCacheDirectoryResult {
  /** Directories that existed and were removed. */
  removed: number
  /** Directories that did not exist. This is a no-op, not cleanup work. */
  missing: number
  /** Existing directories that stayed because they were locked/in use. */
  blocked: number
  /** Real filesystem errors other than `ENOENT` or a retryable lock. */
  errors: number
  /** Unique partitions left untouched because live/busy ownership won. */
  skippedPartitions: Set<string>
}

type DirectoryOutcome = 'removed' | 'missing' | 'blocked' | 'error'

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

function isRetryableFsError(error: unknown): boolean {
  const code = errorCode(error)
  return code !== undefined && RETRYABLE_FS_CODES.has(code)
}

/**
 * Removes one cache directory and reports what actually happened.
 *
 * `fs.rm(..., { force: true })` succeeds for a missing path, which would make
 * every absent target look like freed work. The lstat first separates "there
 * was nothing to remove" from a real removal; retryable Windows locks stay
 * `blocked`, and everything else is a real error.
 */
async function removeCacheDirectory(target: string): Promise<DirectoryOutcome> {
  let isSymlink = false
  try {
    isSymlink = (await fs.lstat(target)).isSymbolicLink()
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? 'missing' : 'error'
  }

  try {
    // Never let a link redirect a recursive delete outside the cache tree.
    if (isSymlink) await fs.unlink(target)
    else await fsRetry(() => fs.rm(target, { recursive: true, force: true }))
    return 'removed'
  } catch (error) {
    // A directory can disappear between lstat and rm; that is still a no-op.
    if (errorCode(error) === 'ENOENT') return 'missing'
    return isRetryableFsError(error) ? 'blocked' : 'error'
  }
}

/**
 * Clears the safe `Cache`/`Code Cache`/`GPUCache` directories.
 *
 * A cleanup lease is taken per partition for the whole destructive window, so
 * an attach that is resolving this partition waits instead of creating a guest
 * under a directory being removed. Partitions already live or owned by another
 * sweep are reported as skipped, never as failures.
 */
export async function clearSafeCacheDirectories(
  userDataPath: string,
  partitions: Set<string>,
  shouldIncludeRoot = true,
  heldPartitionLeases?: ReadonlySet<string>
): Promise<SafeCacheDirectoryResult> {
  const result: SafeCacheDirectoryResult = {
    removed: 0,
    missing: 0,
    blocked: 0,
    errors: 0,
    skippedPartitions: new Set<string>()
  }
  const failedTargets: string[] = []

  const record = (outcome: DirectoryOutcome, target: string) => {
    if (outcome === 'removed') result.removed += 1
    else if (outcome === 'missing') result.missing += 1
    else if (outcome === 'blocked') {
      result.blocked += 1
      failedTargets.push(target)
    } else {
      result.errors += 1
      failedTargets.push(target)
    }
  }

  const clearRootTargets = async (rootPath: string) => {
    for (const dirName of SAFE_CACHE_DIRS) {
      const target = path.join(rootPath, dirName)
      record(await removeCacheDirectory(target), target)
    }
  }

  if (shouldIncludeRoot) {
    await clearRootTargets(userDataPath)
  }

  for (const partition of partitions) {
    const partitionRoot = getPartitionCacheRoot(userDataPath, partition)
    if (!partitionRoot) continue

    const key = normalizePartitionKey(partition)
    const isAlreadyHeld = heldPartitionLeases?.has(key) === true
    const release = isAlreadyHeld ? null : tryBeginPartitionCleanup(partition)
    if (!isAlreadyHeld && !release) {
      result.skippedPartitions.add(key)
      continue
    }

    try {
      // Re-check after acquiring the lease. Attach now waits for us, but an
      // ownership path outside the AI view lifecycle must still be honoured.
      if (isLivePartition(partition)) {
        result.skippedPartitions.add(key)
        continue
      }
      await clearRootTargets(partitionRoot)
    } finally {
      release?.()
    }
  }

  if (failedTargets.length > 0) {
    Logger.warn(
      `[Cache] ${failedTargets.length} cache director${failedTargets.length === 1 ? 'y' : 'ies'} could not be removed:`,
      failedTargets
    )
  }

  return result
}

function normalizeClearablePartition(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const normalized = input.trim()
  if (!normalized || normalized.length > 128) return null
  if (
    normalized !== APP_CONFIG.PARTITIONS.AI &&
    normalized !== GOOGLE_AI_WEB_SESSION_PARTITION &&
    !/^persist:ai_[\w-]+$/i.test(normalized)
  ) {
    return null
  }
  return normalized
}

function getRegisteredAiPartition(id: unknown): string | null {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) return null
  const hasOwnKey = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key)
  if (hasOwnKey(AI_REGISTRY, id)) {
    return normalizeClearablePartition(AI_REGISTRY[id]?.partition)
  }
  if (hasOwnKey(INACTIVE_PLATFORMS, id)) {
    return normalizeClearablePartition(INACTIVE_PLATFORMS[id]?.partition)
  }
  return null
}

export function resolveAiModelPartition(input: {
  id?: unknown
  partition?: unknown
}): string | null {
  const registeredPartition = getRegisteredAiPartition(input.id)
  if (registeredPartition) return registeredPartition

  const partition = normalizeClearablePartition(input.partition)
  if (!partition) return null

  // The shared model partition and the Google web-session partition are not
  // tied to one platform.
  if (partition === APP_CONFIG.PARTITIONS.AI) return partition
  if (partition === GOOGLE_AI_WEB_SESSION_PARTITION) return partition

  // A custom platform is addressed by its own id. Requiring the partition to
  // belong to that id stops a mismatched renderer request (for example a
  // custom model sending the ChatGPT partition) from wiping another platform.
  const id = typeof input.id === 'string' ? input.id.trim() : ''
  if (id && (partition === `persist:ai_${id}` || partition === `persist:ai_custom_${id}`)) {
    return partition
  }

  return null
}

export function getAllPartitions(): Set<string> {
  const partitions = new Set<string>()

  if (APP_CONFIG.PARTITIONS.AI) partitions.add(APP_CONFIG.PARTITIONS.AI)

  for (const p of Object.values(AI_REGISTRY)) p.partition && partitions.add(p.partition)
  for (const p of Object.values(INACTIVE_PLATFORMS)) p.partition && partitions.add(p.partition)

  return partitions
}

/** Include persisted custom partitions that are not in the registry. */
export async function getStoredPartitions(userDataPath: string): Promise<Set<string>> {
  const partitions = new Set<string>()
  const registered = getAllPartitions()
  try {
    const entries = await fs.readdir(path.join(userDataPath, 'Partitions'), { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const partition = `persist:${entry.name}`
      if (registered.has(partition) || /^persist:ai_[a-z0-9_-]+$/i.test(partition)) {
        partitions.add(partition)
      }
    }
  } catch {
    // Do not create registered but unused sessions if the folder is unavailable.
  }
  return partitions
}
