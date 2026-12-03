import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ dir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => state.dir }
}))

vi.mock('../../../core/logger', () => ({
  Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import { NativeMessagingProfileStore } from '../../../features/native-messaging/nativeMessagingProfiles.js'

const STATE = {
  version: 2 as const,
  selectedProfileId: 'profile-a-1234',
  selectionVersion: 4,
  nextProfileNumber: 3,
  autoSelectProfile: false,
  profiles: [
    { id: 'profile-a-1234', profileNumber: 1, customName: 'Ana Chrome' },
    { id: 'profile-b-1234', profileNumber: 2, customName: 'İş Chrome' }
  ],
  revokedProfiles: []
}

describe('the Chrome profile store', () => {
  let tempDir: string
  let filePath: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-profiles-'))
    state.dir = tempDir
    filePath = path.join(tempDir, 'bridge-profiles.json')
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('returns an empty state only when the file does not exist', async () => {
    const store = new NativeMessagingProfileStore(filePath)

    await expect(store.load()).resolves.toEqual({
      version: 2,
      selectedProfileId: null,
      selectionVersion: 0,
      nextProfileNumber: 1,
      autoSelectProfile: true,
      profiles: [],
      revokedProfiles: []
    })
  })

  it('reads the numbers, names, selection and tombstones back', async () => {
    const withRevoked = {
      ...STATE,
      revokedProfiles: [{ id: 'profile-c-1234', revokedAt: 1234 }]
    }
    await fs.writeFile(filePath, JSON.stringify(withRevoked), 'utf-8')
    const store = new NativeMessagingProfileStore(filePath)

    await expect(store.load()).resolves.toEqual(withRevoked)
  })

  it('migrates version 1 names into deterministic numbers', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        selectedProfileId: 'profile-b-1234',
        selectionVersion: 7,
        profiles: [
          { id: 'profile-a-1234', name: 'Chrome' },
          { id: 'profile-b-1234', name: 'İş Chrome' },
          { id: 'profile-c-1234', name: 'Chrome' }
        ]
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    const loaded = await store.load()

    expect(loaded.profiles).toEqual([
      // `Chrome` was the old default, so it becomes the automatic name. The
      // old file cannot tell it apart from a user who typed "Chrome"; the
      // migration uses one consistent policy and reports that ambiguity.
      { id: 'profile-a-1234', profileNumber: 1, customName: null },
      { id: 'profile-b-1234', profileNumber: 2, customName: 'İş Chrome' },
      { id: 'profile-c-1234', profileNumber: 3, customName: null }
    ])
    expect(loaded.selectedProfileId).toBe('profile-b-1234')
    expect(loaded.selectionVersion).toBe(7)
    expect(loaded.nextProfileNumber).toBe(4)
    // Version 1 could not tell a fresh install from a source the user cleared,
    // so an existing profile list does not regain the automatic pick.
    expect(loaded.autoSelectProfile).toBe(false)
  })

  it('keeps the selection revision of a fresh version 1 file', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        selectedProfileId: null,
        selectionVersion: 9,
        profiles: []
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    const loaded = await store.load()

    expect(loaded).toMatchObject({
      version: 2,
      selectedProfileId: null,
      selectionVersion: 9,
      nextProfileNumber: 1,
      autoSelectProfile: true,
      profiles: [],
      revokedProfiles: []
    })
  })

  it('writes the migrated version 2 file during the first read', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        selectedProfileId: 'profile-a-1234',
        selectionVersion: 4,
        profiles: [{ id: 'profile-a-1234', name: 'Chrome' }]
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    await store.load()

    const stored = JSON.parse(await fs.readFile(filePath, 'utf-8')) as {
      version: number
      nextProfileNumber: number
      profiles: Array<{ profileNumber: number }>
    }
    expect(stored.version).toBe(2)
    expect(stored.nextProfileNumber).toBe(2)
    expect(stored.profiles[0].profileNumber).toBe(1)
  })

  it('never renumbers the same migrated file twice', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        selectedProfileId: null,
        selectionVersion: 0,
        profiles: [
          { id: 'profile-a-1234', name: 'Chrome' },
          { id: 'profile-b-1234', name: 'Chrome' }
        ]
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    const first = await store.load()
    await store.save(first)
    const second = await store.load()

    expect(second).toEqual(first)
  })

  it('repairs duplicate and invalid numbers without reusing a retired one', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        selectedProfileId: null,
        selectionVersion: 0,
        nextProfileNumber: 2,
        autoSelectProfile: true,
        profiles: [
          { id: 'profile-a-1234', profileNumber: 2, customName: null },
          { id: 'profile-b-1234', profileNumber: 2, customName: null },
          { id: 'profile-c-1234', profileNumber: -4, customName: null }
        ],
        revokedProfiles: []
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    const loaded = await store.load()

    expect(loaded.profiles.map((profile) => profile.profileNumber)).toEqual([2, 3, 4])
    expect(loaded.nextProfileNumber).toBe(5)
  })

  it('keeps the counter past a retired number even when the stored counter is low', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        selectedProfileId: null,
        selectionVersion: 0,
        nextProfileNumber: 1,
        autoSelectProfile: false,
        profiles: [],
        revokedProfiles: [{ id: 'profile-a-1234', revokedAt: 9, profileNumber: 7 }]
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    const loaded = await store.load()

    expect(loaded.nextProfileNumber).toBe(8)
  })

  it('drops a profile that is also listed as revoked', async () => {
    await fs.writeFile(
      filePath,
      JSON.stringify({
        ...STATE,
        selectedProfileId: 'profile-a-1234',
        revokedProfiles: [{ id: 'profile-a-1234', revokedAt: 9 }]
      }),
      'utf-8'
    )
    const store = new NativeMessagingProfileStore(filePath)

    const loaded = await store.load()

    expect(loaded.profiles.map((profile) => profile.id)).toEqual(['profile-b-1234'])
    expect(loaded.selectedProfileId).toBeNull()
    expect(loaded.revokedProfiles).toHaveLength(1)
  })

  it('preserves a corrupt file instead of silently replacing it', async () => {
    await fs.writeFile(filePath, 'not json', 'utf-8')
    const store = new NativeMessagingProfileStore(filePath)

    await expect(store.load()).resolves.toEqual({
      version: 2,
      selectedProfileId: null,
      selectionVersion: 0,
      nextProfileNumber: 1,
      autoSelectProfile: true,
      profiles: [],
      revokedProfiles: []
    })

    const backups = (await fs.readdir(tempDir)).filter((name) =>
      name.startsWith('bridge-profiles.json.corrupt-')
    )
    expect(backups).toHaveLength(1)
    await expect(fs.readFile(path.join(tempDir, backups[0]), 'utf-8')).resolves.toBe('not json')
  })

  it('reports a read error instead of claiming the user has no profiles', async () => {
    // A directory at the path makes readFile fail with a non-ENOENT error.
    await fs.mkdir(filePath)
    const store = new NativeMessagingProfileStore(filePath)

    await expect(store.load()).rejects.toThrow(/could not be read/i)
  })

  it('saves concurrent snapshots through separate temporary files', async () => {
    const first = new NativeMessagingProfileStore(filePath)
    const second = new NativeMessagingProfileStore(filePath)

    await Promise.all([
      first.save(STATE),
      second.save({ ...STATE, selectionVersion: 5, selectedProfileId: 'profile-b-1234' })
    ])

    const stored = JSON.parse(await fs.readFile(filePath, 'utf-8')) as typeof STATE
    expect([4, 5]).toContain(stored.selectionVersion)
    expect(stored.profiles.map((profile) => profile.id).sort()).toEqual([
      'profile-a-1234',
      'profile-b-1234'
    ])
    expect((await fs.readdir(tempDir)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})
