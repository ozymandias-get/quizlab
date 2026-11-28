import type { NativeMessagingConnectionStatus } from '@shared-core/types'

import { Logger } from '../../core/logger.js'
import type { ExtensionProfileState } from './nativeMessagingExtensionInfo.js'
import { isProfileId, normalizeProfileName } from './nativeMessagingProfiles.js'

/** The default name of a profile the user has not named yet. */
const DEFAULT_PROFILE_NAME = 'Chrome'

/**
 * The manager state the presence tracking writes.
 *
 * This is the manager itself: the fields carry the underscore of its private
 * state, and mutating this view mutates the manager, exactly like the bridge
 * handler duck-types the manager it serves.
 */
export interface ExtensionPresenceHost {
  _profiles: Map<string, ExtensionProfileState>
  _connectionStatus: NativeMessagingConnectionStatus
  _waitingSince: number | null
  _legacyConnectedAt: number
  _extensionLastSeenAt: number
  _extensionProtocolVersion: number | null
  _paired: boolean
  _selectedProfileId: string | null
  _selectionVersion: number
  broadcastExtensionConnected(): void
  broadcastExtensionDisconnected(): void
  persistProfiles(selection?: {
    selectedProfileId: string | null
    selectionVersion: number
  }): Promise<void>
  runSelectionWrite<T>(task: () => Promise<T>): Promise<T>
}

/**
 * Forgets the protocol version of the extension that is gone.
 *
 * A version that outlived its extension would tell the settings page that
 * an extension is ready while none is talking to the app.
 */
export function forgetExtensionProtocolVersion(host: ExtensionPresenceHost): void {
  host._extensionProtocolVersion = null
  for (const profile of host._profiles.values()) profile.protocolVersion = null
}

/**
 * Records that an origin-allowed request reached the bridge.
 *
 * This runs before the HMAC check, so it must not create a profile or write
 * the profile list: a local process can forge the Origin header, and the
 * settings page must not offer a Chrome profile that never proved it holds
 * the pairing code. A known profile can still be marked reachable.
 */
export function markExtensionReachable(host: ExtensionPresenceHost, profileId?: string): void {
  const now = Date.now()
  host._extensionLastSeenAt = now

  if (!isProfileId(profileId)) {
    host._legacyConnectedAt = now
    if (host._connectionStatus === 'connected') return
    host._connectionStatus = 'connected'
    host._waitingSince = null
    host.broadcastExtensionConnected()
    return
  }

  const profile = host._profiles.get(profileId.trim())
  if (!profile) return
  profile.lastSeenAt = now
  const wasDisconnected = !profile.connected
  profile.connected = true
  host._connectionStatus = 'connected'
  host._waitingSince = null
  if (wasDisconnected) host.broadcastExtensionConnected()
}

/**
 * Remembers that the paired extension is talking to the app.
 *
 * The connection is kept alive by the traffic itself: the extension pushes
 * its packets only when something changed, so the app learns that the
 * extension is there from the requests that arrive, not from a heartbeat of
 * its own. The bridge calls this only after the request proved it holds the
 * pairing code.
 */
export function markExtensionSeen(
  host: ExtensionPresenceHost,
  profileId?: string,
  profileName?: string
): void {
  const now = Date.now()
  host._extensionLastSeenAt = now

  if (!isProfileId(profileId)) {
    // A request from an extension that predates profile identities. Keeping
    // the old state means the settings page can still say "outdated" instead
    // of "not connected".
    host._legacyConnectedAt = now
    const wasConnected = host._connectionStatus === 'connected'
    if (wasConnected) return
    host._connectionStatus = 'connected'
    host._waitingSince = null
    host.broadcastExtensionConnected()
    return
  }

  const id = profileId.trim()
  const name = normalizeProfileName(profileName) || DEFAULT_PROFILE_NAME
  let profile = host._profiles.get(id)
  const isNew = !profile
  let nameChanged = false
  if (!profile) {
    profile = {
      id,
      name,
      connected: true,
      paired: false,
      protocolVersion: null,
      lastSeenAt: now
    }
    host._profiles.set(id, profile)
  } else {
    profile.lastSeenAt = now
    const wasDisconnected = !profile.connected
    profile.connected = true
    if (name && profile.name !== name) {
      profile.name = name
      nameChanged = true
    }
    if (!wasDisconnected && !isNew && !nameChanged) {
      // Nothing visible changed. The liveness is remembered, the renderer
      // does not need an event for every poll.
      host._connectionStatus = 'connected'
      host._waitingSince = null
      return
    }
  }

  host._connectionStatus = 'connected'
  host._waitingSince = null
  if (isNew || nameChanged) {
    void host.persistProfiles().catch((error) => {
      Logger.warn('[NativeMessaging] The Chrome profile list could not be saved:', error)
    })
  }
  host.broadcastExtensionConnected()
}

/**
 * Remembers that the extension proved it holds the pairing code.
 *
 * The settings page uses this to tell an extension that is installed but
 * not paired from one that is ready to import.
 */
export async function markExtensionPaired(
  host: ExtensionPresenceHost,
  profileId?: string
): Promise<void> {
  if (isProfileId(profileId)) {
    const profile = host._profiles.get(profileId.trim())
    if (!profile) {
      // A valid id the app has never seen is not a legacy request: falling
      // through would set the old single-extension flag and report a profile
      // that is not there as paired.
      return
    }
    profile.paired = true
    // The first profile that proves it holds the pairing code becomes the
    // source. Pinning it here is what keeps a later disconnect from silently
    // moving the source to the other Chrome profile.
    if (host._selectedProfileId) return
    await host.runSelectionWrite(async () => {
      // A concurrent pairing or the user may have committed a source while
      // this one was waiting: the first committed source stays.
      if (host._selectedProfileId) return
      const nextVersion = host._selectionVersion + 1
      try {
        await host.persistProfiles({
          selectedProfileId: profile.id,
          selectionVersion: nextVersion
        })
      } catch (error) {
        // Leave the selection unset. The next signed request retries; the
        // settings page keeps showing "no source selected" in the meantime.
        Logger.warn('[NativeMessaging] The initial profile selection could not be saved:', error)
        return
      }
      host._selectedProfileId = profile.id
      host._selectionVersion = nextVersion
      host.broadcastExtensionConnected()
    })
    return
  }
  // A legacy request proves the old extension holds the secret, but it is
  // not a request from the selected profile: only that profile's own signed
  // request may mark it paired.
  host._paired = true
}

/**
 * Remembers the protocol version named by one extension instance.
 *
 * A request without a profile id comes from an extension that predates the
 * profile handshake; its version is kept in the old single-extension slot so
 * the settings page can still report it as outdated.
 */
export function recordExtensionProtocolVersion(
  host: ExtensionPresenceHost,
  profileId: string | undefined,
  version: number
): void {
  if (isProfileId(profileId)) {
    const profile = host._profiles.get(profileId.trim())
    if (profile) {
      profile.protocolVersion = version
      return
    }
  }
  host._extensionProtocolVersion = version
}

/** One period of the liveness check, every 30 s. */
export function runLivenessTick(host: ExtensionPresenceHost, now: number): void {
  if (host._profiles.size > 0) {
    let lostOne = false
    for (const profile of host._profiles.values()) {
      if (!profile.connected) continue
      if (now - profile.lastSeenAt <= 120000) continue
      profile.connected = false
      profile.protocolVersion = null
      lostOne = true
    }
    if (![...host._profiles.values()].some((profile) => profile.connected)) {
      host._connectionStatus = 'disconnected'
      host._waitingSince = null
    }
    if (lostOne) host.broadcastExtensionDisconnected()
    return
  }

  const elapsed = now - host._extensionLastSeenAt

  if (host._connectionStatus === 'connected' && elapsed > 120000) {
    host._connectionStatus = 'connecting'
    host._waitingSince = Date.now()
    forgetExtensionProtocolVersion(host)
    host.broadcastExtensionDisconnected()
  }

  if (host._connectionStatus === 'connecting' && elapsed > 120000) {
    host._connectionStatus = 'disconnected'
    host._waitingSince = null
  }
}
