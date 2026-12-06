/**
 * Handler-level regression coverage for the manual cleanup queue and the legacy
 * platform-reset payload.
 *
 * The manual handler's whole prelude (target discovery, default-session cache
 * clear, directory sweep) must run inside the shared cleanup queue. The first
 * idle sweep is held at a controlled promise gate so the test can prove the
 * default-session clear has not started while another sweep owns the queue.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  userData: '',
  cleanupCalls: 0,
  blockFirstCleanup: false,
  gateEntered: null as null | (() => void),
  gateRelease: null as null | (() => void),
  events: [] as string[]
}))

const ipcHandle = vi.hoisted(() => vi.fn())
const defaultSessionClearCache = vi.hoisted(() =>
  vi.fn(async () => {
    state.events.push('default-session-clear')
  })
)
const partitionClearCache = vi.hoisted(() => vi.fn(async () => undefined))
const partitionClearStorageData = vi.hoisted(() => vi.fn(async () => undefined))
const fromPartition = vi.hoisted(() =>
  vi.fn(() => ({
    clearCache: partitionClearCache,
    clearStorageData: partitionClearStorageData
  }))
)

vi.mock('electron', () => ({
  ipcMain: {
    handle: ipcHandle
  },
  app: {
    getPath: () => state.userData
  },
  session: {
    defaultSession: {
      clearCache: defaultSessionClearCache
    },
    fromPartition
  }
}))

vi.mock('../../../core/ipcSecurity.js', () => ({
  requireTrustedIpcSender: () => true
}))

vi.mock('../../../features/ai/aiManager.js', () => ({
  AI_REGISTRY: { chatgpt: { partition: 'persist:ai_chatgpt' } },
  INACTIVE_PLATFORMS: { legacy: { partition: 'persist:legacy' } }
}))

vi.mock('../../../core/cacheCleanup/cacheCleanupHelpers.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../core/cacheCleanup/cacheCleanupHelpers.js')>()
  return {
    ...actual,
    cleanupOrphanedTempFiles: async (
      ...args: Parameters<typeof actual.cleanupOrphanedTempFiles>
    ) => {
      state.cleanupCalls += 1
      if (state.blockFirstCleanup && state.cleanupCalls === 1) {
        state.events.push('idle-gate-entered')
        state.gateEntered?.()
        await new Promise<void>((resolve) => {
          state.gateRelease = resolve
        })
        state.events.push('idle-continued')
      }
      return actual.cleanupOrphanedTempFiles(...args)
    }
  }
})

const { registerCacheHandlers } = await import('../../../core/systemHandlers/cacheHandlers.js')
const { runIdleCleanup } = await import('../../../core/cacheCleanup/index.js')
const { resetLivePartitionsForTest } = await import('../../../core/livePartitionRegistry.js')

const CLEAR_CACHE = 'clear-cache'
const CLEAR_AI_MODEL_DATA = 'clear-ai-model-data'

function handlerFor(channel: string) {
  registerCacheHandlers()
  return ipcHandle.mock.calls.find(([registered]) => registered === channel)?.[1] as
    ((...args: unknown[]) => Promise<unknown>) | undefined
}

async function makeProfile(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quizlab-cache-handler-'))
  const partitionCache = path.join(root, 'Partitions', 'ai_chatgpt', 'Cache')
  const rootCache = path.join(root, 'Cache')
  await fs.mkdir(partitionCache, { recursive: true })
  await fs.mkdir(rootCache, { recursive: true })
  await fs.writeFile(path.join(partitionCache, 'entry'), 'partition')
  await fs.writeFile(path.join(rootCache, 'entry'), 'root')
  return root
}

describe('cacheHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.cleanupCalls = 0
    state.blockFirstCleanup = false
    state.gateEntered = null
    state.gateRelease = null
    state.events = []
    resetLivePartitionsForTest()
  })

  afterEach(() => {
    resetLivePartitionsForTest()
  })

  it('does not start the default session clear while an idle sweep owns the queue', async () => {
    const root = await makeProfile()
    state.userData = root
    state.blockFirstCleanup = true
    const entered = new Promise<void>((resolve) => {
      state.gateEntered = resolve
    })

    const cacheModule = await import('../../../core/systemHandlers/cache.js')
    const discoverSpy = vi.spyOn(cacheModule, 'getStoredPartitions')

    registerCacheHandlers()
    const clearHandler = ipcHandle.mock.calls.find(([channel]) => channel === CLEAR_CACHE)?.[1]
    const idle = runIdleCleanup()
    await entered

    const manual = clearHandler?.({}, undefined) as Promise<{
      ok: boolean
      data: { status: string; defaultSessionCleared: boolean }
    }>
    // Let the handler reach the queue. It must be waiting, not discovering
    // targets or clearing the default session before the idle sweep finishes.
    await Promise.resolve()
    await Promise.resolve()
    expect(discoverSpy).not.toHaveBeenCalled()
    expect(state.events).not.toContain('default-session-clear')

    state.gateRelease?.()
    await idle
    const result = await manual

    expect(state.events).toContain('default-session-clear')
    expect(state.events.indexOf('default-session-clear')).toBeGreaterThan(
      state.events.indexOf('idle-continued')
    )
    expect(result.ok).toBe(true)
    expect(result.data).toMatchObject({
      status: 'success',
      defaultSessionCleared: true
    })
    expect(discoverSpy).toHaveBeenCalled()

    await fs.rm(root, { recursive: true, force: true })
  })

  it('re-evaluates ownership inside the queue and preserves a partition opened while waiting', async () => {
    const root = await makeProfile()
    state.userData = root
    state.blockFirstCleanup = true
    const entered = new Promise<void>((resolve) => {
      state.gateEntered = resolve
    })
    const { registerLivePartition } = await import('../../../core/livePartitionRegistry.js')

    registerCacheHandlers()
    const clearHandler = ipcHandle.mock.calls.find(([channel]) => channel === CLEAR_CACHE)?.[1]
    const idle = runIdleCleanup()
    await entered

    const manual = clearHandler?.({}, undefined) as Promise<{
      ok: boolean
      data: { status: string; skippedPartitions: number }
    }>
    await Promise.resolve()
    const release = registerLivePartition('persist:ai_chatgpt')
    state.gateRelease?.()
    await idle

    const result = await manual
    expect(result.data).toMatchObject({ status: 'success' })
    expect(result.data.skippedPartitions).toBe(1)
    await expect(
      fs.access(path.join(root, 'Partitions', 'ai_chatgpt', 'Cache', 'entry'))
    ).resolves.toBeUndefined()

    release()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('reports a default-session clear failure without aborting the disk sweep', async () => {
    const root = await makeProfile()
    state.userData = root
    defaultSessionClearCache.mockRejectedValueOnce(new Error('denied'))
    const handler = handlerFor(CLEAR_CACHE)

    const result = (await handler?.({}, undefined)) as {
      ok: boolean
      data: {
        status: string
        errors: number
        defaultSessionCleared: boolean
      }
    }

    expect(result.data).toMatchObject({
      status: 'partial',
      errors: 1,
      defaultSessionCleared: false
    })
    await expect(
      fs.access(path.join(root, 'Partitions', 'ai_chatgpt', 'Cache', 'entry'))
    ).rejects.toThrow()

    await fs.rm(root, { recursive: true, force: true })
  })

  it('continues the handler queue after a failed manual prelude', async () => {
    const root = await makeProfile()
    state.userData = root
    const clearHandler = handlerFor(CLEAR_CACHE)
    const failing = await import('../../../core/cacheCleanup/index.js')

    // First manual attempt fails before its sweep; the shared queue must not be
    // poisoned for the next request.
    await expect(
      failing.runManualCleanup(async () => {
        throw new Error('prelude failed')
      })
    ).rejects.toThrow('prelude failed')

    const result = await clearHandler?.({}, undefined)

    expect(result).toMatchObject({ ok: true, data: { status: 'success' } })
    await fs.rm(root, { recursive: true, force: true })
  })

  it.each([true, false])('rejects a legacy cacheOnly payload (%s)', async (cacheOnly) => {
    const root = await makeProfile()
    state.userData = root
    const handler = handlerFor(CLEAR_AI_MODEL_DATA)

    await expect(
      handler?.({}, { id: 'chatgpt', partition: 'persist:ai_chatgpt', cacheOnly })
    ).resolves.toEqual({ ok: true, data: false })

    expect(fromPartition).not.toHaveBeenCalled()
    expect(partitionClearStorageData).not.toHaveBeenCalled()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('still performs a valid full platform reset', async () => {
    const root = await makeProfile()
    state.userData = root
    const handler = handlerFor(CLEAR_AI_MODEL_DATA)

    await expect(handler?.({}, { id: 'chatgpt' })).resolves.toEqual({ ok: true, data: true })

    expect(fromPartition).toHaveBeenCalledWith('persist:ai_chatgpt')
    expect(partitionClearStorageData).toHaveBeenCalledWith({
      storages: expect.arrayContaining(['cookies', 'localstorage', 'indexdb'])
    })
    await fs.rm(root, { recursive: true, force: true })
  })

  it('refuses a platform data reset while a guest owns the partition', async () => {
    const root = await makeProfile()
    state.userData = root
    const { registerLivePartition } = await import('../../../core/livePartitionRegistry.js')
    const release = registerLivePartition('persist:ai_chatgpt')
    const handler = handlerFor(CLEAR_AI_MODEL_DATA)

    await expect(handler?.({}, { id: 'chatgpt' })).resolves.toEqual({ ok: true, data: false })

    expect(fromPartition).not.toHaveBeenCalled()
    expect(partitionClearStorageData).not.toHaveBeenCalled()
    release()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('rejects an unregistered id that points at another platform partition', async () => {
    const root = await makeProfile()
    state.userData = root
    const handler = handlerFor(CLEAR_AI_MODEL_DATA)

    await expect(
      handler?.({}, { id: 'custom_unsafe', partition: 'persist:ai_claude' })
    ).resolves.toEqual({ ok: true, data: false })

    expect(fromPartition).not.toHaveBeenCalled()
    expect(partitionClearStorageData).not.toHaveBeenCalled()
    await fs.rm(root, { recursive: true, force: true })
  })
})
