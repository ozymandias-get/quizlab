/**
 * Bounds one asynchronous step with a deadline and an optional cancellation
 * signal.
 *
 * A late result is dropped: once `withBudget` settles, the caller never sees
 * the task's eventual value. Both the readiness probe and the selector
 * verification use this so a hung guest script cannot hold a bridge request or
 * a temporary view indefinitely.
 */
export type Budgeted<T> =
  { status: 'ok'; value: T } | { status: 'timeout' } | { status: 'aborted' } | { status: 'error' }

export function withBudget<T>(
  task: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Budgeted<T>> {
  if (signal?.aborted) {
    task.catch(() => undefined)
    return Promise.resolve({ status: 'aborted' })
  }
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (result: Budgeted<T>) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => finish({ status: 'aborted' })

    timer = setTimeout(() => finish({ status: 'timeout' }), Math.max(0, timeoutMs))
    signal?.addEventListener('abort', onAbort, { once: true })
    task.then(
      (value) => finish({ status: 'ok', value }),
      () => finish({ status: 'error' })
    )
  })
}
