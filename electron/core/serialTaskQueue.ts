/**
 * Runs async tasks one at a time, in call order.
 *
 * The queue is a promise chain: each task starts only after the previous one
 * settles, and a task that fails rejects only its own caller — the chain
 * itself always settles successfully, so the next task still runs. Tasks take
 * no arguments; anything they need is captured by the closure.
 *
 * One instance backs one resource that must not be touched concurrently
 * (a selection file, a cache tree sweep). The queue is process-local and
 * promise-based, so it adds no polling or worker.
 */
export class SerialTaskQueue {
  private tail: Promise<unknown> = Promise.resolve()

  run<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.catch(() => undefined).then(task)
    this.tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }
}
