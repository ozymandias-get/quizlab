import { beforeEach, describe, expect, it, vi } from 'vitest'

const fakeSession = {
  cookies: {
    get: vi.fn(),
    set: vi.fn(),
    remove: vi.fn(),
    flushStore: vi.fn()
  },
  clearStorageData: vi.fn(),
  clearAuthCache: vi.fn(),
  flushStorageData: vi.fn()
}

/** The protocol version the mocked extension reported. */
const extensionProtocolVersion = { value: 3 as number | null }
/** The profile selection the mocked native-messaging manager exposes. */
const profileSelection = vi.hoisted(() => ({
  hasProfile: vi.fn(
    (profileId: string) => profileId === 'known-profile-1234' || profileId === 'other-profile-1234'
  ),
  getSelectedProfileId: vi.fn((): string | null => null),
  selectProfile: vi.fn(async (_profileId: string) => true),
  removeProfile: vi.fn(async () => true),
  renameProfile: vi.fn(async (): Promise<'ok' | 'unknown_profile' | 'write_failed'> => 'ok'),
  beginSelectionChange: vi.fn(),
  endSelectionChange: vi.fn()
}))

vi.mock('electron', () => ({
  session: { fromPartition: () => fakeSession },
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('../../../features/native-messaging/nativeMessagingManager.js', () => ({
  nativeMessagingManager: {
    getExtensionInfo: () => ({ status: 'connected', paired: true }),
    getExtensionProtocolVersion: () => extensionProtocolVersion.value,
    hasProfile: profileSelection.hasProfile,
    getSelectedProfileId: profileSelection.getSelectedProfileId,
    selectProfile: profileSelection.selectProfile,
    removeProfile: profileSelection.removeProfile,
    renameProfile: profileSelection.renameProfile,
    beginSelectionChange: profileSelection.beginSelectionChange,
    endSelectionChange: profileSelection.endSelectionChange
  }
}))

vi.mock('../../../features/web-session/siteSessionPartitions.js', () => ({
  // Every partition of this test is one the app has used before.
  partitionExistsOnDisk: vi.fn(async () => true)
}))

vi.mock('../../../features/web-session/siteSessionQuarantine.js', () => ({
  readQuarantineMarker: vi.fn(async () => 'absent'),
  writeQuarantineMarker: vi.fn(async () => true),
  clearQuarantineMarker: vi.fn(async () => true)
}))

import {
  isExtensionVersionOk,
  SiteSessionService
} from '../../../features/web-session/siteSessionService.js'
import { acceptSiteSessionPacket } from '../../../features/web-session/siteSessionBridge.js'
import { invalidateSiteSessionListCache } from '../../../features/web-session/siteSessionListCache.js'
import { partitionExistsOnDisk } from '../../../features/web-session/siteSessionPartitions.js'
import { clearQuarantineMarker } from '../../../features/web-session/siteSessionQuarantine.js'

const CHATGPT = {
  siteId: 'chatgpt',
  hostname: 'chatgpt.com',
  origins: ['https://chatgpt.com'],
  partition: 'persist:ai_chatgpt',
  cookieDomains: ['.chatgpt.com', '.openai.com'],
  labelKey: 'ws_target_chatgpt',
  kind: 'builtin' as const,
  memberAppIds: ['chatgpt']
}

const DEEPSEEK = {
  ...CHATGPT,
  siteId: 'deepseek',
  hostname: 'chat.deepseek.com',
  origins: ['https://chat.deepseek.com'],
  partition: 'persist:ai_deepseek',
  cookieDomains: ['.deepseek.com'],
  labelKey: 'ws_target_deepseek',
  memberAppIds: ['deepseek']
}

const LOCAL_COOKIE = { name: 'session', domain: '.chatgpt.com', path: '/', secure: true }

function makeService(
  overrides: {
    enabled?: boolean
    localCookies?: unknown[]
    extensionConnected?: boolean
    extensionVersionOk?: boolean
    lastResult?: 'imported' | 'no_cookies' | 'permission_missing' | 'failed' | null
    lastError?: string | null
    target?: typeof CHATGPT
  } = {}
) {
  const target = overrides.target ?? CHATGPT
  const remove = vi.fn().mockResolvedValue({})
  const set = vi.fn().mockResolvedValue({})
  const get = vi.fn().mockResolvedValue(overrides.localCookies ?? [])
  const clearStorageData = vi.fn().mockResolvedValue(undefined)
  const clearAuthCache = vi.fn().mockResolvedValue(undefined)
  const session = {
    cookies: { get, set, remove, flushStore: vi.fn().mockResolvedValue(undefined) },
    clearStorageData,
    clearAuthCache,
    flushStorageData: vi.fn()
  }
  const config = {
    read: vi.fn().mockResolvedValue({
      version: 1 as const,
      configVersion: 3,
      targets: {
        [target.siteId]: {
          enabled: overrides.enabled ?? false,
          importedAt: null,
          lastResult: overrides.lastResult ?? null,
          lastError: overrides.lastError ?? null
        }
      }
    }),
    setEnabled: vi.fn().mockResolvedValue(undefined),
    resetResults: vi.fn().mockResolvedValue(undefined),
    recordResult: vi.fn().mockResolvedValue(undefined),
    requestResync: vi.fn().mockResolvedValue(undefined)
  }
  const service = new SiteSessionService({
    config,
    loadTargets: async () => [target],
    resolveSession: () => session as never,
    isExtensionConnected: () => overrides.extensionConnected ?? true,
    isExtensionVersionOk: () => overrides.extensionVersionOk ?? true
  })
  return { service, session, config, remove, set, get, clearStorageData, clearAuthCache }
}

describe('SiteSessionService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(partitionExistsOnDisk).mockResolvedValue(true)
    // The list is kept for a couple of seconds: every test starts with an
    // empty cache, or it would read the list of the test before it.
    invalidateSiteSessionListCache()
  })

  it('lists every target with the import switched off by default', async () => {
    const { service } = makeService()
    const result = await service.list()
    expect(result.views).toHaveLength(1)
    expect(result.views.every((view) => view.enabled === false)).toBe(true)
  })

  it('rebuilds an in-flight list invalidated by a session change', async () => {
    const { service, config } = makeService()
    const oldState = await config.read()
    let release!: (value: typeof oldState) => void
    config.read.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      })
    )
    const pending = service.list()
    invalidateSiteSessionListCache()
    config.read.mockResolvedValue({
      ...oldState,
      targets: { chatgpt: { ...oldState.targets.chatgpt, enabled: true } }
    })
    release(oldState)
    expect((await pending).views[0].enabled).toBe(true)
    expect((await service.list()).views[0].enabled).toBe(true)
  })

  it('never hands a partition to the renderer', async () => {
    const { service } = makeService()
    const result = await service.list()
    expect(result.views[0]).not.toHaveProperty('partition')
    expect(JSON.stringify(result)).not.toContain('persist:')
  })

  it('reports the state of the extension next to the sites', async () => {
    const { service } = makeService({ extensionConnected: false, extensionVersionOk: false })
    const result = await service.list()
    expect(result.extensionConnected).toBe(false)
    expect(result.extensionVersionOk).toBe(false)
  })

  it('reports a manual session when the app already holds one', async () => {
    const { service } = makeService({ localCookies: [LOCAL_COOKIE] })
    const result = await service.list()
    expect(result.views[0].status).toBe('manual_session')
  })

  it('reports a signed out site when the app holds no session for it', async () => {
    const { service } = makeService()
    const result = await service.list()
    expect(result.views[0].status).toBe('signed_out')
  })

  it('does not report a browser-storage site as signed in after a cookie import', async () => {
    // DeepSeek authenticates through localStorage.userToken: the cookie
    // import itself is not a verified sign-in, so the row stays neutral
    // instead of claiming the cookie success or a permanent sign-in warning.
    const { service } = makeService({
      target: DEEPSEEK,
      enabled: true,
      lastResult: 'imported',
      localCookies: [{ ...LOCAL_COOKIE, domain: '.deepseek.com' }]
    })
    const result = await service.list()
    expect(result.views[0].status).toBe('imported_unverified')
  })

  it('tells an empty browser apart from a failed import', async () => {
    // The extension reports both states; only one of them is a failure the
    // user can do something about, and the row has to say which is which.
    const empty = makeService({ enabled: true, lastResult: 'no_cookies' })
    expect((await empty.service.list()).views[0].status).toBe('no_cookies_in_browser')

    invalidateSiteSessionListCache()
    const failed = makeService({
      enabled: true,
      lastResult: 'failed',
      lastError: 'import_failed'
    })
    const result = await failed.service.list()
    expect(result.views[0].status).toBe('import_failed')
    expect(result.views[0].lastError).toBe('import_failed')

    invalidateSiteSessionListCache()
    const missing = makeService({ enabled: true, lastResult: 'permission_missing' })
    expect((await missing.service.list()).views[0].status).toBe('permission_missing')
  })

  it('reports an outdated extension instead of a missing one', async () => {
    // The extension is connected but speaks an older protocol: the user has
    // to reload it. The connection is what tells the two apart, and the
    // connection is only known when the extension really talks to the app.
    const { service } = makeService({
      enabled: true,
      extensionConnected: true,
      extensionVersionOk: false
    })
    const result = await service.list()
    expect(result.views[0].status).toBe('extension_outdated')
  })

  it('reports a missing extension when it does not talk to the app', async () => {
    const { service } = makeService({
      enabled: true,
      extensionConnected: false,
      extensionVersionOk: false
    })
    const result = await service.list()
    expect(result.views[0].status).toBe('extension_missing')
  })

  it('wipes the session only after the import that is running has written', async () => {
    // The import and the toggle of the same site may not overlap: a cookie
    // that is written after the wipe brings the session the user just
    // cancelled back, and nothing corrects it afterwards.
    const { service, config, session, set, remove } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })

    let releaseWrite: () => void = () => {}
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    set.mockImplementation(async () => {
      await writeGate
      return {}
    })

    const importing = acceptSiteSessionPacket(
      {
        targetId: 'chatgpt',
        status: 'ok',
        cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
      },
      {
        config: config as never,
        loadTargets: async () => [CHATGPT],
        resolveSession: () => session as never
      }
    )

    const toggling = service.setEnabled('chatgpt', false)

    // The toggle has to wait for the import: the wipe must be the last thing
    // that happens to the site.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(remove).not.toHaveBeenCalled()

    releaseWrite()
    await Promise.all([importing, toggling])

    expect(set.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0])
  })

  it('clears the session when the import is switched off', async () => {
    const { service, config, remove, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    const result = await service.setEnabled('chatgpt', false)
    expect(result.success).toBe(true)
    expect(config.setEnabled).toHaveBeenCalledWith('chatgpt', false)
    expect(remove).toHaveBeenCalledWith('https://chatgpt.com/', 'session')
    expect(clearStorageData).toHaveBeenCalled()
  })

  it('waits for a switch-off wipe before switching the same site on again', async () => {
    const { service, config, clearStorageData } = makeService({ enabled: true })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    clearStorageData.mockImplementation(async () => {
      await gate
    })
    const turningOff = service.setEnabled('chatgpt', false)
    await vi.waitFor(() => expect(clearStorageData).toHaveBeenCalled())
    const turningOn = service.setEnabled('chatgpt', true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(config.setEnabled).not.toHaveBeenCalledWith('chatgpt', true)
    release()
    await Promise.all([turningOff, turningOn])
    expect(config.setEnabled.mock.calls.map((args) => args[1])).toEqual([false, true])
  })

  it('writes the switch before it wipes the session', async () => {
    const { service, config, remove } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })

    await service.setEnabled('chatgpt', false)

    // The order is the invariant: a wipe that ran first would be undone by a
    // packet that arrives while the switch is still on.
    expect(config.setEnabled.mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[0]
    )
  })

  it('does not wipe the session when the switch could not be written', async () => {
    const { service, config, remove, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    config.setEnabled.mockRejectedValue(new Error('the disk is full'))

    const result = await service.setEnabled('chatgpt', false)

    expect(result.success).toBe(false)
    expect(result.error).toBe('write_failed')
    expect(remove).not.toHaveBeenCalled()
    expect(clearStorageData).not.toHaveBeenCalled()
  })

  it('tells the user that the switch was written but the session stayed', async () => {
    const { service, config, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    clearStorageData.mockRejectedValue(new Error('the session is locked'))

    const result = await service.setEnabled('chatgpt', false)

    // The switch was written, so the action did not fail as a whole — the
    // user has to know that the session is still there.
    expect(result.success).toBe(false)
    expect(result.error).toBe('switch_off_wipe_failed')
    expect(result.detail).toBeTruthy()
    expect(config.setEnabled).toHaveBeenCalledWith('chatgpt', false)
  })

  it('writes only the switch when the import is switched on', async () => {
    const { service, config, set, remove, clearStorageData } = makeService({ enabled: false })
    const result = await service.setEnabled('chatgpt', true)
    expect(result.success).toBe(true)
    expect(config.setEnabled).toHaveBeenCalledWith('chatgpt', true)
    expect(set).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(clearStorageData).not.toHaveBeenCalled()
  })

  it('does not report a recovery while the quarantine marker survives', async () => {
    const { service, config } = makeService({ enabled: false })
    vi.mocked(clearQuarantineMarker).mockResolvedValueOnce(false)

    const result = await service.setEnabled('chatgpt', true)

    expect(result).toEqual({ success: false, error: 'write_failed' })
    // The switch is not written: turning it on would claim a recovery that the
    // durable marker still contradicts.
    expect(config.setEnabled).not.toHaveBeenCalled()
  })

  it('tells the user when the switch could not be written', async () => {
    const { service, config, remove } = makeService({ enabled: false })
    config.setEnabled.mockRejectedValue(new Error('the disk is full'))
    const result = await service.setEnabled('chatgpt', true)
    expect(result.success).toBe(false)
    expect(result.error).toBe('write_failed')
    expect(remove).not.toHaveBeenCalled()
  })

  it('refuses a site the app does not know', async () => {
    const { service, config } = makeService()
    const result = await service.setEnabled('nope', true)
    expect(result.success).toBe(false)
    expect(result.error).toBe('unknown_target')
    expect(config.setEnabled).not.toHaveBeenCalled()
  })

  it('clears the session of a site without changing its switch', async () => {
    const { service, config, remove, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    const result = await service.clear('chatgpt')
    expect(result.success).toBe(true)
    expect(config.setEnabled).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledWith('https://chatgpt.com/', 'session')
    expect(clearStorageData).toHaveBeenCalled()
  })

  it('does not report a cleared session while the quarantine marker survives', async () => {
    const { service, config } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    vi.mocked(clearQuarantineMarker).mockResolvedValueOnce(false)

    const result = await service.clear('chatgpt')

    expect(result.success).toBe(false)
    expect(result.error).toBe('wipe_failed')
    // The config would make the next start forget the quarantine while the
    // marker brings it back; keep both sides unchanged until a retry works.
    expect(config.resetResults).not.toHaveBeenCalled()
  })

  it('refuses to clear a site the app does not know', async () => {
    const { service } = makeService()
    const result = await service.clear('nope')
    expect(result.success).toBe(false)
    expect(result.error).toBe('unknown_target')
  })

  it('does not clear the auth cache of a partition shared with another site', async () => {
    const shared = {
      ...CHATGPT,
      siteId: 'gemini',
      hostname: 'gemini.google.com',
      origins: ['https://gemini.google.com'],
      partition: CHATGPT.partition
    }
    const session = {
      cookies: {
        get: vi.fn().mockResolvedValue([]),
        set: vi.fn(),
        remove: vi.fn(),
        flushStore: vi.fn().mockResolvedValue(undefined)
      },
      clearStorageData: vi.fn().mockResolvedValue(undefined),
      clearAuthCache: vi.fn().mockResolvedValue(undefined),
      flushStorageData: vi.fn().mockResolvedValue(undefined)
    }
    const config = {
      read: vi.fn().mockResolvedValue({
        version: 1 as const,
        configVersion: 1,
        targets: {}
      }),
      setEnabled: vi.fn().mockResolvedValue(undefined),
      resetResults: vi.fn().mockResolvedValue(undefined),
      recordResult: vi.fn().mockResolvedValue(undefined)
    }
    const service = new SiteSessionService({
      config,
      loadTargets: async () => [CHATGPT, shared],
      resolveSession: () => session as never,
      isExtensionConnected: () => true,
      isExtensionVersionOk: () => true
    })

    await expect(service.clear('chatgpt')).resolves.toEqual({ success: true })

    expect(session.clearStorageData).toHaveBeenCalled()
    // Electron's auth cache is partition-wide; the other site keeps its
    // credentials.
    expect(session.clearAuthCache).not.toHaveBeenCalled()
  })
})

describe('the list of the sites', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    invalidateSiteSessionListCache()
  })

  it('serves the second reader the list it already built', async () => {
    // The button in the bottom bar and the settings behind it ask for the
    // list at the same time: the state of the sites is read once.
    const { service, config } = makeService()

    await service.list()
    await service.list()

    expect(config.read).toHaveBeenCalledTimes(1)
  })

  it('does not keep the list after a switch was turned', async () => {
    const { service, config } = makeService()

    await service.list()
    await service.setEnabled('chatgpt', true)
    await service.list()

    expect(config.read).toHaveBeenCalledTimes(2)
  })

  it('does not keep the list after a session was cleared', async () => {
    const { service, config } = makeService({ enabled: true, localCookies: [LOCAL_COOKIE] })

    await service.list()
    await service.clear('chatgpt')
    await service.list()

    expect(config.read).toHaveBeenCalledTimes(2)
  })

  it('does not keep the list after an import', async () => {
    // The import happens in the bridge: the row shows the outcome of the
    // last import, so the list that is kept may not survive it.
    const { service, config, session } = makeService({ enabled: true })

    await service.list()

    await acceptSiteSessionPacket(
      {
        targetId: 'chatgpt',
        status: 'ok',
        cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
      },
      {
        config: {
          read: vi.fn().mockResolvedValue({
            version: 1,
            configVersion: 3,
            targets: {
              chatgpt: {
                enabled: true,
                importedAt: null,
                lastResult: null,
                lastError: null
              }
            }
          }),
          recordResult: vi.fn()
        } as never,
        loadTargets: async () => [CHATGPT],
        resolveSession: () => session as never
      }
    )

    await service.list()

    expect(config.read).toHaveBeenCalledTimes(2)
  })
})

describe('the Chrome profile selection', () => {
  beforeEach(() => {
    profileSelection.hasProfile.mockClear()
    profileSelection.selectProfile.mockClear()
    profileSelection.selectProfile.mockResolvedValue(true)
    profileSelection.getSelectedProfileId.mockReset()
    profileSelection.getSelectedProfileId.mockReturnValue(null)
    profileSelection.beginSelectionChange.mockClear()
    profileSelection.endSelectionChange.mockClear()
    profileSelection.beginSelectionChange.mockImplementation(() => {})
    profileSelection.endSelectionChange.mockImplementation(() => {})
  })

  it('closes the bridge before the old sessions are wiped and opens it after the switch', async () => {
    const { service, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })

    await expect(service.selectExtensionProfile('known-profile-1234')).resolves.toEqual({
      success: true
    })

    const order = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0]
    // A packet from either profile that lands between the switch and the wipe
    // would be written into a session that is being cleared, so the whole
    // sequence has to be one closed window.
    expect(order(profileSelection.beginSelectionChange)).toBeLessThan(order(clearStorageData))
    expect(order(clearStorageData)).toBeLessThan(order(profileSelection.selectProfile))
    expect(order(profileSelection.selectProfile)).toBeLessThan(
      order(profileSelection.endSelectionChange)
    )
  })

  it('selects a profile the extension bridge has seen', async () => {
    const { service } = makeService()

    await expect(service.selectExtensionProfile('known-profile-1234')).resolves.toEqual({
      success: true
    })
    expect(profileSelection.selectProfile).toHaveBeenCalledWith('known-profile-1234')
  })

  it('refuses a profile the app has never heard from', async () => {
    const { service } = makeService()

    await expect(service.selectExtensionProfile('ghost-profile-1234')).resolves.toEqual({
      success: false,
      error: 'unknown_profile'
    })
    expect(profileSelection.selectProfile).not.toHaveBeenCalled()
  })

  it('reports a selection that could not be written', async () => {
    profileSelection.selectProfile.mockResolvedValue(false)
    const { service } = makeService()

    await expect(service.selectExtensionProfile('known-profile-1234')).resolves.toEqual({
      success: false,
      error: 'write_failed'
    })
  })

  it('does not claim a re-import happened when the request could not be written', async () => {
    profileSelection.selectProfile.mockResolvedValue(false)
    const { service, config } = makeService({ enabled: true, localCookies: [LOCAL_COOKIE] })
    config.requestResync.mockRejectedValue(new Error('the disk is full'))

    const result = await service.selectExtensionProfile('known-profile-1234')

    expect(result).toMatchObject({
      success: false,
      error: 'write_failed',
      clearedSiteIds: ['chatgpt'],
      partial: true
    })
    // The field means "the request was written", never "the sessions came
    // back". A failure leaves it absent.
    expect(result.reimportRequested).toBeUndefined()
  })

  it('reports the sites whose sessions were cleared when another site fails', async () => {
    const second = {
      ...CHATGPT,
      siteId: 'claude',
      hostname: 'claude.ai',
      origins: ['https://claude.ai'],
      partition: 'persist:ai_claude',
      cookieDomains: ['.claude.ai']
    }
    const third = {
      ...CHATGPT,
      siteId: 'gemini',
      hostname: 'gemini.google.com',
      origins: ['https://gemini.google.com'],
      partition: 'persist:ai_gemini',
      cookieDomains: ['.google.com']
    }
    const sessionFor = (clearStorageData = vi.fn().mockResolvedValue(undefined)) => ({
      cookies: {
        get: vi.fn().mockResolvedValue([]),
        set: vi.fn(),
        remove: vi.fn(),
        flushStore: vi.fn().mockResolvedValue(undefined)
      },
      clearStorageData,
      clearAuthCache: vi.fn().mockResolvedValue(undefined),
      flushStorageData: vi.fn()
    })
    const chatgptSession = sessionFor()
    const claudeSession = sessionFor(vi.fn().mockRejectedValue(new Error('the session is locked')))
    const geminiSession = sessionFor()
    const sessions: Record<string, ReturnType<typeof sessionFor>> = {
      [CHATGPT.partition]: chatgptSession,
      [second.partition]: claudeSession,
      [third.partition]: geminiSession
    }
    const config = {
      read: vi.fn().mockResolvedValue({
        version: 1 as const,
        configVersion: 3,
        targets: {
          chatgpt: { enabled: true, importedAt: null, lastResult: null, lastError: null },
          claude: { enabled: true, importedAt: null, lastResult: null, lastError: null },
          gemini: { enabled: true, importedAt: null, lastResult: null, lastError: null }
        }
      }),
      setEnabled: vi.fn().mockResolvedValue(undefined),
      resetResults: vi.fn().mockResolvedValue(undefined),
      recordResult: vi.fn().mockResolvedValue(undefined),
      requestResync: vi.fn().mockResolvedValue(undefined)
    }
    const service = new SiteSessionService({
      config,
      loadTargets: async () => [CHATGPT, second, third],
      resolveSession: (partition) => sessions[partition] as never,
      isExtensionConnected: () => true,
      isExtensionVersionOk: () => true
    })

    const result = await service.selectExtensionProfile('known-profile-1234')

    // The wipe is not atomic: the sites that were already cleared are
    // reported instead of being rolled back or hidden.
    expect(result).toEqual({
      success: false,
      error: 'wipe_failed',
      clearedSiteIds: ['chatgpt', 'gemini'],
      failedSiteIds: ['claude'],
      failedWipes: {
        claude: {
          ok: false,
          cookiesCleared: true,
          storageCleared: false,
          authCacheCleared: true,
          flushFailed: false
        }
      },
      partial: true,
      reimportRequested: true
    })
    expect(profileSelection.selectProfile).not.toHaveBeenCalled()
    // The old profile is still selected and is asked to restore what the
    // partial clear removed.
    expect(config.requestResync).toHaveBeenCalledTimes(1)
    // The old profile stays selected, so it can import the cleared sites again.
    expect(chatgptSession.clearStorageData).toHaveBeenCalled()
    expect(geminiSession.clearStorageData).toHaveBeenCalled()
    expect(claudeSession.clearStorageData).toHaveBeenCalled()
  })
})

describe('the Chrome profile removal', () => {
  beforeEach(() => {
    profileSelection.hasProfile.mockClear()
    profileSelection.getSelectedProfileId.mockReset()
    profileSelection.getSelectedProfileId.mockReturnValue(null)
    profileSelection.removeProfile.mockClear()
    profileSelection.removeProfile.mockResolvedValue(true)
    profileSelection.beginSelectionChange.mockClear()
    profileSelection.endSelectionChange.mockClear()
    profileSelection.beginSelectionChange.mockImplementation(() => {})
    profileSelection.endSelectionChange.mockImplementation(() => {})
    invalidateSiteSessionListCache()
  })

  it('removes a profile that is not the source without touching any session', async () => {
    const { service, clearStorageData } = makeService()

    await expect(service.removeExtensionProfile('known-profile-1234')).resolves.toEqual({
      success: true
    })

    expect(profileSelection.removeProfile).toHaveBeenCalledWith('known-profile-1234')
    expect(clearStorageData).not.toHaveBeenCalled()
    expect(profileSelection.beginSelectionChange).not.toHaveBeenCalled()
  })

  it('refuses a profile the app has never heard from', async () => {
    const { service } = makeService()

    await expect(service.removeExtensionProfile('ghost-profile-1234')).resolves.toEqual({
      success: false,
      error: 'unknown_profile'
    })
    expect(profileSelection.removeProfile).not.toHaveBeenCalled()
  })

  it('clears the imported sessions before it removes the selected source', async () => {
    profileSelection.getSelectedProfileId.mockReturnValue('known-profile-1234')
    const { service, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })

    const result = await service.removeExtensionProfile('known-profile-1234')

    // Removing the source is a source change: no session may outlive the
    // Chrome profile it was taken from.
    expect(result).toMatchObject({ success: true, clearedSiteIds: ['chatgpt'] })
    const order = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0]
    expect(order(profileSelection.beginSelectionChange)).toBeLessThan(order(clearStorageData))
    expect(order(clearStorageData)).toBeLessThan(order(profileSelection.removeProfile))
    expect(order(profileSelection.removeProfile)).toBeLessThan(
      order(profileSelection.endSelectionChange)
    )
  })

  it('keeps the source and asks it to re-import when a session cannot be cleared', async () => {
    profileSelection.getSelectedProfileId.mockReturnValue('known-profile-1234')
    const { service, clearStorageData, config } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    clearStorageData.mockRejectedValue(new Error('the session is locked'))

    const result = await service.removeExtensionProfile('known-profile-1234')

    expect(result).toMatchObject({
      success: false,
      error: 'wipe_failed',
      clearedSiteIds: [],
      failedSiteIds: ['chatgpt'],
      partial: false,
      reimportRequested: true
    })
    expect(profileSelection.removeProfile).not.toHaveBeenCalled()
    expect(config.requestResync).toHaveBeenCalledTimes(1)
  })

  it('reports the cleared sessions when the removal cannot be written', async () => {
    profileSelection.getSelectedProfileId.mockReturnValue('known-profile-1234')
    profileSelection.removeProfile.mockResolvedValue(false)
    const { service, config } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })

    const result = await service.removeExtensionProfile('known-profile-1234')

    expect(result).toMatchObject({
      success: false,
      error: 'write_failed',
      clearedSiteIds: ['chatgpt'],
      partial: true,
      reimportRequested: true
    })
    expect(config.requestResync).toHaveBeenCalledTimes(1)
  })

  it('serializes a removal and a selection that start together', async () => {
    let selected: string | null = 'known-profile-1234'
    const selectionsSeen: Array<string | null> = []
    let releaseWipe!: () => void
    const wipeGate = new Promise<void>((resolve) => {
      releaseWipe = resolve
    })
    profileSelection.getSelectedProfileId.mockImplementation(() => {
      selectionsSeen.push(selected)
      return selected
    })
    profileSelection.removeProfile.mockImplementation(async () => {
      selected = null
      return true
    })
    profileSelection.selectProfile.mockImplementation(async (id: string) => {
      selected = id
      return true
    })
    const { service, clearStorageData } = makeService({
      enabled: true,
      localCookies: [LOCAL_COOKIE]
    })
    // The first wipe — the removal of the selected source — is held open.
    clearStorageData.mockImplementationOnce(() => wipeGate)

    const removing = service.removeExtensionProfile('known-profile-1234')
    const selecting = service.selectExtensionProfile('other-profile-1234')
    await vi.waitFor(() => expect(clearStorageData).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The selection waits for the removal: no second wipe and no write while
    // the first operation is still deciding over the source.
    expect(clearStorageData).toHaveBeenCalledTimes(1)
    expect(profileSelection.selectProfile).not.toHaveBeenCalled()

    releaseWipe()
    await Promise.all([removing, selecting])

    // The selection read the source only after the removal committed it: it
    // planned the switch against "no source", never against the removed
    // profile.
    expect(selectionsSeen).toEqual(['known-profile-1234', null])
    expect(profileSelection.removeProfile).toHaveBeenCalledWith('known-profile-1234')
    expect(profileSelection.selectProfile).toHaveBeenCalledWith('other-profile-1234')
    expect(selected).toBe('other-profile-1234')
  })
})

describe('the Chrome profile rename', () => {
  beforeEach(() => {
    profileSelection.hasProfile.mockClear()
    profileSelection.selectProfile.mockClear()
    profileSelection.removeProfile.mockClear()
    profileSelection.renameProfile.mockClear()
    profileSelection.renameProfile.mockResolvedValue('ok')
  })

  it('renames a known profile without touching the selection or the sessions', async () => {
    const { service, clearStorageData } = makeService({ enabled: true })

    await expect(service.renameExtensionProfile('known-profile-1234', 'Kişisel')).resolves.toEqual({
      success: true
    })

    expect(profileSelection.renameProfile).toHaveBeenCalledWith('known-profile-1234', 'Kişisel')
    expect(profileSelection.selectProfile).not.toHaveBeenCalled()
    expect(profileSelection.removeProfile).not.toHaveBeenCalled()
    expect(clearStorageData).not.toHaveBeenCalled()
  })

  it('clears the custom name with an empty value', async () => {
    const { service } = makeService()

    await service.renameExtensionProfile('known-profile-1234', '')

    expect(profileSelection.renameProfile).toHaveBeenCalledWith('known-profile-1234', null)
  })

  it('refuses a profile the app has never heard from', async () => {
    const { service } = makeService()

    await expect(service.renameExtensionProfile('ghost-profile-1234', 'Ghost')).resolves.toEqual({
      success: false,
      error: 'unknown_profile'
    })
    expect(profileSelection.renameProfile).not.toHaveBeenCalled()
  })

  it('reports a rename that could not be written', async () => {
    profileSelection.renameProfile.mockResolvedValue('write_failed')
    const { service } = makeService()

    await expect(service.renameExtensionProfile('known-profile-1234', 'Yeni')).resolves.toEqual({
      success: false,
      error: 'write_failed'
    })
  })
})

describe('the extension version', () => {
  beforeEach(() => {
    extensionProtocolVersion.value = 4
  })

  it('accepts an extension that speaks the protocol of this build', () => {
    expect(isExtensionVersionOk()).toBe(true)
  })

  it('refuses an extension that is older than this build', () => {
    extensionProtocolVersion.value = 3
    expect(isExtensionVersionOk()).toBe(false)
  })

  it('refuses an extension that never named its version', () => {
    // An extension that reports no version is an extension the user has to
    // reload — it may be an old copy that predates the handshake.
    extensionProtocolVersion.value = null
    expect(isExtensionVersionOk()).toBe(false)
  })
})
