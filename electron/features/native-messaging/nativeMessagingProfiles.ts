import { app } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'

import { Logger } from '../../core/logger.js'

/**
 * The Chrome profiles the app has seen.
 *
 * Chrome gives every profile its own extension storage, so a second profile is
 * a second, independent extension instance. The app remembers the number and
 * the optional custom name of those instances, which one was selected as the
 * cookie source and which ids the user removed, so the settings page can keep
 * showing them across app restarts.
 *
 * The file only holds display data, the selection and the revocation list. The
 * pairing secret is in `bridge-secret.json` and is never written here.
 */
export interface PersistedExtensionProfile {
  id: string
  /** The permanent number the app assigned when it first saw this profile. */
  profileNumber: number
  /** A name the user typed; null means the auto-numbered default name. */
  customName: string | null
}

/** A profile the user removed; its id may never register itself again. */
export interface PersistedRevokedProfile {
  id: string
  revokedAt: number
  /** The retired number, kept only to keep the counter moving forward. */
  profileNumber?: number
}

export interface PersistedExtensionProfiles {
  version: 2
  selectedProfileId: string | null
  /**
   * Advances whenever the selected profile changes.
   *
   * The extension compares it with the last value it saw, so a profile that
   * misses the transition (for example A -> B -> A between two polls) still
   * knows that its imported cookies may belong to another profile.
   */
  selectionVersion: number
  /**
   * The number the next newly registered profile gets.
   *
   * It only moves forward: a removed profile's number is retired and is never
   * handed to another profile, even when the profile list becomes empty.
   */
  nextProfileNumber: number
  /**
   * Whether the first paired profile may still become the source by itself.
   *
   * This is true only for a fresh install. Selecting a profile, or removing the
   * selected one, turns it off so a later pairing cannot silently move the
   * cookie source after the user cleared it.
   */
  autoSelectProfile: boolean
  profiles: PersistedExtensionProfile[]
  /** Removed profiles whose ids the bridge must keep refusing. */
  revokedProfiles: PersistedRevokedProfile[]
}

const FILE_NAME = 'bridge-profiles.json'
const PROFILE_ID_RE = /^[A-Za-z0-9_-]{8,80}$/
/** The old fixed name that meant "the user did not name this profile". */
const DEFAULT_LEGACY_NAME = 'Chrome'

/** Whether a value can be a profile id the extension generated. */
export function isProfileId(value: unknown): value is string {
  return typeof value === 'string' && PROFILE_ID_RE.test(value.trim())
}

/** A name the user typed in the popup, cut to something a card can show. */
export function normalizeProfileName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().replaceAll(/\s+/g, ' ').slice(0, 60)
}

/**
 * Whether a persisted value is a usable profile number.
 *
 * The number is display data with one hard rule: it must be a positive integer
 * that the app can keep stable. Anything else is repaired on read.
 */
function isProfileNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/** The default state of a file that does not exist yet. */
function emptyState(): PersistedExtensionProfiles {
  return {
    version: 2,
    selectedProfileId: null,
    selectionVersion: 0,
    nextProfileNumber: 1,
    autoSelectProfile: true,
    profiles: [],
    revokedProfiles: []
  }
}

/**
 * Reads the custom name out of a stored profile.
 *
 * Version 1 stored only a display name. Its `Chrome` value was the default the
 * popup wrote when the user never named the profile, so it becomes an automatic
 * number. The old format cannot tell that apart from a user who really wanted
 * the name "Chrome"; the migration deliberately treats it as the default.
 */
function readCustomName(profile: Record<string, unknown>, version: number): string | null {
  const raw = version >= 2 ? profile.customName : profile.name
  const name = normalizeProfileName(raw)
  if (!name) return null
  if (version < 2 && name === DEFAULT_LEGACY_NAME) return null
  return name
}

/**
 * Reads a file that may have been edited by hand or written by an older app.
 *
 * Duplicate ids collapse into one entry, missing or duplicate numbers are
 * repaired deterministically in file order, and the counter is pushed past the
 * highest number in the file. A broken file therefore cannot make two profiles
 * share one number or make a future profile reuse a removed one.
 */
function normalizePersistedProfiles(raw: unknown): PersistedExtensionProfiles {
  if (typeof raw !== 'object' || raw === null) return emptyState()
  const source = raw as Record<string, unknown>
  const version = source.version === 2 ? 2 : 1

  const candidates: Array<{ id: string; customName: string | null; number: number | null }> = []
  const seen = new Set<string>()
  if (Array.isArray(source.profiles)) {
    for (const entry of source.profiles) {
      if (typeof entry !== 'object' || entry === null) continue
      const profile = entry as Record<string, unknown>
      if (!isProfileId(profile.id)) continue
      const id = profile.id.trim()
      if (seen.has(id)) continue
      seen.add(id)
      candidates.push({
        id,
        customName: readCustomName(profile, version),
        number: isProfileNumber(profile.profileNumber) ? profile.profileNumber : null
      })
    }
  }

  const revokedProfiles: PersistedRevokedProfile[] = []
  const revokedIds = new Set<string>()
  if (version >= 2 && Array.isArray(source.revokedProfiles)) {
    for (const entry of source.revokedProfiles) {
      if (typeof entry !== 'object' || entry === null) continue
      const revoked = entry as Record<string, unknown>
      if (!isProfileId(revoked.id)) continue
      const id = revoked.id.trim()
      if (revokedIds.has(id)) continue
      revokedIds.add(id)
      revokedProfiles.push({
        id,
        revokedAt:
          typeof revoked.revokedAt === 'number' && Number.isFinite(revoked.revokedAt)
            ? Math.max(0, Math.floor(revoked.revokedAt))
            : 0,
        ...(isProfileNumber(revoked.profileNumber) ? { profileNumber: revoked.profileNumber } : {})
      })
    }
  }

  // An id cannot be both active and revoked. The revocation is the durable
  // user decision, so it wins and the stale active entry is dropped.
  const activeCandidates = candidates.filter((profile) => !revokedIds.has(profile.id))

  // Keep the numbers that are valid and unique; repair the rest in file order.
  const used = new Set<number>()
  for (const candidate of activeCandidates) {
    if (candidate.number === null || used.has(candidate.number)) {
      candidate.number = null
      continue
    }
    used.add(candidate.number)
  }
  let nextNumber = Math.max(0, ...used) + 1
  for (const candidate of activeCandidates) {
    if (candidate.number !== null) continue
    candidate.number = nextNumber
    used.add(nextNumber)
    nextNumber += 1
  }

  // A tombstone remembers the number it retired. Even a hand-edited file that
  // lost `nextProfileNumber` therefore cannot hand that number to a new
  // profile.
  const retiredNumbers = revokedProfiles
    .map((profile) => profile.profileNumber)
    .filter((value): value is number => isProfileNumber(value))

  const profiles: PersistedExtensionProfile[] = activeCandidates.map((candidate) => ({
    id: candidate.id,
    profileNumber: candidate.number as number,
    customName: candidate.customName
  }))

  const storedNextNumber = isProfileNumber(source.nextProfileNumber) ? source.nextProfileNumber : 1
  const counter = Math.max(
    storedNextNumber,
    nextNumber,
    ...retiredNumbers.map((value) => value + 1)
  )

  const selectedProfileId = isProfileId(source.selectedProfileId)
    ? source.selectedProfileId.trim()
    : null
  const selectionVersion =
    typeof source.selectionVersion === 'number' && Number.isFinite(source.selectionVersion)
      ? Math.max(0, Math.floor(source.selectionVersion))
      : 0

  return {
    version: 2,
    selectedProfileId: profiles.some((profile) => profile.id === selectedProfileId)
      ? selectedProfileId
      : null,
    selectionVersion,
    nextProfileNumber: counter,
    autoSelectProfile:
      version < 2
        ? // Version 1 could not tell a fresh install from a user-cleared source.
          // Only a file without profiles is unmistakably fresh; anything else
          // must not pick a source on its own after the upgrade.
          profiles.length === 0
        : source.autoSelectProfile !== false,
    profiles,
    revokedProfiles
  }
}

/** The file the profile names and the selection live in. */
function getNativeMessagingProfilesPath(): string {
  return path.join(app.getPath('userData'), FILE_NAME)
}

export class NativeMessagingProfileStore {
  private readonly configuredPath: string | null

  constructor(filePath?: string) {
    this.configuredPath = filePath ?? null
  }

  private get filePath(): string {
    return this.configuredPath ?? getNativeMessagingProfilesPath()
  }

  /**
   * Reads the profile list.
   *
   * A missing file is a fresh install and returns an empty state. A file that
   * exists but cannot be read is an I/O problem: it throws instead of
   * pretending the user has no profiles, so the manager can refuse to
   * overwrite the healthy file with an empty snapshot. Corrupt JSON is
   * different: the bytes cannot be used, so they are moved aside to a backup
   * path before an empty state is returned.
   */
  async load(): Promise<PersistedExtensionProfiles> {
    let raw: string
    try {
      raw = await fs.readFile(this.filePath, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
      throw new Error(`The Chrome profile file at ${this.filePath} could not be read.`, {
        cause: error
      })
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      await this.preserveCorruptFile(error)
      return emptyState()
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      await this.preserveCorruptFile(new Error('The profile file is not a JSON object.'))
      return emptyState()
    }
    const normalized = normalizePersistedProfiles(parsed)
    // Persist a version 1 migration immediately. Reading alone would leave the
    // old `name` schema on disk until the next unrelated profile write, and a
    // renderer that expects permanent numbers would have nothing to show after
    // a crash or an aborted upgrade.
    if ((parsed as { version?: unknown }).version !== 2) {
      try {
        await this.save(normalized)
      } catch (error) {
        // A read-only file is still usable in memory; the manager exposes the
        // persistence error and the next successful write will retry the
        // migration. Reading must not fail just because the upgrade could not
        // be written yet.
        Logger.warn('[NativeMessaging] The migrated Chrome profile file could not be saved:', error)
      }
    }
    return normalized
  }

  /**
   * Moves a corrupt file out of the way before the next save creates a new one.
   *
   * The original bytes are the only remaining copy of the user's profile names
   * and selection. If the backup cannot be written, the read fails instead of
   * letting the next save overwrite that copy.
   */
  private async preserveCorruptFile(cause: unknown): Promise<void> {
    const backup = `${this.filePath}.corrupt-${Date.now()}`
    try {
      await fs.rename(this.filePath, backup)
      Logger.warn(
        `[NativeMessaging] The Chrome profile file was corrupt and moved to ${backup}.`,
        cause
      )
    } catch (error) {
      throw new Error(
        `The Chrome profile file at ${this.filePath} is corrupt and could not be preserved.`,
        { cause: error }
      )
    }
  }

  async save(state: PersistedExtensionProfiles): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    // Write next to the target and rename, so a crash cannot leave a
    // half-written file that would silently lose the selection on next start.
    // The unique suffix keeps two app instances from writing the same temp
    // file at once; the manager's queue already serializes this process.
    const temporary = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2)}.tmp`
    try {
      await fs.writeFile(temporary, JSON.stringify(state, null, 2), 'utf-8')
      await fs.rename(temporary, this.filePath)
    } catch (error) {
      await fs.unlink(temporary).catch(() => {})
      throw error
    }
  }
}
