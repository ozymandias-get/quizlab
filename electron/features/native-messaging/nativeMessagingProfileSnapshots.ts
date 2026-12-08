import type {
  PersistedExtensionProfile,
  PersistedRevokedProfile
} from './nativeMessagingProfiles.js'

export interface ProfileSnapshotSource {
  id: string
  profileNumber: number
  customName: string | null
}

/** The active profiles as they are written, with optional name overrides. */
export function activeProfileRecords(
  profiles: Iterable<ProfileSnapshotSource>,
  overrides?: ReadonlyMap<string, string | null>
): PersistedExtensionProfile[] {
  return [...profiles].map((profile) => ({
    id: profile.id,
    profileNumber: profile.profileNumber,
    customName: overrides?.has(profile.id)
      ? (overrides.get(profile.id) ?? null)
      : profile.customName
  }))
}

/** The tombstones as they are written, including retired profile numbers. */
export function revokedProfileRecords(
  revokedProfiles: ReadonlyMap<string, number>,
  revokedProfileNumbers: ReadonlyMap<string, number>
): PersistedRevokedProfile[] {
  return [...revokedProfiles.entries()].map(([id, revokedAt]) => ({
    id,
    revokedAt,
    ...(revokedProfileNumbers.has(id) ? { profileNumber: revokedProfileNumbers.get(id) } : {})
  }))
}
