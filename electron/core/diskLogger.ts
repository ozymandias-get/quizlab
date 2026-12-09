import fs from 'fs'
import path from 'path'

import { getPendingLogEntries, getTotalLogCount } from '../../src/shared/lib/logger.js'

let diskLogPath: string | null = null
// Absolute count of entries already flushed (see getTotalLogCount). Raw
// buffer indices would shift every time the ring buffer trims itself,
// permanently stalling disk logging once the buffer saturates.
let lastFlushedCount = 0
let flushIntervalTimer: ReturnType<typeof setInterval> | null = null
let cleanupIntervalTimer: ReturnType<typeof setInterval> | null = null
const FLUSH_INTERVAL_MS = 30_000
const CLEANUP_INTERVAL_MS = 3_600_000
const LOG_RETENTION_DAYS = 7

export function initLogger(options?: { userDataPath?: string; logToDisk?: boolean }): void {
  if (options?.logToDisk === false) return
  if (!options?.userDataPath) return

  const logDir = path.join(options.userDataPath, 'logs')
  diskLogPath = logDir

  startFlushInterval()
  startCleanupInterval()
}

function startFlushInterval(): void {
  stopFlushInterval()
  flushIntervalTimer = setInterval(() => {
    flushToDisk().catch(() => {})
  }, FLUSH_INTERVAL_MS)
  if (
    flushIntervalTimer &&
    typeof flushIntervalTimer === 'object' &&
    'unref' in flushIntervalTimer
  ) {
    flushIntervalTimer.unref()
  }
}

function stopFlushInterval(): void {
  if (flushIntervalTimer) {
    clearInterval(flushIntervalTimer)
    flushIntervalTimer = null
  }
}

function startCleanupInterval(): void {
  stopCleanupInterval()
  cleanupIntervalTimer = setInterval(() => {
    void cleanOldLogs()
  }, CLEANUP_INTERVAL_MS)
  if (
    cleanupIntervalTimer &&
    typeof cleanupIntervalTimer === 'object' &&
    'unref' in cleanupIntervalTimer
  ) {
    cleanupIntervalTimer.unref()
  }
}

function stopCleanupInterval(): void {
  if (cleanupIntervalTimer) {
    clearInterval(cleanupIntervalTimer)
    cleanupIntervalTimer = null
  }
}

let isFlushPending = false
let inFlightFlush: Promise<void> | null = null

async function flushOnce(): Promise<void> {
  // `lastFlushedCount` is an absolute count (see getTotalLogCount), and
  // `getPendingLogEntries` takes the same absolute index. No await sits between
  // the two reads below, so `total` is exactly the point the returned entries
  // end at: anything logged during the write stays pending for the next flush.
  const total = getTotalLogCount()
  const entries = getPendingLogEntries(lastFlushedCount)
  if (entries.length === 0) return

  try {
    const logDir = diskLogPath!
    await fs.promises.mkdir(logDir, { recursive: true })

    const dateStr = new Date().toISOString().slice(0, 10)
    const logFile = path.join(logDir, `quizlab-${dateStr}.log`)

    const lines = entries.map((e) => `[${e.timestamp}] [${e.level.toUpperCase()}] ${e.message}`)
    await fs.promises.appendFile(logFile, lines.join('\n') + '\n', 'utf-8')

    lastFlushedCount = total
  } catch {
    // Write failure is non-critical; retry with the same window next flush.
  }
}

/**
 * Writes every pending entry and resolves only when the caller's entries are
 * on disk.
 *
 * A call that arrives while a flush is running joins that flush and marks a
 * follow-up pass, so shutdown cannot observe "done" before the entries it
 * asked about were written. The old version returned immediately in that
 * case and left the follow-up on a `setImmediate`, which quit could outrun.
 */
export function flushToDisk(): Promise<void> {
  if (!diskLogPath) return Promise.resolve()
  if (inFlightFlush) {
    isFlushPending = true
    return inFlightFlush
  }

  const run = (async () => {
    try {
      do {
        isFlushPending = false
        await flushOnce()
      } while (isFlushPending)
    } finally {
      inFlightFlush = null
    }
  })()
  inFlightFlush = run
  return run
}

async function cleanOldLogs(): Promise<void> {
  if (!diskLogPath) return
  const logDir = diskLogPath

  try {
    try {
      await fs.promises.access(logDir)
    } catch {
      return
    }

    const cutoff = Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
    const files = await fs.promises.readdir(logDir)

    await Promise.all(
      files.map(async (file) => {
        if (!file.startsWith('quizlab-') || !file.endsWith('.log')) return
        const filePath = path.join(logDir, file)
        try {
          const stat = await fs.promises.stat(filePath)
          if (stat.isFile() && stat.mtimeMs < cutoff) {
            await fs.promises.unlink(filePath)
          }
        } catch {
          // Single file failure is non-critical
        }
      })
    )
  } catch {
    // Cleanup failure is non-critical
  }
}
