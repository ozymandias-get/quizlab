import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  QUIZLAB_DEV_EXTENSION_ORIGIN,
  QUIZLAB_EXTENSION_ORIGIN
} from '../../../../shared/constants/extensionRelease.js'

const mockAppGetPath = vi.hoisted(() =>
  vi.fn((name: string) => {
    if (name === 'userData') return '/tmp/quizlab-userdata'
    return `/tmp/${name}`
  })
)
const mockApp = {
  isPackaged: false,
  getPath: mockAppGetPath
}

const mockServerListen = vi.hoisted(() =>
  vi.fn((_port: number, _host: string, cb: () => void) => {
    cb()
    return mockServer
  })
)
const mockServerOn = vi.hoisted(() => vi.fn())
const mockServerClose = vi.hoisted(() => vi.fn())
const mockServerRemoveAllListeners = vi.hoisted(() => vi.fn())
const mockServerAddress = vi.hoisted(() =>
  vi.fn(() => ({ port: 51999, address: '127.0.0.1', family: 'IPv4' }))
)
const mockServer = {
  listen: mockServerListen,
  on: mockServerOn,
  close: mockServerClose,
  removeAllListeners: mockServerRemoveAllListeners,
  address: mockServerAddress,
  listening: false
}
const mockCreateServer = vi.hoisted(() => vi.fn((_handler: unknown) => mockServer))

const mockFsMkdir = vi.hoisted(() => vi.fn())
const mockFsWriteFile = vi.hoisted(() => vi.fn())
const mockFsReadFile = vi.hoisted(() => vi.fn())
const mockFsRename = vi.hoisted(() => vi.fn())
const mockFsLink = vi.hoisted(() => vi.fn())
const mockFsUnlink = vi.hoisted(() => vi.fn())

const mockCryptoRandomBytes = vi.hoisted(() => vi.fn(() => Buffer.alloc(32, 0xab)))

vi.mock('electron', () => ({
  app: mockApp,
  BrowserWindow: { getAllWindows: vi.fn(() => []) }
}))

vi.mock('fs', () => ({
  default: {
    promises: {
      mkdir: mockFsMkdir,
      writeFile: mockFsWriteFile,
      readFile: mockFsReadFile,
      rename: mockFsRename,
      link: mockFsLink,
      unlink: mockFsUnlink
    }
  },
  promises: {
    mkdir: mockFsMkdir,
    writeFile: mockFsWriteFile,
    readFile: mockFsReadFile,
    rename: mockFsRename,
    link: mockFsLink,
    unlink: mockFsUnlink
  }
}))

vi.mock('crypto', async () => {
  const actual = await vi.importActual<typeof import('crypto')>('crypto')
  return {
    default: { ...actual, randomBytes: mockCryptoRandomBytes },
    ...actual,
    randomBytes: mockCryptoRandomBytes
  }
})

vi.mock('http', () => ({
  default: {
    createServer: mockCreateServer
  },
  createServer: mockCreateServer
}))

vi.mock('../../../app/constants', () => ({
  APP_CONFIG: {
    // The manager imports the session setup, which imports the cache registry;
    // that module reads these two sections at module scope.
    PARTITIONS: { AI: 'persist:ai_session' },
    CLEANUP: {
      CACHE_FILE_TTL_MS: 7 * 24 * 60 * 60 * 1000,
      SAFE_CACHE_DIRS: ['Cache', 'Code Cache', 'GPUCache']
    },
    IPC_CHANNELS: {
      NATIVE_MESSAGING_EXTENSION_CONNECTED: 'native-messaging:extension-connected',
      NATIVE_MESSAGING_EXTENSION_DISCONNECTED: 'native-messaging:extension-disconnected'
    }
  }
}))

vi.mock('../../../core/logger', () => ({
  Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

function isProfileTempWrite(filePath: unknown): boolean {
  const value = String(filePath)
  return value.includes('bridge-profiles.json') && value.endsWith('.tmp')
}

describe('NativeMessagingManager', () => {
  let manager: typeof import('../../../features/native-messaging/nativeMessagingManager.js').nativeMessagingManager

  beforeEach(async () => {
    vi.clearAllMocks()
    // These tests describe the installed release app: a packaged build whose
    // bridge listens on the release range and pins the release extension.
    mockApp.isPackaged = true
    mockFsMkdir.mockReset()
    mockFsWriteFile.mockReset()
    mockFsReadFile.mockReset()
    mockFsRename.mockReset()
    mockFsLink.mockReset()
    mockFsUnlink.mockReset()
    mockCryptoRandomBytes.mockReset()
    mockServerListen.mockReset()
    mockServerOn.mockReset()
    mockServerClose.mockReset()
    mockServerRemoveAllListeners.mockReset()
    mockServerAddress.mockReset()

    mockCryptoRandomBytes.mockReturnValue(Buffer.alloc(32, 0xab))
    mockFsMkdir.mockResolvedValue(undefined)
    mockFsWriteFile.mockResolvedValue(undefined)
    mockFsRename.mockResolvedValue(undefined)
    mockFsLink.mockResolvedValue(undefined)
    mockFsUnlink.mockResolvedValue(undefined)
    // Missing marker/secret files: the manager claims the folder and
    // generates a secret.
    mockFsReadFile.mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))

    const mod = await import('../../../features/native-messaging/nativeMessagingManager.js')
    manager = mod.nativeMessagingManager
    // The manager is a singleton, so a profile one test heard from would
    // otherwise be selected by the next one.
    const state = manager as unknown as {
      _profiles: Map<string, unknown>
      _revokedProfiles: Map<string, number>
      _revokedProfileNumbers: Map<string, number>
      _nextProfileNumber: number
      _autoSelectProfile: boolean
      _selectedProfileId: string | null
      _selectionVersion: number
      _extensionProtocolVersion: number | null
      _legacyConnectedAt: number
      _paired: boolean
      _profilePersistence: {
        loadFailed: boolean
        persistenceError: string | null
      }
    }
    state._profiles.clear()
    state._revokedProfiles.clear()
    state._revokedProfileNumbers.clear()
    state._nextProfileNumber = 1
    state._autoSelectProfile = true
    state._selectedProfileId = null
    state._selectionVersion = 0
    state._extensionProtocolVersion = null
    state._legacyConnectedAt = 0
    state._paired = false
    state._profilePersistence.loadFailed = false
    state._profilePersistence.persistenceError = null
  })

  afterEach(() => {
    mockApp.isPackaged = true
    manager.stopServer()
  })

  describe('getters', () => {
    it('connectionStatus starts as disconnected', () => {
      expect(manager.connectionStatus).toBe('disconnected')
    })

    it('port returns BRIDGE_PORT default (51999)', () => {
      expect(manager.port).toBe(51999)
    })

    it('getPairingCode returns a 64-char hex string', () => {
      expect(manager.getPairingCode()).toMatch(/^[\da-f]{64}$/)
    })

    it('getExtensionInfo returns disconnected state', () => {
      const info = manager.getExtensionInfo()
      expect(info).toEqual({
        status: 'disconnected',
        paired: false,
        environment: 'prod',
        error: undefined,
        waitingSince: null,
        userHint: null,
        profiles: [],
        selectedProfileId: null
      })
    })
  })

  describe('initialize', () => {
    it('persists a fresh secret when none exists', async () => {
      await manager.initialize()

      expect(mockFsReadFile).toHaveBeenCalledWith(
        expect.stringContaining('bridge-secret.json'),
        'utf-8'
      )
      const writeCall = mockFsWriteFile.mock.calls.find(
        ([filePath]) =>
          String(filePath).includes('bridge-secret.json') && String(filePath).endsWith('.tmp')
      )
      expect(writeCall).toBeDefined()
      expect(JSON.parse(String(writeCall![1]))).toEqual({ secret: manager.getPairingCode() })
      expect(mockFsLink).toHaveBeenCalledWith(
        writeCall![0],
        expect.stringMatching(/bridge-secret\.json$/)
      )
      expect(manager.getPairingCode()).toMatch(/^[\da-f]{64}$/)
    })

    it('reuses a persisted secret', async () => {
      const persisted = 'a'.repeat(64)
      mockFsReadFile.mockImplementation(async (filePath: string) => {
        if (String(filePath).endsWith('bridge-environment.json')) {
          return JSON.stringify({ environment: 'prod' })
        }
        if (String(filePath).endsWith('bridge-secret.json')) {
          return JSON.stringify({ secret: persisted })
        }
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      })

      await manager.initialize()

      expect(manager.getPairingCode()).toBe(persisted)
      // The bridge environment marker may be written, but the secret file of an
      // already paired install is not touched.
      const secretWrites = mockFsWriteFile.mock.calls.filter(([filePath]) =>
        String(filePath).endsWith('bridge-secret.json')
      )
      expect(secretWrites).toHaveLength(0)
    })

    it('does not overwrite a profile file it could not read', async () => {
      mockFsReadFile.mockImplementation(async (filePath: string) => {
        const value = String(filePath)
        if (value.endsWith('bridge-environment.json')) {
          return JSON.stringify({ environment: 'prod' })
        }
        if (value.endsWith('bridge-secret.json')) {
          return JSON.stringify({ secret: 'a'.repeat(64) })
        }
        if (value.endsWith('bridge-profiles.json')) {
          throw Object.assign(new Error('the file is locked'), { code: 'EACCES' })
        }
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      })

      await manager.initialize()
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')

      await vi.waitFor(() =>
        expect(manager.getExtensionInfo().profilePersistenceError).toContain('could not be read')
      )
      expect(mockFsWriteFile.mock.calls.some(([filePath]) => isProfileTempWrite(filePath))).toBe(
        false
      )
    })

    it('does not regenerate a corrupt pairing secret', async () => {
      mockFsReadFile.mockImplementation(async (filePath: string) => {
        const value = String(filePath)
        if (value.endsWith('bridge-environment.json')) {
          return JSON.stringify({ environment: 'prod' })
        }
        if (value.endsWith('bridge-secret.json')) return 'not a secret'
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      })

      await manager.initialize()

      expect(manager.connectionStatus).toBe('error')
      expect(manager.environmentReady).toBe(false)
      expect(mockCreateServer).not.toHaveBeenCalled()
    })

    it('starts the bridge server and enters the connecting state', async () => {
      await manager.initialize()

      expect(mockCreateServer).toHaveBeenCalledTimes(1)
      expect(mockServerListen).toHaveBeenCalledWith(51999, '127.0.0.1', expect.any(Function))
      expect(manager.connectionStatus).toBe('connecting')
      expect(manager.getExtensionInfo().waitingSince).toBeTypeOf('number')
      expect(manager.getExtensionInfo().userHint).toBe('waiting')
    })
  })

  describe('environment isolation', () => {
    it('listens on the dev range and names the dev extension in a development build', async () => {
      mockApp.isPackaged = false

      await manager.initialize()

      expect(mockServerListen).toHaveBeenCalledWith(52010, '127.0.0.1', expect.any(Function))
      expect(manager.environment).toBe('dev')
      expect(manager.getExtensionInfo().environment).toBe('dev')
    })

    it('never walks out of its own range when every port of the environment is taken', async () => {
      mockApp.isPackaged = false
      const listenPorts: number[] = []
      let errorHandlers: ((error: NodeJS.ErrnoException) => void)[] = []

      mockServerOn.mockImplementation(
        (event: string, handler: (error: NodeJS.ErrnoException) => void) => {
          if (event === 'error') errorHandlers.push(handler)
        }
      )
      mockServerListen.mockImplementation((port: number, _host: string, _callback: () => void) => {
        listenPorts.push(port)
        // The next server registers its error listener right after listen()
        // returned, so the failure is emitted on the next microtask. This is
        // the EADDRINUSE path of the real server.
        errorHandlers = []
        queueMicrotask(() => {
          const error = Object.assign(new Error('the port is in use'), {
            code: 'EADDRINUSE'
          }) as NodeJS.ErrnoException
          for (const handler of errorHandlers) handler(error)
        })
        return mockServer
      })

      await manager.initialize()

      // Only the dev range, and never a port of the release range.
      expect(listenPorts).toEqual([
        52010, 52011, 52012, 52013, 52014, 52015, 52016, 52017, 52018, 52019, 52020
      ])
      expect(manager.connectionStatus).toBe('error')
    })

    it('does not start the bridge in a user data folder of the other environment', async () => {
      mockApp.isPackaged = false
      mockFsReadFile.mockResolvedValue(JSON.stringify({ environment: 'prod' }))

      await manager.initialize()

      expect(mockCreateServer).not.toHaveBeenCalled()
      expect(manager.environmentReady).toBe(false)
      expect(manager.connectionStatus).toBe('error')
    })
  })

  describe('markExtensionPaired', () => {
    it('reports a paired extension after a signed request', async () => {
      await manager.markExtensionPaired()
      expect(manager.getExtensionInfo().paired).toBe(true)
    })

    it('keeps an origin-only request connected but not paired', () => {
      // Passing the origin check is not proof that the extension holds the
      // pairing code; only a signed request may set `paired`.
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')

      const info = manager.getExtensionInfo()
      // No source is selected yet, so the aggregate status is not "connected";
      // the profile itself is seen, and `paired` stays false.
      expect(info.status).toBe('connecting')
      expect(info.paired).toBe(false)
      expect(info.profiles[0]).toMatchObject({ connected: true, paired: false })
    })

    it('does not create a profile from an unsigned health/liveness signal', () => {
      // A local process can forge the extension Origin. Liveness may be
      // recorded, but the profile list must stay empty until a signed request.
      manager.markExtensionReachable('forged-profile-1234')

      expect(manager.getExtensionInfo().profiles).toEqual([])
    })
  })

  describe('Chrome profiles', () => {
    it('tracks two extension instances and selects one', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')

      let info = manager.getExtensionInfo()
      expect(
        info.profiles.map((profile) => [profile.id, profile.profileNumber, profile.customName])
      ).toEqual([
        ['profile-a-1234', 1, null],
        ['profile-b-1234', 2, null]
      ])
      expect(info.selectedProfileId).toBeNull()

      await manager.markExtensionPaired('profile-a-1234')
      info = manager.getExtensionInfo()
      expect(info.selectedProfileId).toBe('profile-a-1234')

      await expect(manager.selectProfile('profile-b-1234')).resolves.toBe(true)

      info = manager.getExtensionInfo()
      expect(info.selectedProfileId).toBe('profile-b-1234')
      expect(info.profiles[0]).toMatchObject({
        id: 'profile-a-1234',
        profileNumber: 1,
        selected: false
      })
      expect(info.profiles[1]).toMatchObject({
        id: 'profile-b-1234',
        profileNumber: 2,
        selected: true
      })
    })

    it('refuses to select a profile the app has never heard from', async () => {
      await expect(manager.selectProfile('ghost-profile-1234')).resolves.toBe(false)
      expect(manager.getSelectedProfileId()).toBeNull()
    })

    it('pins the first paired profile instead of re-deriving the source', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      expect(manager.getSelectedProfileId()).toBeNull()

      await manager.markExtensionPaired('profile-b-1234')
      expect(manager.getSelectedProfileId()).toBe('profile-b-1234')

      // A later pairing must not move the source to the other profile.
      await manager.markExtensionPaired('profile-a-1234')
      expect(manager.getSelectedProfileId()).toBe('profile-b-1234')
    })

    it('does not report a first selection that could not be written', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      // Let the write that the new profile triggered finish before the
      // selection write is failed on purpose.
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalled())

      // Both attempts of the save fail.
      mockFsWriteFile.mockRejectedValue(new Error('the disk is full'))
      await manager.markExtensionPaired('profile-a-1234')

      // The user must not see a source that a restart would forget.
      expect(manager.getSelectedProfileId()).toBeNull()

      // The next signed request is the retry path.
      mockFsWriteFile.mockResolvedValue(undefined)
      await manager.markExtensionPaired('profile-a-1234')
      expect(manager.getSelectedProfileId()).toBe('profile-a-1234')
    })

    it('commits only one selection when two profiles pair at the same time', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')

      await Promise.all([
        manager.markExtensionPaired('profile-a-1234'),
        manager.markExtensionPaired('profile-b-1234')
      ])

      // The first pairing reserves the selection; the second waits for it and
      // must not overwrite the disk with a different source.
      expect(manager.getSelectedProfileId()).toBe('profile-a-1234')
      expect(manager.getSelectionVersion()).toBe(1)
    })

    it('does not report a selection before its write reached the disk', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      await manager.markExtensionPaired('profile-a-1234')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(3))

      let release!: () => void
      mockFsWriteFile.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      const switching = manager.selectProfile('profile-b-1234')
      await new Promise((resolve) => setTimeout(resolve, 0))

      // The bridge accepts packets for the profile this getter names. Until
      // the new source is durable, the old one stays the answer.
      expect(manager.getSelectedProfileId()).toBe('profile-a-1234')

      release()
      await expect(switching).resolves.toBe(true)
      expect(manager.getSelectedProfileId()).toBe('profile-b-1234')
    })

    it('keeps the last committed selection when two switches overlap', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      manager.markExtensionSeen('profile-c-1234', 'Üç Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalled())
      await manager.markExtensionPaired('profile-a-1234')

      await Promise.all([
        manager.selectProfile('profile-b-1234'),
        manager.selectProfile('profile-c-1234')
      ])

      expect(manager.getSelectedProfileId()).toBe('profile-c-1234')
      expect(manager.getSelectionVersion()).toBe(3)
      const writes = mockFsWriteFile.mock.calls.filter(([filePath]) => isProfileTempWrite(filePath))
      const last = JSON.parse(String(writes.at(-1)![1])) as {
        selectedProfileId: string
        selectionVersion: number
      }
      expect(last.selectedProfileId).toBe('profile-c-1234')
      expect(last.selectionVersion).toBe(3)
    })

    it('does not write an old selection back after a new one was committed', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.markExtensionPaired('profile-a-1234')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(3))

      let release!: () => void
      mockFsWriteFile.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      const switching = manager.selectProfile('profile-b-1234')
      await new Promise((resolve) => setTimeout(resolve, 0))

      // A name change saves the whole profile file while the selection write
      // is still on its way. It must not carry the previous source.
      manager.markExtensionSeen('profile-c-1234', 'Yeni Chrome')

      release()
      await switching
      await vi.waitFor(() =>
        expect(
          mockFsWriteFile.mock.calls.filter(([filePath]) => isProfileTempWrite(filePath)).length
        ).toBeGreaterThanOrEqual(3)
      )

      const writes = mockFsWriteFile.mock.calls.filter(([filePath]) => isProfileTempWrite(filePath))
      const last = JSON.parse(String(writes.at(-1)![1])) as { selectedProfileId: string }
      expect(last.selectedProfileId).toBe('profile-b-1234')
      expect(manager.getSelectedProfileId()).toBe('profile-b-1234')
    })

    it('retries a failed profile write before giving up', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(1))

      mockFsWriteFile.mockRejectedValueOnce(new Error('transient lock'))
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')

      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(3))
      expect(manager.getExtensionInfo().profilePersistenceError).toBeUndefined()
    })

    it('reports a profile write that failed both attempts', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(1))

      mockFsWriteFile.mockRejectedValue(new Error('the disk is read-only'))
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')

      await vi.waitFor(() =>
        expect(manager.getExtensionInfo().profilePersistenceError).toContain('read-only')
      )
      expect(mockFsWriteFile).toHaveBeenCalledTimes(3)
    })

    it('reports a legacy extension as outdated even when a profile is stored', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen()
      await manager.markExtensionPaired()
      manager.recordExtensionProtocolVersion(undefined, 2)

      const info = manager.getExtensionInfo()
      expect(info.status).toBe('connected')
      expect(info.paired).toBe(true)
      expect(manager.getExtensionProtocolVersion()).toBe(2)
    })

    it('advances the selection revision only when the profile changes', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      expect(manager.getSelectionVersion()).toBe(0)

      await manager.selectProfile('profile-a-1234')
      expect(manager.getSelectionVersion()).toBe(1)

      await manager.selectProfile('profile-a-1234')
      expect(manager.getSelectionVersion()).toBe(1)

      await manager.selectProfile('profile-b-1234')
      expect(manager.getSelectionVersion()).toBe(2)
    })

    it('keeps the selected profile paired separately from the other one', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await manager.selectProfile('profile-a-1234')
      await manager.markExtensionPaired('profile-b-1234')

      expect(manager.getExtensionInfo().paired).toBe(false)
      await manager.markExtensionPaired('profile-a-1234')
      expect(manager.getExtensionInfo().paired).toBe(true)
    })

    it('assigns the first three profiles the numbers 1, 2 and 3', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      manager.markExtensionSeen('profile-c-1234', 'Okul Chrome')

      expect(
        manager.getExtensionInfo().profiles.map((profile) => [profile.id, profile.profileNumber])
      ).toEqual([
        ['profile-a-1234', 1],
        ['profile-b-1234', 2],
        ['profile-c-1234', 3]
      ])
    })

    it('does not consume a number on a repeated heartbeat', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(1))
      manager.markExtensionSeen('profile-a-1234', 'Chrome')
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')

      expect(manager.getProfileNumber('profile-a-1234')).toBe(1)
      expect((manager as unknown as { _nextProfileNumber: number })._nextProfileNumber).toBe(2)
    })

    it('takes the name only from an explicit rename, never from a heartbeat', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')

      await expect(manager.renameProfile('profile-a-1234', '  Kişisel   Chrome ')).resolves.toBe(
        'ok'
      )
      expect(manager.getProfileCustomName('profile-a-1234')).toBe('Kişisel Chrome')
      expect(manager.getProfileNumber('profile-a-1234')).toBe(1)

      // A stale heartbeat carries the old name; it must not undo the rename.
      manager.markExtensionSeen('profile-a-1234', 'Chrome')
      expect(manager.getProfileCustomName('profile-a-1234')).toBe('Kişisel Chrome')

      // Clearing restores the automatic numbered name without touching the id
      // or the number.
      await expect(manager.renameProfile('profile-a-1234', '')).resolves.toBe('ok')
      expect(manager.getProfileCustomName('profile-a-1234')).toBeNull()
      expect(manager.getProfileNumber('profile-a-1234')).toBe(1)
    })

    it('refuses to rename an unknown or removed profile', async () => {
      await expect(manager.renameProfile('ghost-profile-1234', 'Ghost')).resolves.toBe(
        'unknown_profile'
      )

      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(1))
      await manager.removeProfile('profile-a-1234')
      await expect(manager.renameProfile('profile-a-1234', 'Geri')).resolves.toBe('unknown_profile')
    })
  })

  describe('removing a Chrome profile', () => {
    function lastSavedProfiles(): {
      selectedProfileId: string | null
      selectionVersion: number
      nextProfileNumber: number
      profiles: Array<{ id: string; name: string }>
      revokedProfiles: Array<{ id: string; revokedAt: number; profileNumber?: number }>
    } {
      const writes = mockFsWriteFile.mock.calls.filter(([filePath]) => isProfileTempWrite(filePath))
      return JSON.parse(String(writes.at(-1)![1])) as {
        selectedProfileId: string | null
        selectionVersion: number
        nextProfileNumber: number
        profiles: Array<{ id: string; name: string }>
        revokedProfiles: Array<{ id: string; revokedAt: number; profileNumber?: number }>
      }
    }

    it('removes a profile that is not the source and keeps the source', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.markExtensionPaired('profile-a-1234')

      await expect(manager.removeProfile('profile-b-1234')).resolves.toBe(true)

      const info = manager.getExtensionInfo()
      expect(info.profiles.map((profile) => profile.id)).toEqual(['profile-a-1234'])
      expect(info.selectedProfileId).toBe('profile-a-1234')
      const last = lastSavedProfiles()
      expect(last.profiles.map((profile) => profile.id)).toEqual(['profile-a-1234'])
      expect(last.selectedProfileId).toBe('profile-a-1234')
    })

    it('clears the selection when the source itself is removed', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.markExtensionPaired('profile-a-1234')
      expect(manager.getSelectionVersion()).toBe(1)

      await expect(manager.removeProfile('profile-a-1234')).resolves.toBe(true)

      expect(manager.getSelectedProfileId()).toBeNull()
      // Other extension copies have to see that the source went away.
      expect(manager.getSelectionVersion()).toBe(2)
      expect(manager.getExtensionInfo().profiles.map((profile) => profile.id)).toEqual([
        'profile-b-1234'
      ])
      const last = lastSavedProfiles()
      expect(last.selectedProfileId).toBeNull()
      expect(last.selectionVersion).toBe(2)
      expect(last.profiles.map((profile) => profile.id)).toEqual(['profile-b-1234'])
      expect(last.revokedProfiles).toContainEqual(
        expect.objectContaining({ id: 'profile-a-1234', profileNumber: 1 })
      )
      expect(last.nextProfileNumber).toBe(3)
    })

    it('refuses a profile the app has never heard from', async () => {
      await expect(manager.removeProfile('ghost-profile-1234')).resolves.toBe(false)
      expect(mockFsWriteFile).not.toHaveBeenCalled()
    })

    it('keeps the profile and the source when the removal cannot be written', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.markExtensionPaired('profile-a-1234')
      mockFsWriteFile.mockRejectedValue(new Error('the disk is full'))

      await expect(manager.removeProfile('profile-a-1234')).resolves.toBe(false)

      expect(manager.getSelectedProfileId()).toBe('profile-a-1234')
      expect(manager.getSelectionVersion()).toBe(1)
      expect(manager.getExtensionInfo().profiles.map((profile) => profile.id)).toEqual([
        'profile-a-1234',
        'profile-b-1234'
      ])
    })

    it('does not let a queued name write put the removed profile back', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.markExtensionPaired('profile-a-1234')

      let release!: () => void
      mockFsWriteFile.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      const removing = manager.removeProfile('profile-b-1234')
      await new Promise((resolve) => setTimeout(resolve, 0))

      // A new Chrome profile talks while the removal is still on its way.
      manager.markExtensionSeen('profile-c-1234', 'Yeni Chrome')
      release()
      await expect(removing).resolves.toBe(true)
      await vi.waitFor(() =>
        expect(
          mockFsWriteFile.mock.calls.filter(([filePath]) => isProfileTempWrite(filePath)).length
        ).toBeGreaterThanOrEqual(5)
      )

      const last = lastSavedProfiles()
      expect(last.profiles.map((profile) => profile.id).sort()).toEqual([
        'profile-a-1234',
        'profile-c-1234'
      ])
    })

    it('does not re-add a removed profile when its extension talks again', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      manager.markExtensionSeen('profile-c-1234', 'Üç Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(3))
      await manager.markExtensionPaired('profile-a-1234')
      await manager.removeProfile('profile-b-1234')
      expect(manager.getProfileNumber('profile-b-1234')).toBeNull()

      // The running extension keeps sending signed requests. Its id is
      // revoked, so it is not registered again and it consumes no number.
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      manager.markExtensionReachable('profile-b-1234')

      const info = manager.getExtensionInfo()
      expect(info.profiles.map((profile) => profile.id).sort()).toEqual([
        'profile-a-1234',
        'profile-c-1234'
      ])
      expect(manager.isProfileRevoked('profile-b-1234')).toBe(true)
      // The forgotten profile did not become the source again.
      expect(info.selectedProfileId).toBe('profile-a-1234')

      // A genuinely new profile gets the next number, not the retired one.
      manager.markExtensionSeen('profile-d-1234', 'Yeni Chrome')
      expect(manager.getProfileNumber('profile-d-1234')).toBe(4)
    })

    it('clears the initial automatic selection after the source is removed', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.markExtensionPaired('profile-a-1234')
      expect(manager.getSelectedProfileId()).toBe('profile-a-1234')

      await manager.removeProfile('profile-a-1234')
      expect(manager.getSelectedProfileId()).toBeNull()

      // The other profile's signed request marks it paired but may not take the
      // source on its own: the user cleared the source by removing it.
      await manager.markExtensionPaired('profile-b-1234')
      expect(manager.getSelectedProfileId()).toBeNull()
      expect(manager.getExtensionInfo().profiles[0]).toMatchObject({
        id: 'profile-b-1234',
        paired: true,
        selected: false
      })

      // A restart keeps the cleared choice.
      const state = manager as unknown as { _autoSelectProfile: boolean }
      expect(state._autoSelectProfile).toBe(false)
    })

    it('re-pairs a revoked profile only with a one-time challenge', async () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(2))
      await manager.removeProfile('profile-a-1234')

      await expect(manager.repairProfile('profile-a-1234', 'not-a-challenge')).resolves.toEqual({
        success: false,
        error: 'invalid_challenge'
      })
      expect(manager.hasProfile('profile-a-1234')).toBe(false)

      const challenge = manager.issueRepairChallenge('profile-a-1234')
      expect(challenge).toMatch(/^[\da-f]{48}$/)
      await expect(manager.repairProfile('profile-a-1234', challenge!)).resolves.toEqual({
        success: true,
        profileNumber: 3
      })
      expect(manager.isProfileRevoked('profile-a-1234')).toBe(false)
      expect(manager.getProfileNumber('profile-a-1234')).toBe(3)
      // The old number of the removed profile is not reused.
      expect(manager.getProfileNumber('profile-b-1234')).toBe(2)
    })
  })

  describe('re-pairing a revoked profile', () => {
    async function revokeFirstProfile(): Promise<string> {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')
      await vi.waitFor(() => expect(mockFsWriteFile).toHaveBeenCalledTimes(1))
      await expect(manager.removeProfile('profile-a-1234')).resolves.toBe(true)
      expect(manager.isProfileRevoked('profile-a-1234')).toBe(true)
      const challenge = manager.issueRepairChallenge('profile-a-1234')
      expect(challenge).not.toBeNull()
      return challenge as string
    }

    function lastWrittenProfiles(): Array<{ id: string; profileNumber: number }> {
      const writes = mockFsWriteFile.mock.calls.filter(([filePath]) => isProfileTempWrite(filePath))
      return (
        JSON.parse(String(writes.at(-1)![1])) as {
          profiles: Array<{ id: string; profileNumber: number }>
        }
      ).profiles
    }

    it('does not rewind the counter or expose the staged profile when the write fails', async () => {
      const challenge = await revokeFirstProfile()
      const rejecters: Array<(error: Error) => void> = []
      let writeCount = 0
      mockFsWriteFile.mockImplementation(() => {
        writeCount += 1
        if (writeCount <= 2) {
          // The repair write and its retry stay in flight until the test decides.
          return new Promise<void>((_resolve, reject) => {
            rejecters.push(reject)
          })
        }
        return Promise.resolve()
      })

      const repairing = manager.repairProfile('profile-a-1234', challenge)
      await vi.waitFor(() => expect(rejecters).toHaveLength(1))

      // The repair has reserved its number but has not committed the profile.
      expect(manager.hasProfile('profile-a-1234')).toBe(false)
      expect(manager.isProfileRevoked('profile-a-1234')).toBe(true)

      // A different profile registers while the repair write is pending. It must
      // take the number after the reservation, not the reserved one.
      manager.markExtensionSeen('profile-b-1234', 'İş Chrome')
      expect(manager.getProfileNumber('profile-b-1234')).toBe(3)

      rejecters[0](new Error('the disk is full'))
      await vi.waitFor(() => expect(rejecters).toHaveLength(2))
      rejecters[1](new Error('the disk is full'))

      await expect(repairing).resolves.toEqual({ success: false, error: 'write_failed' })

      // The failed repair consumed no state other than the reserved number: the
      // profile is still revoked, the other profile kept its number and the next
      // registration cannot collide.
      expect(manager.hasProfile('profile-a-1234')).toBe(false)
      expect(manager.isProfileRevoked('profile-a-1234')).toBe(true)
      expect(manager.getProfileNumber('profile-b-1234')).toBe(3)
      expect((manager as unknown as { _nextProfileNumber: number })._nextProfileNumber).toBe(4)
      expect(manager.issueRepairChallenge('profile-a-1234')).toBe(challenge)

      // The queued write from the other profile did not persist the staged repair
      // while it was still uncommitted.
      const afterFailure = lastWrittenProfiles()
      expect(afterFailure.map((profile) => profile.id)).toEqual(['profile-b-1234'])

      // A retry with the same challenge is safe and gets the next number.
      await expect(manager.repairProfile('profile-a-1234', challenge)).resolves.toEqual({
        success: true,
        profileNumber: 4
      })
      const repairedNumbers = manager
        .getExtensionInfo()
        .profiles.map((profile) => profile.profileNumber)
      expect(new Set(repairedNumbers).size).toBe(repairedNumbers.length)
      expect(repairedNumbers.sort((left, right) => left - right)).toEqual([3, 4])
    })

    it('reuses an unexpired challenge instead of breaking an ongoing pairing', () => {
      manager.markExtensionSeen('profile-a-1234', 'Ana Chrome')

      return manager.removeProfile('profile-a-1234').then(() => {
        const first = manager.issueRepairChallenge('profile-a-1234')
        const second = manager.issueRepairChallenge('profile-a-1234')

        expect(first).not.toBeNull()
        expect(second).toBe(first)
      })
    })

    it('rejects an expired challenge', async () => {
      const challenge = await revokeFirstProfile()
      const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60 * 1000)
      try {
        await expect(manager.repairProfile('profile-a-1234', challenge)).resolves.toEqual({
          success: false,
          error: 'invalid_challenge'
        })
      } finally {
        spy.mockRestore()
      }
      expect(manager.hasProfile('profile-a-1234')).toBe(false)
    })

    it('lets only one of two concurrent repairs with the same challenge succeed', async () => {
      const challenge = await revokeFirstProfile()

      const results = await Promise.all([
        manager.repairProfile('profile-a-1234', challenge),
        manager.repairProfile('profile-a-1234', challenge)
      ])

      expect(results.filter((result) => result.success)).toHaveLength(1)
      expect(manager.getExtensionInfo().profiles).toHaveLength(1)
      expect(manager.getProfileNumber('profile-a-1234')).not.toBeNull()
    })
  })

  describe('stopServer', () => {
    beforeEach(async () => {
      await manager.initialize()
    })

    it('closes the HTTP server, clears interval, sets status to disconnected', () => {
      expect(manager.connectionStatus).toBe('connecting')

      manager.stopServer()

      expect(mockServerClose).toHaveBeenCalledTimes(1)
      expect(mockServerRemoveAllListeners).toHaveBeenCalledTimes(1)
      expect(manager.connectionStatus).toBe('disconnected')
    })

    it('still closes the server when listener cleanup throws', () => {
      mockServerRemoveAllListeners.mockImplementationOnce(() => {
        throw new Error('already disposed')
      })

      manager.stopServer()

      expect(mockServerClose).toHaveBeenCalledTimes(1)
      expect(manager.connectionStatus).toBe('disconnected')
    })
  })

  describe('bridge origin validation', () => {
    const EXTENSION_ORIGIN = QUIZLAB_EXTENSION_ORIGIN
    const DEV_EXTENSION_ORIGIN = QUIZLAB_DEV_EXTENSION_ORIGIN

    beforeEach(async () => {
      await manager.initialize()
    })

    function getRequestHandler() {
      // A test may initialize the manager twice (release and development); the
      // newest handler belongs to the newest run.
      const createCalls = mockCreateServer.mock.calls.filter(
        (call) => typeof call[0] === 'function'
      )
      return createCalls.at(-1)![0] as (req: unknown, res: unknown) => void
    }

    function fakeRes() {
      return {
        writeHead: vi.fn(),
        end: vi.fn(),
        setHeader: vi.fn()
      }
    }

    it('pins the expected origin to the release extension id', () => {
      const managerAny = manager as unknown as { _expectedExtensionOrigin: string | null }
      expect(managerAny._expectedExtensionOrigin).toBe(
        'chrome-extension://follalbajmbjmkejipfikekdiodbkggp'
      )
    })

    function requestHealth(
      origin: string | undefined,
      headers: Record<string, string> = {}
    ): ReturnType<typeof fakeRes> {
      const handler = getRequestHandler()
      const res = fakeRes()
      handler(
        {
          method: 'GET',
          url: '/api/health',
          headers: { ...headers, ...(origin === undefined ? {} : { origin }) }
        },
        res
      )
      return res
    }

    it('never serves the pairing code over HTTP', () => {
      const res = requestHealth(EXTENSION_ORIGIN)
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
      expect(JSON.parse(res.end.mock.calls[0][0]).secret).toBeUndefined()
    })

    it('reports its environment in the health answer', () => {
      const res = requestHealth(EXTENSION_ORIGIN)
      expect(JSON.parse(res.end.mock.calls[0][0]).environment).toBe('prod')
    })

    it.each([false, true])('rejects arbitrary website origins (packaged=%s)', (packaged) => {
      mockApp.isPackaged = packaged
      const res = requestHealth('https://evil.example.com')
      expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything())
    })

    it.each([false, true])('rejects requests with no Origin header (packaged=%s)', (packaged) => {
      mockApp.isPackaged = packaged
      const res = requestHealth(undefined)
      expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything())
    })

    it.each([false, true])(
      'rejects localhost origins on any other port (packaged=%s)',
      (packaged) => {
        mockApp.isPackaged = packaged
        const res = requestHealth('http://localhost:9999')
        expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything())
      }
    )

    it('serves the dev server origin only in development', async () => {
      expect(requestHealth('http://localhost:5173').writeHead).toHaveBeenCalledWith(
        403,
        expect.anything()
      )

      mockApp.isPackaged = false
      await manager.initialize()
      expect(requestHealth('http://localhost:5173').writeHead).toHaveBeenCalledWith(
        200,
        expect.anything()
      )
    })

    it('pins the dev extension origin on the development bridge', async () => {
      mockApp.isPackaged = false
      await manager.initialize()

      expect(
        (manager as unknown as { _expectedExtensionOrigin: string | null })._expectedExtensionOrigin
      ).toBe(DEV_EXTENSION_ORIGIN)
      expect(requestHealth(DEV_EXTENSION_ORIGIN).writeHead).toHaveBeenCalledWith(
        200,
        expect.anything()
      )
      expect(JSON.parse(requestHealth(DEV_EXTENSION_ORIGIN).end.mock.calls[0][0]).environment).toBe(
        'dev'
      )
    })

    it('refuses the release extension on the development bridge', async () => {
      mockApp.isPackaged = false
      await manager.initialize()

      expect(requestHealth(EXTENSION_ORIGIN).writeHead).toHaveBeenCalledWith(403, expect.anything())
    })

    it('refuses the development extension on the release bridge', async () => {
      expect(requestHealth(DEV_EXTENSION_ORIGIN).writeHead).toHaveBeenCalledWith(
        403,
        expect.anything()
      )
    })

    it('refuses a request that names the other environment', async () => {
      const res = requestHealth(EXTENSION_ORIGIN, { 'x-quizlab-environment': 'dev' })
      expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything())
    })

    it('accepts a request that names its own environment', () => {
      const res = requestHealth(EXTENSION_ORIGIN, { 'x-quizlab-environment': 'prod' })
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    })

    it('accepts a release extension that predates the environment header', () => {
      const res = requestHealth(EXTENSION_ORIGIN)
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    })

    describe('CORS headers', () => {
      function acaoValues(res: ReturnType<typeof fakeRes>) {
        return res.setHeader.mock.calls
          .filter((call) => call[0] === 'Access-Control-Allow-Origin')
          .map((call) => call[1])
      }

      it('echoes the exact allowlisted origin — never a wildcard', () => {
        const handler = getRequestHandler()
        const res = fakeRes()
        handler(
          {
            method: 'GET',
            url: '/api/health',
            headers: { origin: EXTENSION_ORIGIN }
          },
          res
        )
        expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
        expect(acaoValues(res)).toEqual([EXTENSION_ORIGIN])
        expect(res.setHeader.mock.calls.flat()).not.toContain('*')
      })

      it('sets no Access-Control-Allow-Origin for disallowed origins', () => {
        const handler = getRequestHandler()
        const res = fakeRes()
        handler(
          {
            method: 'GET',
            url: '/api/health',
            headers: { origin: 'https://evil.com' }
          },
          res
        )
        expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything())
        expect(acaoValues(res)).toEqual([])
      })

      it('answers OPTIONS preflights from allowed origins with 204 and echoed origin', () => {
        const handler = getRequestHandler()
        const res = fakeRes()
        handler(
          {
            method: 'OPTIONS',
            url: '/api/health',
            headers: { origin: EXTENSION_ORIGIN }
          },
          res
        )
        expect(res.writeHead).toHaveBeenCalledWith(204)
        expect(acaoValues(res)).toEqual([EXTENSION_ORIGIN])
      })

      it('rejects OPTIONS preflights from disallowed origins with 403', () => {
        const handler = getRequestHandler()
        const res = fakeRes()
        handler(
          {
            method: 'OPTIONS',
            url: '/api/health',
            headers: { origin: 'http://localhost:9999' }
          },
          res
        )
        expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything())
        expect(acaoValues(res)).toEqual([])
      })

      it('answers OPTIONS preflights from the dev origin with 204', async () => {
        mockApp.isPackaged = false
        await manager.initialize()
        const handler = getRequestHandler()
        const res = fakeRes()
        handler(
          {
            method: 'OPTIONS',
            url: '/api/health',
            headers: { origin: 'http://localhost:5173' }
          },
          res
        )
        expect(res.writeHead).toHaveBeenCalledWith(204)
        expect(acaoValues(res)).toEqual(['http://localhost:5173'])
      })
    })
  })

  describe('the liveness of the extension', () => {
    beforeEach(async () => {
      const state = manager as unknown as {
        _connectionStatus: string
        _waitingSince: number | null
        _extensionLastSeenAt: number
      }
      state._connectionStatus = 'connecting'
      state._waitingSince = Date.now()
      state._extensionLastSeenAt = 0
      await manager.initialize()
      ;(
        manager as unknown as { _expectedExtensionOrigin: string | null }
      )._expectedExtensionOrigin = QUIZLAB_EXTENSION_ORIGIN
    })

    function request(url: string, origin: string | undefined) {
      const createCall = mockCreateServer.mock.calls.find((call) => typeof call[0] === 'function')
      const handler = createCall![0] as (req: unknown, res: unknown) => void
      const res = { writeHead: vi.fn(), end: vi.fn(), setHeader: vi.fn() }
      handler(
        {
          method: 'GET',
          url,
          headers: origin === undefined ? {} : { origin }
        },
        res
      )
      return res
    }

    it('marks the extension as connected when a request comes from its origin', () => {
      expect(manager.connectionStatus).toBe('connecting')

      request('/api/health', QUIZLAB_EXTENSION_ORIGIN)

      expect(manager.connectionStatus).toBe('connected')
    })

    it('does not mark the extension as connected for a foreign origin', () => {
      request('/api/health', 'https://evil.example.com')

      expect(manager.connectionStatus).toBe('connecting')
    })
  })

  describe('the protocol version of the extension', () => {
    beforeEach(async () => {
      ;(
        manager as unknown as { _extensionProtocolVersion: number | null }
      )._extensionProtocolVersion = null
      await manager.initialize()
      ;(
        manager as unknown as { _expectedExtensionOrigin: string | null }
      )._expectedExtensionOrigin = QUIZLAB_EXTENSION_ORIGIN
    })

    function requestHealth(version?: string) {
      const createCall = mockCreateServer.mock.calls.find((call) => typeof call[0] === 'function')
      const handler = createCall![0] as (req: unknown, res: unknown) => void
      const res = { writeHead: vi.fn(), end: vi.fn(), setHeader: vi.fn() }
      handler(
        {
          method: 'GET',
          url: '/api/health',
          headers: {
            origin: QUIZLAB_EXTENSION_ORIGIN,
            ...(version === undefined ? {} : { 'x-protocol-version': version })
          }
        },
        res
      )
      return res
    }

    it('knows no version before the extension says one', () => {
      expect(manager.getExtensionProtocolVersion()).toBeNull()
    })

    it('remembers the version the extension reported', () => {
      requestHealth('2')
      expect(manager.getExtensionProtocolVersion()).toBe(2)
    })

    it('ignores a version that is not a number', () => {
      requestHealth('two')
      expect(manager.getExtensionProtocolVersion()).toBeNull()
    })

    it('forgets the version when the bridge stops', () => {
      requestHealth('2')
      expect(manager.getExtensionProtocolVersion()).toBe(2)

      manager.stopServer()

      expect(manager.getExtensionProtocolVersion()).toBeNull()
    })
  })
})
