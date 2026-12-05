import { beforeEach, describe, expect, it, vi } from 'vitest'

const DELETED_ID = 'custom_11111111-1111-4111-8111-111111111111'
const KEPT_ID = 'custom_22222222-2222-4222-8222-222222222222'
const DELETED_PARTITION = `persist:ai_custom_${DELETED_ID}`
const KEPT_PARTITION = `persist:ai_custom_${KEPT_ID}`

const ipcHandle = vi.fn()
const forget = vi.fn()
const deleteItem = vi.fn(async (_id: string) => true)
const destroyAiViewsForPlatform = vi.fn(async (_id: string) => undefined)
const events = vi.hoisted(() => [] as string[])

const trustedSender = { id: 1, getURL: vi.fn(() => 'http://localhost:5173') }
const sessions = new Map<string, FakeSession>()

interface FakeSession {
  clearCache: ReturnType<typeof vi.fn>
  clearStorageData: ReturnType<typeof vi.fn>
  clearAuthCache: ReturnType<typeof vi.fn>
  flushStorageData: ReturnType<typeof vi.fn>
  cookies: { flushStore: ReturnType<typeof vi.fn> }
}

function makeSession(): FakeSession {
  return {
    clearCache: vi.fn(async () => {
      events.push('cache')
    }),
    clearStorageData: vi.fn(async () => {
      events.push('storage')
    }),
    clearAuthCache: vi.fn(async () => {
      events.push('auth')
    }),
    flushStorageData: vi.fn(async () => {
      events.push('flush-storage')
    }),
    cookies: {
      flushStore: vi.fn(async () => {
        events.push('flush-cookies')
      })
    }
  }
}

function sessionOf(partition: string): FakeSession {
  const existing = sessions.get(partition)
  if (existing) return existing
  const created = makeSession()
  sessions.set(partition, created)
  return created
}

vi.mock('electron', () => ({
  app: {
    // A folder that does not exist: the delete path removes the partition
    // directory from disk, and `force: true` makes that a no-op.
    getPath: vi.fn(() => '/tmp/quizlab-delete-session-test'),
    getAppPath: vi.fn(() => ''),
    isPackaged: false,
    on: vi.fn()
  },
  BrowserWindow: {
    getFocusedWindow: vi.fn(() => null),
    getAllWindows: vi.fn(() => [])
  },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => false),
    encryptString: vi.fn(),
    decryptString: vi.fn()
  },
  session: {
    fromPartition: vi.fn((partition: string) => sessionOf(partition))
  },
  ipcMain: {
    handle: ipcHandle
  },
  shell: {
    openExternal: vi.fn()
  }
}))

vi.mock('../../../app/windowManager', () => ({
  getMainWindow: vi.fn(() => ({
    webContents: trustedSender
  }))
}))

vi.mock('../../../features/ai/customPlatformStore.js', () => ({
  filterLegacySitePlatforms: (platforms: Record<string, unknown>) => platforms,
  getCustomPlatformStore: () => ({
    deleteItem: async (id: string) => {
      events.push('delete')
      return deleteItem(id)
    },
    read: vi.fn(async () => ({})),
    setItem: vi.fn(async () => true)
  })
}))

vi.mock('../../../features/ai-view/aiWebContentsViewManager.js', () => ({
  destroyAiViewsForPlatform: async (id: string) => {
    events.push(`destroy:${id}`)
    return destroyAiViewsForPlatform(id)
  }
}))

vi.mock('../../../features/web-session/siteSessionConfig.js', () => ({
  getSiteSessionConfig: () => ({ forget })
}))

import { APP_CONFIG } from '../../../app/constants.js'

describe('deleting a custom AI platform', () => {
  beforeEach(() => {
    ipcHandle.mockReset()
    forget.mockReset().mockResolvedValue(undefined)
    deleteItem.mockReset().mockResolvedValue(true)
    destroyAiViewsForPlatform.mockReset().mockResolvedValue(undefined)
    sessions.clear()
    events.length = 0
  })

  async function deletePlatform(id: string) {
    // The handler registers itself once per module instance, and every test
    // needs its own registration.
    vi.resetModules()
    const { registerAiRegistryHandlers } =
      await import('../../../features/ai/aiRegistryHandlers.js')
    registerAiRegistryHandlers()

    const handler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.DELETE_CUSTOM_AI
    )?.[1]
    if (!handler) throw new Error('the delete handler was not registered')

    return handler({ sender: trustedSender, type: 'invoke' }, id)
  }

  it('closes the live view and wipes only its own dedicated partition', async () => {
    const result = await deletePlatform(DELETED_ID)

    expect(result).toMatchObject({ ok: true, data: true })
    expect(destroyAiViewsForPlatform).toHaveBeenCalledWith(DELETED_ID)
    expect(sessionOf(DELETED_PARTITION).clearStorageData).toHaveBeenCalledWith({
      storages: [...APP_CONFIG.CLEANUP.PARTITION_STORAGE_TYPES]
    })
    expect(sessionOf(DELETED_PARTITION).clearCache).toHaveBeenCalled()
    expect(sessionOf(DELETED_PARTITION).clearAuthCache).toHaveBeenCalled()
    expect(sessionOf(DELETED_PARTITION).flushStorageData).toHaveBeenCalled()
    expect(sessionOf(DELETED_PARTITION).cookies.flushStore).toHaveBeenCalled()

    // The neighbouring custom platform is never addressed at all.
    expect(sessions.has(KEPT_PARTITION)).toBe(false)
  })

  it('wipes the session before it removes the platform record', async () => {
    await deletePlatform(DELETED_ID)

    expect(events).toEqual([
      `destroy:${DELETED_ID}`,
      'cache',
      'storage',
      'auth',
      'flush-storage',
      'flush-cookies',
      'delete',
      `destroy:${DELETED_ID}`
    ])
  })

  it('keeps the platform when the session cannot be completely cleared', async () => {
    sessionOf(DELETED_PARTITION).clearStorageData.mockRejectedValue(
      new Error('the partition is locked')
    )

    const result = await deletePlatform(DELETED_ID)

    expect(result).toMatchObject({ ok: false, error: { code: 'internal_error' } })
    expect(deleteItem).not.toHaveBeenCalled()
  })

  it('keeps the platform when its session state cannot be removed', async () => {
    forget.mockRejectedValueOnce(new Error('the state file is locked'))

    const result = await deletePlatform(DELETED_ID)

    expect(result).toMatchObject({ ok: false, error: { code: 'internal_error' } })
    expect(deleteItem).not.toHaveBeenCalled()
    expect(sessions.has(DELETED_PARTITION)).toBe(false)
  })

  it('removes the state of the deleted platform', async () => {
    await deletePlatform(DELETED_ID)

    expect(forget).toHaveBeenCalledWith(`custom:${DELETED_ID}`)
    expect(forget).not.toHaveBeenCalledWith(`custom:${KEPT_ID}`)
  })

  it('does not report success when the platform record cannot be removed', async () => {
    deleteItem.mockResolvedValueOnce(false)

    const result = await deletePlatform(DELETED_ID)

    expect(result).toMatchObject({ ok: false, error: { code: 'internal_error' } })
  })
})
