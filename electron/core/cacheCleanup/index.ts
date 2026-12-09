import { app } from 'electron'

import { formatBytes } from '../../../src/shared/lib/formatUtils.js'
import { APP_CONFIG } from '../../app/constants.js'
import { measureCacheBreakdown } from '../cacheMonitor.js'
import { Logger } from '../logger.js'
import { SerialTaskQueue } from '../serialTaskQueue.js'
import { cleanupOrphanedTempFiles } from './cacheCleanupHelpers.js'
import { isIdleState } from './idle.js'
import { cleanupExpiredCacheFiles, enforceSizeLimits } from './operations.js'
import type { CacheInfo, CleanupResult } from './types.js'

export { startIdleDetection, stopIdleDetection } from './idle.js'
export type { CacheInfo, CleanupResult } from './types.js'

const { MAX_TOTAL_CACHE_BYTES } = APP_CONFIG.CLEANUP
const STARTUP_CLEANUP_COOLDOWN_MS = 4 * 60 * 60 * 1000 // 4 saat

let lastCleanupTime: number | null = null
let startupCleanupCooldownUntil = 0

/**
 * Serialises the sweeps that touch the same cache tree.
 *
 * Automatic runs (startup, idle, quick check) and a manual clear can overlap;
 * without a shared queue both would delete the same files, count a lock caused
 * by the other sweep as a real error, and report inflated freed bytes. The
 * queue is process-local and promise-based, so it adds no polling or worker.
 */
const cleanupQueue = new SerialTaskQueue()

function runWithCleanupLock<T>(task: () => Promise<T>): Promise<T> {
  return cleanupQueue.run(task)
}

function buildResult(
  filesDeleted: number,
  bytesFreed: number,
  errors: number,
  duration: number
): CleanupResult {
  return { filesDeleted, bytesFreed, errors, duration }
}

/**
 * Hafif foreground kontrolü: sadece toplam boyut ölçülür,
 * limit aşıldıysa enforceSizeLimits çalıştırılır.
 * Tam TTL taraması yapılmaz — idle/manual cleanup'e bırakılır.
 *
 * `knownTotalBytes` verildiğinde ölçüm tekrarlanmaz: çağıran zaten aynı ağacı
 * taradıysa (ör. akıllı baskı kontrolü) ikinci bir tam gezintiye gerek yoktur.
 * Ölçüm, kullanıcıData ağacının tamamı üzerinde maliyetli bir işlem olduğu için
 * her çağrıda tekrarlanması ciddi I/O ve allocation yükü demektir.
 */
async function runQuickCheckUnlocked(knownTotalBytes?: number): Promise<CleanupResult> {
  const startTime = Date.now()
  let filesDeleted = 0
  let bytesFreed = 0
  let errors = 0

  try {
    const userDataPath = app.getPath('userData')
    const totalBytes = knownTotalBytes ?? (await measureCacheBreakdown()).total

    if (totalBytes > MAX_TOTAL_CACHE_BYTES) {
      const sizeResult = await enforceSizeLimits(userDataPath, new Set())
      filesDeleted += sizeResult.deleted
      bytesFreed += sizeResult.freed
      errors += sizeResult.errors
    }
  } catch (error) {
    Logger.error('[CacheCleanup] Quick check error:', error)
    errors++
  }

  const duration = Date.now() - startTime

  if (filesDeleted > 0 || errors > 0) {
    Logger.info(
      `[CacheCleanup] Quick check: ${filesDeleted} files, ${formatBytes(bytesFreed)} freed, ${errors} errors, ${duration}ms`
    )
  }

  return buildResult(filesDeleted, bytesFreed, errors, duration)
}

export function runQuickCheck(knownTotalBytes?: number): Promise<CleanupResult> {
  return runWithCleanupLock(() => runQuickCheckUnlocked(knownTotalBytes))
}

interface CleanupStepsOptions {
  label: 'Startup' | 'Idle' | 'Manual'
  /** Idle and manual sweeps also remove files past their cache TTL. */
  removeExpiredCacheFiles: boolean
}

/**
 * The shared sweep behind the startup, idle and manual cleanups.
 *
 * The three callers differ in when they run and what they log, not in how a
 * directory is cleaned. `enforceSizeLimits` measures the tree itself and is a
 * no-op below the budget, so startup does not pre-measure it a second time.
 */
async function runCleanupSteps({
  label,
  removeExpiredCacheFiles: shouldRemoveExpiredCacheFiles
}: CleanupStepsOptions): Promise<CleanupResult & { skippedPartitions: Set<string> }> {
  const startTime = Date.now()
  let filesDeleted = 0
  let bytesFreed = 0
  let errors = 0
  const skippedPartitions = new Set<string>()

  const add = (step: { deleted: number; freed: number; errors: number }) => {
    filesDeleted += step.deleted
    bytesFreed += step.freed
    errors += step.errors
  }

  try {
    const userDataPath = app.getPath('userData')

    add(await cleanupOrphanedTempFiles(userDataPath))

    // Kullanıcı oturum profilleri otomatik temizlikte silinmez; oturumu
    // sıfırlamak için ayarlardaki "Profili Sıfırla" işlemi kullanılır.
    if (shouldRemoveExpiredCacheFiles) {
      add(await cleanupExpiredCacheFiles(userDataPath, skippedPartitions))
    }

    add(await enforceSizeLimits(userDataPath, skippedPartitions))
  } catch (error) {
    Logger.error(`[CacheCleanup] ${label} cleanup error:`, error)
    errors++
  }

  return {
    ...buildResult(filesDeleted, bytesFreed, errors, Date.now() - startTime),
    skippedPartitions
  }
}

function rememberCleanup(): void {
  lastCleanupTime = Date.now()
}

/** What a caller's own prelude contributed to a manual cleanup. */
export interface DirectorySweepResult {
  /** Directories that existed and were removed. */
  removed: number
  /** Directories that did not exist; a normal no-op, not success work. */
  missing: number
  /** Directories that existed but stayed on disk because they were locked. */
  blocked: number
  /** Real filesystem errors other than `ENOENT` or a retryable lock. */
  errors: number
  /** Unique partitions skipped because a live guest or another sweep owned them. */
  skippedPartitions: Set<string>
  /** False when the explicit default-session HTTP cache clear failed. */
  defaultSessionCleared: boolean
}

export interface ManualCleanupResult extends CleanupResult {
  /** Whole cache directories removed by the caller's directory sweep. */
  removedDirectories: number
  /** Directories already absent before the sweep. */
  missingDirectories: number
  /** Directories that stayed on disk because Windows still had them locked. */
  blockedDirectories: number
  /** Real filesystem errors from the directory sweep. */
  directoryErrors: number
  /** Unique partitions skipped for safety, including the selection step. */
  skippedPartitions: Set<string>
  /** False when `session.defaultSession.clearCache()` did not complete. */
  defaultSessionCleared: boolean
}

export function runStartupCleanup(): Promise<CleanupResult> {
  return runWithCleanupLock(async () => {
    const now = Date.now()
    if (now < startupCleanupCooldownUntil) {
      return buildResult(0, 0, 0, 0)
    }

    const result = await runCleanupSteps({
      label: 'Startup',
      removeExpiredCacheFiles: false
    })
    rememberCleanup()
    startupCleanupCooldownUntil = now + STARTUP_CLEANUP_COOLDOWN_MS

    Logger.info(
      `[CacheCleanup] Completed: ${result.filesDeleted} files, ${formatBytes(result.bytesFreed)} freed, ${result.errors} errors, ${result.duration}ms ` +
        `(next startup cleanup in ${STARTUP_CLEANUP_COOLDOWN_MS / 1000 / 60 / 60}h)`
    )

    return result
  })
}

export function runIdleCleanup(): Promise<CleanupResult> {
  return runWithCleanupLock(async () => {
    const result = await runCleanupSteps({ label: 'Idle', removeExpiredCacheFiles: true })
    rememberCleanup()

    if (result.filesDeleted > 0 || result.errors > 0) {
      Logger.info(
        `[CacheCleanup] Idle completed: ${result.filesDeleted} files, ${formatBytes(result.bytesFreed)} freed, ${result.errors} errors, ${result.duration}ms`
      )
    }

    return result
  })
}

/**
 * The standard manual cleanup: an optional caller-owned directory sweep, then
 * orphaned temp files, expired cache files and the size budget, all under the
 * shared lock. `serviceworkers` and `cachestorage` stay out of this path on
 * purpose; they hold more than HTTP cache and are not needed to reclaim disk.
 */
export function runManualCleanup(
  beforeSweep?: () => Promise<DirectorySweepResult>
): Promise<ManualCleanupResult> {
  return runWithCleanupLock(async () => {
    const directorySweep: DirectorySweepResult = beforeSweep
      ? await beforeSweep()
      : {
          removed: 0,
          missing: 0,
          blocked: 0,
          errors: 0,
          skippedPartitions: new Set<string>(),
          defaultSessionCleared: true
        }
    const result = await runCleanupSteps({ label: 'Manual', removeExpiredCacheFiles: true })
    rememberCleanup()

    const skippedPartitions = new Set([
      ...directorySweep.skippedPartitions,
      ...result.skippedPartitions
    ])

    Logger.info(
      `[CacheCleanup] Manual completed: ${result.filesDeleted} files, ${formatBytes(result.bytesFreed)} freed, ${result.errors} errors, ${result.duration}ms` +
        (directorySweep.blocked > 0 ? `, ${directorySweep.blocked} locked directories` : '') +
        (skippedPartitions.size > 0 ? `, ${skippedPartitions.size} live partitions skipped` : '')
    )

    return {
      ...result,
      removedDirectories: directorySweep.removed,
      missingDirectories: directorySweep.missing,
      blockedDirectories: directorySweep.blocked,
      directoryErrors: directorySweep.errors,
      skippedPartitions,
      defaultSessionCleared: directorySweep.defaultSessionCleared
    }
  })
}

export async function getCacheInfo(): Promise<CacheInfo> {
  return {
    breakdown: await measureCacheBreakdown(),
    lastCleanup: lastCleanupTime,
    isIdle: isIdleState()
  }
}
