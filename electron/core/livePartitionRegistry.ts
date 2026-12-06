/**
 * Partitions that a live `WebContents` currently owns.
 *
 * Activity categories are a time-based hint for eviction order; they cannot say
 * whether a guest is still open. Disk sweeps need the second answer: trimming a
 * partition that Chromium still has mapped can delete files out from under a
 * running page, so ownership is tracked separately.
 *
 * A partition stays registered until its `WebContents` emits `destroyed`. That
 * deliberately covers the window between `close()` and the real teardown, when
 * the view is already gone from the AI view map but the guest is still winding
 * down.
 */

const livePartitions = new Map<string, number>()

function normalizePartition(partition: string): string {
  return partition.replace(/^persist:/, '')
}

/**
 * Marks a partition as owned until the returned release function runs.
 *
 * Reference-counted: a view can be replaced while an older guest of the same
 * partition is still closing, and the newer owner must not be unprotected by
 * the older one's release.
 */
export function registerLivePartition(partition: string): () => void {
  const key = normalizePartition(partition)
  if (!key) return () => {}

  livePartitions.set(key, (livePartitions.get(key) ?? 0) + 1)
  let released = false

  return () => {
    if (released) return
    released = true

    const count = livePartitions.get(key) ?? 0
    if (count <= 1) livePartitions.delete(key)
    else livePartitions.set(key, count - 1)
  }
}

/** True while any live owner still holds the partition. */
export function isLivePartition(partition: string): boolean {
  const key = normalizePartition(partition)
  return key.length > 0 && livePartitions.has(key)
}

/** Normalized keys of every partition a live guest currently owns. */
export function getLivePartitionKeys(): Set<string> {
  return new Set(livePartitions.keys())
}

/** Test-only escape hatch: reset the process-local registry between cases. */
export function resetLivePartitionsForTest(): void {
  livePartitions.clear()
}
