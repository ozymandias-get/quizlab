import type { NativeMessagingConnectionStatus } from '@shared-core/types'

import { Logger } from '../../core/logger.js'
import type { ExtensionProfileState } from './nativeMessagingExtensionInfo.js'
import { isProfileId } from './nativeMessagingProfiles.js'

/**
 * The manager state the presence tracking writes.
 *
 * This is the manager itself: the fields carry the underscore of its private
 * state, and mutating this view mutates the manager, exactly like the bridge
 * handler duck-types the manager it serves.
 */
export interface ExtensionPresenceHost {
  _profiles: Map<string, ExtensionProfileState>
  _revokedProfiles: Map<string, number>
  _nextProfileNumber: number
  _autoSelectProfile: boolean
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
    autoSelectProfile?: boolean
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

  const id = profileId.trim()
  // A revoked profile is not in the list. It may still reach the origin check
  // (the Origin header is forgeable), but it must not come back that way.
  if (host._revokedProfiles.has(id)) return
  const profile = host._profiles.get(id)
  if (!profile) return
  profile.lastSeenAt = now
  const isDisconnected = !profile.connected
  profile.connected = true
  host._connectionStatus = 'connected'
  host._waitingSince = null
  if (isDisconnected) host.broadcastExtensionConnected()
}

/**
 * Remembers that the paired extension is talking to the app.
 *
 * The connection is kept alive by the traffic itself: the extension pushes
 * its packets only when something changed, so the app learns that the
 * extension is there from the requests that arrive, not from a heartbeat of
 * its own. The bridge calls this only after the request proved it holds the
 * pairing code.
 *
 * The name the extension sends is deliberately ignored. The app is the single
 * authority for names: the extension's old default `Chrome` and a stale
 * heartbeat would otherwise overwrite a custom name set in either UI.
 */
export function markExtensionSeen(
  host: ExtensionPresenceHost,
  profileId?: string,
  _profileName?: string
): void {
  const now = Date.now()
  host._extensionLastSeenAt = now

  if (!isProfileId(profileId)) {
    // A request from an extension that predates profile identities. Keeping
    // the old state means the settings page can still say "outdated" instead
    // of "not connected".
    host._legacyConnectedAt = now
    const isConnected = host._connectionStatus === 'connected'
    if (isConnected) return
    host._connectionStatus = 'connected'
    host._waitingSince = null
    host.broadcastExtensionConnected()
    return
  }

  const id = profileId.trim()
  // A removed profile is permanently revoked. Its signed requests are refused
  // before this point; this guard makes sure no other bridge path can register
  // it again or consume a number for it.
  if (host._revokedProfiles.has(id)) return

  let profile = host._profiles.get(id)
  const isNew = !profile
  if (!profile) {
    profile = {
      id,
      // The app assigns the number once, from its own persisted counter. The
      // assignment is synchronous, so two concurrent registrations cannot get
      // the same number.
      profileNumber: host._nextProfileNumber,
      customName: null,
      connected: true,
      paired: false,
      protocolVersion: null,
      lastSeenAt: now
    }
    host._nextProfileNumber += 1
    host._profiles.set(id, profile)
  } else {
    profile.lastSeenAt = now
    const isDisconnected = !profile.connected
    profile.connected = true
    if (!isDisconnected) {
      // Nothing visible changed. The liveness is remembered, the renderer
      // does not need an event for every poll.
      host._connectionStatus = 'connected'
      host._waitingSince = null
      return
    }
  }

  host._connectionStatus = 'connected'
  host._waitingSince = null
  if (isNew) {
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
  if (!isProfileId(profileId)) {
    // A legacy request proves the old extension holds the secret, but it is
    // not a request from the selected profile: only that profile's own signed
    // request may mark it paired.
    host._paired = true
    return
  }

  const id = profileId.trim()
  if (host._revokedProfiles.has(id)) return
  const profile = host._profiles.get(id)
  if (!profile) {
    // A valid id the app has never seen is not a legacy request: falling
    // through would set the old single-extension flag and report a profile
    // that is not there as paired.
    return
  }
  profile.paired = true

  // Pinning the first profile here is what keeps a later disconnect from
  // silently moving the source to the other Chrome profile. The automatic
  // pick exists only during the first setup: once the user selected a source
  // or removed the selected one, a profile may never take the source alone.
  if (host._selectedProfileId) return
  if (!host._autoSelectProfile) return

  await host.runSelectionWrite(async () => {
    // A concurrent pairing or the user may have committed a source while this
    // one was waiting: the first committed source stays.
    if (host._selectedProfileId) return
    if (!host._autoSelectProfile) return
    // The profile may have been removed while this pairing waited. A queued
    // request must never select a profile object that no longer exists.
    const current = host._profiles.get(id)
    if (!current || host._revokedProfiles.has(id)) return
    const nextVersion = host._selectionVersion + 1
    try {
      await host.persistProfiles({
        selectedProfileId: current.id,
        selectionVersion: nextVersion,
        autoSelectProfile: false
      })
    } catch (error) {
      // Leave the selection unset. The next signed request retries; the
      // settings page keeps showing "no source selected" in the meantime.
      Logger.warn('[NativeMessaging] The initial profile selection could not be saved:', error)
      return
    }
    host._selectedProfileId = current.id
    host._selectionVersion = nextVersion
    host._autoSelectProfile = false
    host.broadcastExtensionConnected()
  })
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
    const id = profileId.trim()
    if (host._revokedProfiles.has(id)) return
    const profile = host._profiles.get(id)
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
    let hasLostOne = false
    for (const profile of host._profiles.values()) {
      if (!profile.connected) continue
      if (now - profile.lastSeenAt <= 120000) continue
      profile.connected = false
      profile.protocolVersion = null
      hasLostOne = true
    }
    if (![...host._profiles.values()].some((profile) => profile.connected)) {
      host._connectionStatus = 'disconnected'
      host._waitingSince = null
    }
    if (hasLostOne) host.broadcastExtensionDisconnected()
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
