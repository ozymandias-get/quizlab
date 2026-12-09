/**
 * Partitions that a live `WebContents` currently owns, plus the cleanup leases
 * that keep a destructive disk sweep from overlapping a guest.
 *
 * Activity categories are a time-based hint for eviction order; they cannot say
 * whether a guest is still open. Disk sweeps need the second answer: trimming a
 * partition that Chromium still has mapped can delete files out from under a
 * running page, so ownership is tracked separately.
 *
 * A partition stays live until its `WebContents` emits `destroyed`. That
 * deliberately covers the window between `close()` and the real teardown, when
 * the view is already gone from the AI view map but the guest is still winding
 * down.
 *
 * Ownership alone is not enough. Both sides have an asynchronous gap:
 * a cleanup can check "not live" and then spend seconds collecting and deleting
 * files, while an attach can resolve its target and create a guest. A cleanup
 * lease closes that gap. Attach waits for an active lease before registering the
 * guest; a cleanup refuses to start while a guest is live. Attach-before-cleanup
 * therefore protects the partition, cleanup-before-attach makes the guest wait
 * for the sweep to finish, and the two never run destructively at once.
 */

const livePartitions = new Map<string, number>()

interface CleanupLease {
  promise: Promise<void>
  resolve: () => void
}

const cleanupLeases = new Map<string, CleanupLease>()

export function normalizePartitionKey(partition: string): string {
  return partition.replace(/^persist:/, '')
}

function createLease(): CleanupLease {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/**
 * Marks a partition as owned until the returned release function runs.
 *
 * Reference-counted: a view can be replaced while an older guest of the same
 * partition is still closing, and the newer owner must not be unprotected by
 * the older one's release.
 */
export function registerLivePartition(partition: string): () => void {
  const key = normalizePartitionKey(partition)
  if (!key) return () => {}

  livePartitions.set(key, (livePartitions.get(key) ?? 0) + 1)
  let isReleased = false

  return () => {
    if (isReleased) return
    isReleased = true

    const count = livePartitions.get(key) ?? 0
    if (count <= 1) livePartitions.delete(key)
    else livePartitions.set(key, count - 1)
  }
}

/** True while any live owner still holds the partition. */
export function isLivePartition(partition: string): boolean {
  const key = normalizePartitionKey(partition)
  return key.length > 0 && livePartitions.has(key)
}

/** True while a destructive sweep currently owns the partition. */
export function isPartitionCleanupActive(partition: string): boolean {
  const key = normalizePartitionKey(partition)
  return key.length > 0 && cleanupLeases.has(key)
}

/** Normalized keys of every partition a live guest currently owns. */
export function getLivePartitionKeys(): Set<string> {
  return new Set(livePartitions.keys())
}

/**
 * Takes a destructive-cleanup lease synchronously.
 *
 * Returns `null` when the partition is live or another sweep already owns it.
 * The caller must run the destructive work and then release in a `finally`.
 */
export function tryBeginPartitionCleanup(partition: string): (() => void) | null {
  const key = normalizePartitionKey(partition)
  if (!key || livePartitions.has(key) || cleanupLeases.has(key)) return null

  const lease = createLease()
  cleanupLeases.set(key, lease)
  let isReleased = false

  return () => {
    if (isReleased) return
    isReleased = true
    if (cleanupLeases.get(key) === lease) {
      cleanupLeases.delete(key)
      lease.resolve()
    }
  }
}

/**
 * Waits for an active cleanup of the same partition, then registers the guest's
 * live ownership. Only the named partition is blocked; other partitions keep
 * attaching immediately.
 *
 * There is no lock cycle: attach waits for cleanup, while cleanup never waits
 * for attach (it refuses to start when a guest is live). A lease is always
 * released in `finally`, so the wait is bounded by one sweep.
 */
export async function beginPartitionAttach(partition: string): Promise<() => void> {
  const key = normalizePartitionKey(partition)
  if (!key) return () => {}

  while (true) {
    const lease = cleanupLeases.get(key)
    if (lease) {
      await lease.promise
      continue
    }
    return registerLivePartition(key)
  }
}

/**
 * Waits for an active cleanup of the same partition, then takes a cleanup lease
 * for a data-reset path. Returns `null` if a live guest owns the partition.
 */
export async function beginPartitionCleanup(partition: string): Promise<(() => void) | null> {
  const key = normalizePartitionKey(partition)
  if (!key) return null

  while (true) {
    const lease = cleanupLeases.get(key)
    if (lease) {
      await lease.promise
      continue
    }
    return tryBeginPartitionCleanup(key)
  }
}

/** Test-only escape hatch: reset the process-local registry between cases. */
export function resetLivePartitionsForTest(): void {
  livePartitions.clear()
  for (const lease of cleanupLeases.values()) lease.resolve()
  cleanupLeases.clear()
}
