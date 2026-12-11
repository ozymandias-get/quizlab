import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CHATGPT_TARGET as TARGET } from './siteSessionTestHelpers.js'

const DEEPSEEK_TARGET = {
  siteId: 'deepseek',
  hostname: 'chat.deepseek.com',
  origins: ['https://chat.deepseek.com'],
  partition: 'persist:ai_deepseek',
  cookieDomains: ['.deepseek.com'],
  labelKey: 'ws_target_deepseek',
  kind: 'builtin' as const,
  memberAppIds: ['deepseek']
}

const GOOGLE_TARGET = {
  siteId: 'google',
  hostname: 'gemini.google.com, aistudio.google.com',
  origins: ['https://gemini.google.com', 'https://aistudio.google.com'],
  partition: 'persist:gemini_web_profile',
  cookieDomains: ['.google.com', '.gemini.google.com', '.aistudio.google.com'],
  labelKey: 'ws_target_google',
  kind: 'google' as const,
  memberAppIds: ['gemini', 'aistudio', 'gdrive', 'notebooklm']
}

const activeTargets = vi.hoisted(() => ({ list: [] as unknown[] }))

const set = vi.fn().mockResolvedValue({})
const remove = vi.fn().mockResolvedValue({})
const get = vi.fn().mockResolvedValue([])
const clearStorageData = vi.fn().mockResolvedValue(undefined)
const send = vi.fn()

const fakeSession = {
  cookies: { get, set, remove, flushStore: vi.fn() },
  clearStorageData,
  flushStorageData: vi.fn()
}

const read = vi.fn()
const recordResult = vi.fn()
const quarantine = vi.fn().mockResolvedValue(undefined)
const setEnabled = vi.fn().mockResolvedValue(undefined)

const { partitionExistsOnDisk, readQuarantineMarker, writeQuarantineMarker } = vi.hoisted(() => ({
  partitionExistsOnDisk: vi.fn(async () => true),
  readQuarantineMarker: vi.fn(async (): Promise<'present' | 'absent' | 'unknown'> => 'absent'),
  writeQuarantineMarker: vi.fn(async () => true)
}))

const refreshSiteSessionViews = vi.fn((_partition: string) => 1)
const importSiteSessionStorage = vi.fn(
  async (
    _partition: string,
    _origin: string,
    entries: { key: string; value: string }[]
  ): Promise<{
    written: number
    failed: number
    rolledBack?: boolean
    rollbackFailed?: boolean
    uncertain?: boolean
    error?: string
  }> => ({
    written: entries.length,
    failed: 0
  })
)

vi.mock('../../../features/web-session/siteSessionStorage.js', () => ({
  importSiteSessionStorage: (
    partition: string,
    origin: string,
    entries: { key: string; value: string }[]
  ) => importSiteSessionStorage(partition, origin, entries)
}))

vi.mock('../../../features/web-session/siteSessionViews.js', () => ({
  setSiteSessionViewRefresher: vi.fn(),
  refreshSiteSessionViews: (partition: string) => refreshSiteSessionViews(partition)
}))

vi.mock('electron', () => ({
  session: {
    fromPartition: () => fakeSession
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: { isDestroyed: () => false, send }
      }
    ]
  }
}))

vi.mock('../../../features/web-session/siteSessionConfig.js', () => ({
  getSiteSessionConfig: () => ({
    read,
    recordResult,
    quarantine,
    setEnabled
  })
}))

vi.mock('../../../features/web-session/siteSessionTargets.js', () => ({
  buildSiteSessionTargets: async () => activeTargets.list,
  isPartitionShared: (
    partition: string,
    targets: { siteId: string; partition: string }[],
    id: string
  ) => targets.some((target) => target.siteId !== id && target.partition === partition),
  siteSessionTargetsFingerprint: (targets: { siteId: string; cookieDomains: string[] }[]) =>
    targets
      .map((target) => `${target.siteId}:${[...target.cookieDomains].sort().join(',')}`)
      .sort()
      .join('|')
}))

vi.mock('../../../features/web-session/siteSessionPartitions.js', () => ({
  partitionExistsOnDisk
}))

vi.mock('../../../features/web-session/siteSessionQuarantine.js', () => ({
  readQuarantineMarker,
  writeQuarantineMarker
}))

import { APP_CONFIG } from '../../../app/constants.js'
import { Logger } from '../../../core/logger.js'
import {
  SITE_SESSION_PROTOCOL_VERSION,
  acceptSiteSessionPacket,
  clearSiteSessionQuarantine,
  hasLocalCookieDataForTarget,
  listEnabledSiteSessionTargets,
  openSiteSessionRound,
  parseSiteSessionPacket,
  recordOversizedSiteSessionPacket
} from '../../../features/web-session/siteSessionBridge.js'
import { setSiteSessionListReader } from '../../../features/web-session/siteSessionBroadcast.js'
import { buildElectronCookiePayload } from '../../../features/web-session/siteSessionCookieIdentity.js'

function stateWith(enabled: boolean, targetId = 'chatgpt', configVersion = 3) {
  return {
    version: 1,
    configVersion,
    targets: {
      [targetId]: {
        enabled,
        importedAt: null,
        lastResult: null,
        lastError: null
      }
    }
  }
}

describe('site session packet parsing', () => {
  it('reads a well formed packet', () => {
    const packet = parseSiteSessionPacket(
      JSON.stringify({
        targetId: 'chatgpt',
        status: 'ok',
        cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com' }]
      })
    )
    expect(packet?.targetId).toBe('chatgpt')
    expect(packet?.status).toBe('ok')
    expect(packet?.cookies).toHaveLength(1)
  })

  it('refuses a body that is not json', () => {
    expect(parseSiteSessionPacket('not json')).toBeNull()
  })

  it('refuses a packet without a site', () => {
    expect(parseSiteSessionPacket(JSON.stringify({ status: 'ok', cookies: [] }))).toBeNull()
  })

  it('refuses a packet with an unknown status', () => {
    expect(
      parseSiteSessionPacket(JSON.stringify({ targetId: 'chatgpt', status: 'weird', cookies: [] }))
    ).toBeNull()
  })

  it('refuses a packet whose cookies are not cookies', () => {
    expect(
      parseSiteSessionPacket(
        JSON.stringify({ targetId: 'chatgpt', status: 'ok', cookies: [{ name: 'a' }] })
      )
    ).toBeNull()
  })

  it('refuses a packet whose cookie carries an unknown same site value', () => {
    expect(
      parseSiteSessionPacket(
        JSON.stringify({
          targetId: 'chatgpt',
          status: 'ok',
          cookies: [{ name: 'a', value: 'v', domain: '.chatgpt.com', sameSite: 'sometimes' }]
        })
      )
    ).toBeNull()
  })

  it('reads the allowlisted storage payload of a packet', () => {
    const packet = parseSiteSessionPacket(
      JSON.stringify({
        targetId: 'deepseek',
        status: 'ok',
        cookies: [],
        storage: { local: [{ key: 'userToken', value: 'token-value' }] }
      })
    )
    expect(packet?.storage?.local).toEqual([{ key: 'userToken', value: 'token-value' }])
  })

  it('refuses a malformed storage payload', () => {
    for (const storage of [
      { local: 'not-an-array' },
      { local: [{ key: '', value: 'v' }] },
      { local: [{ key: 'a'.repeat(129), value: 'v' }] },
      { local: [{ key: 'a', value: 'v'.repeat(32 * 1024 + 1) }] },
      { local: [{ key: 'a', value: '😀'.repeat(9000) }] },
      {
        local: [
          { key: 'a', value: 'v' },
          { key: 'a', value: 'w' }
        ]
      },
      { local: [{ key: '__proto__', value: 'v' }] },
      { local: Array.from({ length: 17 }, (_, index) => ({ key: `key-${index}`, value: 'v' })) }
    ]) {
      expect(
        parseSiteSessionPacket(
          JSON.stringify({ targetId: 'deepseek', status: 'ok', cookies: [], storage })
        )
      ).toBeNull()
    }
  })
})

describe('site session bridge', () => {
  beforeEach(() => {
    set.mockClear()
    remove.mockClear()
    get.mockReset()
    get.mockResolvedValue([])
    clearStorageData.mockClear()
    read.mockReset()
    recordResult.mockReset()
    quarantine.mockReset()
    quarantine.mockResolvedValue(undefined)
    setEnabled.mockReset()
    setEnabled.mockResolvedValue(undefined)
    readQuarantineMarker.mockReset()
    readQuarantineMarker.mockResolvedValue('absent')
    writeQuarantineMarker.mockReset()
    writeQuarantineMarker.mockResolvedValue(true)
    refreshSiteSessionViews.mockClear()
    importSiteSessionStorage.mockReset()
    importSiteSessionStorage.mockImplementation(async (_partition, _origin, entries) => ({
      written: entries.length,
      failed: 0
    }))
    activeTargets.list = [TARGET]
    clearSiteSessionQuarantine('chatgpt')
    clearSiteSessionQuarantine('google')
    read.mockResolvedValue(stateWith(false))
  })

  it('lists only the sites whose switch is on', async () => {
    read.mockResolvedValue(stateWith(true))
    const list = await listEnabledSiteSessionTargets()
    expect(list.protocolVersion).toBe(SITE_SESSION_PROTOCOL_VERSION)
    expect(list.configVersion).toBe(3)
    expect(list.targets).toEqual([
      {
        siteId: 'chatgpt',
        label: 'ChatGPT',
        cookieDomains: ['.chatgpt.com', '.openai.com'],
        origins: ['https://chatgpt.com'],
        storageKeys: []
      }
    ])
  })

  it('lists no site while every switch is off', async () => {
    const list = await listEnabledSiteSessionTargets()
    expect(list.targets).toEqual([])
  })

  it('refuses a packet for a site whose switch is off', async () => {
    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com' }]
    })
    expect(outcome.accepted).toBe(false)
    expect(outcome.reason).toBe('target_disabled')
    expect(set).not.toHaveBeenCalled()
  })

  it('refuses a packet that carries another site domain', async () => {
    read.mockResolvedValue(stateWith(true))
    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.claude.ai' }]
    })
    expect(outcome.accepted).toBe(false)
    expect(outcome.reason).toBe('domain_mismatch')
    expect(set).not.toHaveBeenCalled()
  })

  it('refuses a packet whose switch was turned off while it was on its way', async () => {
    // The routing reads the switch first, the import reads it once more: the
    // second read is what catches a packet that the user outran.
    read.mockResolvedValueOnce(stateWith(true)).mockResolvedValueOnce(stateWith(false))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(outcome.accepted).toBe(false)
    expect(outcome.reason).toBe('target_disabled')
    expect(set).not.toHaveBeenCalled()
    expect(recordResult).not.toHaveBeenCalled()
  })

  it('refuses a packet whose source profile changed before the locked import', async () => {
    read.mockResolvedValue(stateWith(true))
    const isSourceStillAuthorized = vi.fn(() => false)
    const outcome = await acceptSiteSessionPacket(
      {
        targetId: 'chatgpt',
        status: 'ok',
        cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
      },
      {
        config: { read, recordResult } as never,
        loadTargets: async () => [TARGET],
        resolveSession: () => fakeSession as never,
        isSourceStillAuthorized
      }
    )

    // The removal commits while the packet was in flight; writing now would
    // recreate the session its wipe just cleared.
    expect(outcome.accepted).toBe(false)
    expect(outcome.reason).toBe('source_changed')
    expect(isSourceStillAuthorized).toHaveBeenCalledTimes(1)
    expect(set).not.toHaveBeenCalled()
  })

  it('writes the cookies of an enabled site into its own session', async () => {
    read.mockResolvedValue(stateWith(true))
    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    expect(outcome.accepted).toBe(true)
    expect(outcome.imported).toBe(1)
    expect(set).toHaveBeenCalledTimes(1)
    expect(set.mock.calls[0][0]).toMatchObject({
      name: 'session',
      url: 'https://chatgpt.com/'
    })
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'imported', undefined)
  })

  it('reloads the open views of the Google group when the import adds a cookie identity', async () => {
    // An empty partition has no session to compare with: every imported
    // identity is new, so a Google view that rendered the signed-out page has
    // to be reloaded once to pick up the imported session.
    activeTargets.list = [GOOGLE_TARGET]
    read.mockResolvedValue(stateWith(true, 'google'))
    await acceptSiteSessionPacket({
      targetId: 'google',
      status: 'ok',
      cookies: [{ name: 'SID', value: 'v', domain: '.google.com', secure: false }]
    })
    expect(refreshSiteSessionViews).toHaveBeenCalledWith('persist:gemini_web_profile')
  })

  it('does not reload a Google view for a rotated value of the same cookie', async () => {
    // Google rotates __Secure-1PSIDTS and the *CC tokens during a session. A
    // reload per rotation would throw the page away while the user is in it.
    activeTargets.list = [GOOGLE_TARGET]
    read.mockResolvedValue(stateWith(true, 'google'))
    get.mockResolvedValue([
      {
        name: 'SID',
        value: 'old',
        domain: '.google.com',
        path: '/',
        secure: false,
        hostOnly: false
      }
    ])
    await acceptSiteSessionPacket({
      targetId: 'google',
      status: 'ok',
      cookies: [{ name: 'SID', value: 'new', domain: '.google.com', secure: false }]
    })
    expect(refreshSiteSessionViews).not.toHaveBeenCalled()
  })

  it('does not reload the views of a site that is not the shared Google group', async () => {
    // ChatGPT creates a per-conversation cookie for every chat. Reloading its
    // view whenever the donor adds one would throw the user out of a chat.
    read.mockResolvedValue(stateWith(true))
    await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'conv_key_123', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    expect(refreshSiteSessionViews).not.toHaveBeenCalled()
  })

  it('translates the same site attribute of the extension into the importer spelling', async () => {
    read.mockResolvedValue(stateWith(true))
    await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [
        {
          name: 'session',
          value: 'v',
          domain: '.chatgpt.com',
          secure: true,
          sameSite: 'no_restriction'
        }
      ]
    })
    expect(set.mock.calls[0][0]).toMatchObject({ sameSite: 'no_restriction' })
  })

  it('keeps the app-owned ChatGPT layout state out of the import', async () => {
    // The sidebar preference is created inside the app. Mirroring the browser's
    // copy would re-open the panel on every sync.
    read.mockResolvedValue(stateWith(true))
    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [
        { name: 'session', value: 'v', domain: '.chatgpt.com', secure: true },
        { name: 'codex_sidebar_state', value: 'expanded', domain: '.chatgpt.com', secure: true },
        { name: 'codex_sidebar_width', value: '340', domain: '.chatgpt.com', secure: true }
      ]
    })

    expect(outcome.accepted).toBe(true)
    expect(outcome.imported).toBe(1)
    expect(set).toHaveBeenCalledTimes(1)
    expect(set.mock.calls[0][0]).toMatchObject({ name: 'session' })
  })

  it('records a reason code when the import writes nothing', async () => {
    // The row renders `lastError` through the `ws_error_*` keys. Without a
    // reason code the outcome would be shown without saying what went wrong.
    read.mockResolvedValue(stateWith(true))
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {})
    set.mockRejectedValueOnce(new Error('cookie rejected'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    warn.mockRestore()

    expect(outcome.accepted).toBe(true)
    expect(outcome.imported).toBe(0)
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'failed', 'import_failed')
  })

  it('records no reason code when the import wrote a cookie', async () => {
    read.mockResolvedValue(stateWith(true))
    await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'imported', undefined)
  })

  it('writes the allowlisted storage after the cookies of the site', async () => {
    activeTargets.list = [DEEPSEEK_TARGET]
    read.mockResolvedValue(stateWith(true, 'deepseek'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'deepseek',
      status: 'ok',
      cookies: [{ name: 'waf', value: 'v', domain: '.deepseek.com', secure: true }],
      storage: {
        local: [
          { key: 'userToken', value: 'token-value' },
          { key: 'not-allowlisted', value: 'ignored' }
        ]
      }
    })

    expect(outcome.accepted).toBe(true)
    expect(outcome.importSucceeded).toBe(true)
    expect(outcome).toMatchObject({
      storageWritten: 1,
      storageFailed: false,
      storageUncertain: false,
      storageRollbackFailed: false
    })
    expect(importSiteSessionStorage).toHaveBeenCalledWith(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'token-value' }]
    )
    expect(recordResult).toHaveBeenCalledWith('deepseek', 'imported', undefined)
    expect(refreshSiteSessionViews).toHaveBeenCalledWith('persist:ai_deepseek')
  })

  it('imports storage even when the browser holds no cookies', async () => {
    activeTargets.list = [DEEPSEEK_TARGET]
    read.mockResolvedValue(stateWith(true, 'deepseek'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'deepseek',
      status: 'ok',
      cookies: [],
      storage: { local: [{ key: 'userToken', value: 'token-value' }] }
    })

    expect(outcome.accepted).toBe(true)
    expect(outcome.importSucceeded).toBe(true)
    expect(outcome).toMatchObject({ storageWritten: 1, storageFailed: false })
    expect(importSiteSessionStorage).toHaveBeenCalledWith(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'token-value' }]
    )
    expect(recordResult).toHaveBeenCalledWith('deepseek', 'imported', undefined)
  })

  it('reports an uncertain storage outcome distinctly', async () => {
    activeTargets.list = [DEEPSEEK_TARGET]
    read.mockResolvedValue(stateWith(true, 'deepseek'))
    importSiteSessionStorage.mockResolvedValueOnce({
      written: 0,
      failed: 1,
      uncertain: true,
      error: 'write_timeout'
    })

    const outcome = await acceptSiteSessionPacket({
      targetId: 'deepseek',
      status: 'ok',
      cookies: [{ name: 'waf', value: 'v', domain: '.deepseek.com', secure: true }],
      storage: { local: [{ key: 'userToken', value: 'token-value' }] }
    })

    expect(outcome.accepted).toBe(true)
    expect(outcome.importSucceeded).toBe(true)
    expect(outcome).toMatchObject({
      storageWritten: 0,
      storageFailed: true,
      storageUncertain: true
    })
    expect(recordResult).toHaveBeenCalledWith('deepseek', 'imported', 'storage_result_unknown')
  })

  it('reports a failed storage rollback with its own reason code', async () => {
    activeTargets.list = [DEEPSEEK_TARGET]
    read.mockResolvedValue(stateWith(true, 'deepseek'))
    importSiteSessionStorage.mockResolvedValueOnce({
      written: 0,
      failed: 1,
      rollbackFailed: true,
      error: 'write_failed'
    })

    const outcome = await acceptSiteSessionPacket({
      targetId: 'deepseek',
      status: 'ok',
      cookies: [{ name: 'waf', value: 'v', domain: '.deepseek.com', secure: true }],
      storage: { local: [{ key: 'userToken', value: 'token-value' }] }
    })

    expect(outcome.accepted).toBe(true)
    expect(outcome.importSucceeded).toBe(true)
    expect(outcome).toMatchObject({
      storageWritten: 0,
      storageFailed: true,
      storageRollbackFailed: true
    })
    expect(recordResult).toHaveBeenCalledWith('deepseek', 'imported', 'storage_restore_failed')
  })

  it('reports a storage write failure without hiding the cookie import', async () => {
    activeTargets.list = [DEEPSEEK_TARGET]
    read.mockResolvedValue(stateWith(true, 'deepseek'))
    importSiteSessionStorage.mockResolvedValueOnce({
      written: 0,
      failed: 1,
      error: 'load_timeout'
    })

    const outcome = await acceptSiteSessionPacket({
      targetId: 'deepseek',
      status: 'ok',
      cookies: [{ name: 'waf', value: 'v', domain: '.deepseek.com', secure: true }],
      storage: { local: [{ key: 'userToken', value: 'token-value' }] }
    })

    expect(outcome.accepted).toBe(true)
    expect(outcome.importSucceeded).toBe(true)
    expect(outcome).toMatchObject({
      storageWritten: 0,
      storageFailed: true,
      storageUncertain: false
    })
    expect(recordResult).toHaveBeenCalledWith('deepseek', 'imported', 'storage_import_failed')
  })

  it('records an empty browser session without touching the session', async () => {
    read.mockResolvedValue(stateWith(true))
    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'no_cookies',
      cookies: []
    })
    expect(outcome.accepted).toBe(true)
    expect(set).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'no_cookies', undefined)
  })

  it('records a missing permission without touching the session', async () => {
    read.mockResolvedValue(stateWith(true))
    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'permission_missing',
      cookies: []
    })
    expect(outcome.accepted).toBe(true)
    expect(set).not.toHaveBeenCalled()
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'permission_missing', undefined)
  })

  it('does not quarantine a site whose rollback snapshot could not be read', async () => {
    read.mockResolvedValue(stateWith(true))
    // Nothing is written before the snapshot exists, so the session is still
    // the one the user left: a quarantine would lock the site out for a
    // temporary read failure, and the retry is safe because there is nothing
    // to undo.
    get.mockRejectedValueOnce(new Error('unavailable'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(outcome).toMatchObject({
      accepted: true,
      importSucceeded: false,
      rollbackFailed: false,
      retryable: true
    })
    expect(set).not.toHaveBeenCalled()
    expect(quarantine).not.toHaveBeenCalled()
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'failed', 'import_failed')

    // The next packet is still accepted: the site is not quarantined.
    const next = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    expect(next).toMatchObject({ accepted: true })
  })

  it('quarantines a site whose rollback fails and refuses the next packet', async () => {
    read.mockResolvedValue(stateWith(true))
    // The session held one cookie, the import write is refused, and the restore
    // cannot put that cookie back — the state a quarantine exists for.
    const previous = {
      name: 'old-session',
      value: 'old',
      domain: '.chatgpt.com',
      path: '/',
      secure: true,
      hostOnly: false
    }
    get.mockResolvedValueOnce([previous])
    get.mockResolvedValue([])
    set.mockRejectedValueOnce(new Error('rejected'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(outcome).toMatchObject({
      accepted: true,
      importSucceeded: false,
      rollbackFailed: true,
      retryable: false
    })
    expect(quarantine).toHaveBeenCalledWith('chatgpt', 'session_restore_failed')

    const quarantined = stateWith(true) as ReturnType<typeof stateWith> & {
      targets: { chatgpt: { quarantined: boolean } }
    }
    quarantined.targets.chatgpt.quarantined = true
    read.mockResolvedValue(quarantined)
    // The writes above belong to the refused packet; the next one must not
    // touch the session at all.
    set.mockClear()

    const next = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(next).toMatchObject({ accepted: false, reason: 'session_unverified' })
    expect(set).not.toHaveBeenCalled()
  })

  // The marker file is what a restarted process reads before it accepts the
  // first packet: a surviving marker refuses, and an unreadable one fails
  // closed — either way the packet is not accepted.
  it.each([
    ['present', 'survived a restart'],
    ['unknown', 'cannot be read']
  ] as const)(
    'fails closed when the durable marker %s (%s)',
    async (marker: 'present' | 'unknown', _when: string) => {
      read.mockResolvedValue(stateWith(true))
      readQuarantineMarker.mockResolvedValue(marker)

      const outcome = await acceptSiteSessionPacket({
        targetId: 'chatgpt',
        status: 'ok',
        cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
      })

      expect(outcome).toMatchObject({ accepted: false, reason: 'session_unverified' })
      expect(set).not.toHaveBeenCalled()
    }
  )

  it('blocks a site for the rest of the run when the quarantine cannot be persisted', async () => {
    read.mockResolvedValue(stateWith(true))
    const previous = {
      name: 'old-session',
      value: 'old',
      domain: '.chatgpt.com',
      path: '/',
      secure: true,
      hostOnly: false
    }
    get.mockResolvedValueOnce([previous])
    get.mockResolvedValue([])
    set.mockRejectedValueOnce(new Error('rejected'))
    quarantine.mockRejectedValue(new Error('disk full'))
    writeQuarantineMarker.mockResolvedValueOnce(false)
    setEnabled.mockRejectedValue(new Error('disk full'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(outcome).toMatchObject({ accepted: true, rollbackFailed: true })
    expect(quarantine).toHaveBeenCalledWith('chatgpt', 'session_restore_failed')
    // Both durable fallbacks were attempted as well.
    expect(writeQuarantineMarker).toHaveBeenCalledWith('chatgpt', 'session_restore_failed')
    expect(setEnabled).toHaveBeenCalledWith('chatgpt', false)
    // Nothing could be recorded, so the unverified session itself is removed.
    expect(clearStorageData).toHaveBeenCalled()

    // The config still says "not quarantined" because both writes failed, but
    // the current process must not accept another packet for the site.
    set.mockClear()
    const next = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v2', domain: '.chatgpt.com', secure: true }]
    })

    expect(next).toMatchObject({ accepted: false, reason: 'session_unverified' })
    expect(set).not.toHaveBeenCalled()
  })

  it('records a packet that did not fit into the bridge as a failed import', async () => {
    // The packet was too large to be read, so nothing was imported: the row of
    // the site has to say so instead of showing the outcome of an earlier one.
    read.mockResolvedValue(stateWith(true))
    await recordOversizedSiteSessionPacket('chatgpt')

    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'failed', 'packet_too_large')
    expect(set).not.toHaveBeenCalled()
  })

  it('records an import that could not be flushed as failed and retryable', async () => {
    // The rollback put the previous session back, so the retry is safe — but
    // the user was not given a session, and the row must not say otherwise.
    read.mockResolvedValue(stateWith(true))
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {})
    clearStorageData.mockClear()
    fakeSession.cookies.flushStore.mockRejectedValueOnce(new Error('disk full'))

    const outcome = await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    warn.mockRestore()

    expect(outcome).toMatchObject({
      accepted: true,
      importSucceeded: false,
      rolledBack: true,
      rollbackFailed: false,
      retryable: true
    })
    expect(recordResult).toHaveBeenCalledWith('chatgpt', 'failed', 'flush_failed')
  })
})

describe('the renderer', () => {
  beforeEach(() => {
    send.mockClear()
    setSiteSessionListReader(async () => ({
      views: [],
      extensionConnected: true,
      extensionVersionOk: true
    }))
  })

  it('tells the renderer that an import happened', async () => {
    // Without the event the row keeps the state it had, and the feature looks
    // like it did nothing.
    read.mockResolvedValue(stateWith(true))

    await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(send).toHaveBeenCalledWith(
      APP_CONFIG.IPC_CHANNELS.SITE_SESSION_CHANGED,
      expect.objectContaining({ extensionConnected: true })
    )
  })

  it('does not tell the renderer about a refused packet', async () => {
    read.mockResolvedValue(stateWith(false))

    await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(send).not.toHaveBeenCalled()
  })

  it('tells the renderer about a browser that holds no session', async () => {
    // The row changed from "imported" to "no session in the browser", so the
    // renderer has to hear about the status packet just like an import.
    read.mockResolvedValue(stateWith(true))

    await acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'no_cookies',
      cookies: []
    })

    expect(send).toHaveBeenCalledWith(
      APP_CONFIG.IPC_CHANNELS.SITE_SESSION_CHANGED,
      expect.objectContaining({ extensionConnected: true })
    )
  })

  it('tells the renderer about a packet that did not fit into the bridge', async () => {
    // The row of the site changed, so the renderer has to hear about it.
    await recordOversizedSiteSessionPacket('chatgpt')

    expect(send).toHaveBeenCalledWith(
      APP_CONFIG.IPC_CHANNELS.SITE_SESSION_CHANGED,
      expect.objectContaining({ extensionConnected: true })
    )
  })
})

describe('local cookie data detection', () => {
  beforeEach(() => {
    get.mockReset()
    partitionExistsOnDisk.mockResolvedValue(true)
  })

  it('finds local cookie data the app already holds for the site', async () => {
    get.mockResolvedValue([{ name: 'session', domain: '.chatgpt.com' }])
    await expect(hasLocalCookieDataForTarget(TARGET)).resolves.toBe(true)
  })

  it('does not mistake another site cookie for a session', async () => {
    get.mockResolvedValue([{ name: 'session', domain: '.claude.ai' }])
    await expect(hasLocalCookieDataForTarget(TARGET)).resolves.toBe(false)
  })

  it('does not mistake a lookalike domain for a session', async () => {
    get.mockResolvedValue([{ name: 'session', domain: '.notchatgpt.com' }])
    await expect(hasLocalCookieDataForTarget(TARGET)).resolves.toBe(false)
  })

  it('does not read the session of a site whose partition was never used', async () => {
    // Asking Electron for the session of a partition that is not there
    // creates it: a user who never opened a platform would get an empty
    // folder for it.
    partitionExistsOnDisk.mockResolvedValue(false)
    const resolveSession = vi.fn(() => fakeSession as never)

    await expect(hasLocalCookieDataForTarget(TARGET, resolveSession)).resolves.toBe(false)
    expect(resolveSession).not.toHaveBeenCalled()
  })
})

describe('a round of packets', () => {
  beforeEach(() => {
    read.mockReset()
    recordResult.mockReset()
    get.mockReset()
    set.mockClear()
    remove.mockClear()
    get.mockResolvedValue([])
    read.mockResolvedValue(stateWith(true))
  })

  it('revalidates the target catalogue for a burst of packets from one round', async () => {
    // The round keeps one catalogue for its routing decisions, but the
    // catalogue can change at runtime (a custom site is added or removed)
    // without advancing the config version. The burst is compared against a
    // fresh build once per short window rather than once per packet.
    const loadTargets = vi.fn(async () => [TARGET])
    const round = await openSiteSessionRound({
      config: { read, recordResult } as never,
      loadTargets,
      resolveSession: () => fakeSession as never
    })

    await round.accept({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    await round.accept({
      targetId: 'chatgpt',
      status: 'no_cookies',
      cookies: []
    })

    // Once for the round plus once for the first packet of the burst.
    expect(loadTargets).toHaveBeenCalledTimes(2)
  })

  it('refuses an old round when the catalogue changes without a version bump', async () => {
    let targets = [TARGET]
    read.mockResolvedValue(stateWith(true, 'chatgpt', 3))
    const round = await openSiteSessionRound({
      config: { read, recordResult } as never,
      loadTargets: async () => targets,
      resolveSession: () => fakeSession as never
    })

    // A custom site was edited: its cookie domains changed, but the config
    // version stayed the same. The round must not route against the old list.
    targets = [{ ...TARGET, cookieDomains: ['.chatgpt.com', '.openai.com', '.example.com'] }]

    const outcome = await round.accept({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(outcome).toMatchObject({ accepted: false, reason: 'stale_round' })
    expect(set).not.toHaveBeenCalled()
  })

  it('keeps refusing packets from a round the catalogue already invalidated', async () => {
    // The comparison is cached for a burst. A negative answer must not be
    // cached: the next packet inside the window used to skip the check and
    // import against the obsolete list.
    let targets = [TARGET]
    const round = await openSiteSessionRound({
      config: { read, recordResult } as never,
      loadTargets: async () => targets,
      resolveSession: () => fakeSession as never
    })

    targets = [{ ...TARGET, cookieDomains: ['.chatgpt.com', '.openai.com', '.example.com'] }]

    const first = await round.accept({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })
    const second = await round.accept({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v2', domain: '.chatgpt.com', secure: true }]
    })

    expect(first).toMatchObject({ accepted: false, reason: 'stale_round' })
    expect(second).toMatchObject({ accepted: false, reason: 'stale_round' })
    expect(set).not.toHaveBeenCalled()
  })

  it('refuses a packet from a round opened before the configuration changed', async () => {
    read.mockResolvedValue(stateWith(true, 'chatgpt', 3))
    const round = await openSiteSessionRound({
      config: { read, recordResult } as never,
      loadTargets: async () => [TARGET],
      resolveSession: () => fakeSession as never
    })

    // The user changed a switch while the round was in flight.
    read.mockResolvedValue(stateWith(true, 'chatgpt', 4))

    const outcome = await round.accept({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
    })

    expect(outcome).toMatchObject({ accepted: false, reason: 'stale_round' })
    expect(set).not.toHaveBeenCalled()
  })

  it('reads the target list again for every packet when there is no round', async () => {
    // The stdio path handles one packet at a time: there is nothing to share
    // between them.
    const loadTargets = vi.fn(async () => [TARGET])
    const environment = {
      config: { read, recordResult } as never,
      loadTargets,
      resolveSession: () => fakeSession as never
    }

    await acceptSiteSessionPacket(
      {
        targetId: 'chatgpt',
        status: 'ok',
        cookies: [{ name: 'session', value: 'v', domain: '.chatgpt.com', secure: true }]
      },
      environment
    )
    await acceptSiteSessionPacket(
      { targetId: 'chatgpt', status: 'no_cookies', cookies: [] },
      environment
    )

    expect(loadTargets).toHaveBeenCalledTimes(2)
  })

  it('serializes two imports of the same site', async () => {
    // Two packets can arrive together, for example a manual transfer while a
    // cookie change is being pushed. The second one must not write its own
    // snapshot over the first one, so the site's lock runs them in order.
    read.mockResolvedValue(stateWith(true))
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let firstWrite = true
    set.mockImplementation(async () => {
      if (firstWrite) {
        firstWrite = false
        await gate
      }
      return {}
    })

    const first = acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'first', domain: '.chatgpt.com', secure: true }]
    })
    const second = acceptSiteSessionPacket({
      targetId: 'chatgpt',
      status: 'ok',
      cookies: [{ name: 'session', value: 'second', domain: '.chatgpt.com', secure: true }]
    })

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(set).toHaveBeenCalledTimes(1)

    release()
    await Promise.all([first, second])

    expect(set.mock.calls.map((call) => (call[0] as { value: string }).value)).toEqual([
      'first',
      'second'
    ])
  })

  it('rejects cookies with URL-authority injection in domain or path', () => {
    expect(
      parseSiteSessionPacket(
        JSON.stringify({
          targetId: 'chatgpt',
          status: 'ok',
          cookies: [{ name: 'a', value: 'v', domain: 'chatgpt.com', path: '@evil.com/' }]
        })
      )
    ).toBeNull()

    expect(
      buildElectronCookiePayload(
        { name: 'a', value: 'v', domain: 'chatgpt.com@evil.com', path: '/' },
        ['.chatgpt.com']
      )
    ).toBeNull()

    expect(
      buildElectronCookiePayload(
        { name: 'a', value: 'v', domain: 'chatgpt.com', path: '@evil.com/' },
        ['.chatgpt.com']
      )
    ).toBeNull()
  })

  it('ignores oversized packet recording for unknown or disabled sites', async () => {
    read.mockResolvedValue(stateWith(false))
    await recordOversizedSiteSessionPacket('chatgpt')
    await recordOversizedSiteSessionPacket('unknown-site')

    expect(recordResult).not.toHaveBeenCalled()
  })
})
