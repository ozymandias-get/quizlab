import type {
  NativeMessagingConnectionStatus,
  NativeMessagingExtensionInfo,
  NativeMessagingExtensionProfile
} from '@shared-core/types'

import type { QuizlabEnvironment } from '../../../shared/constants/extensionRelease.js'

/**
 * What the app knows about one Chrome profile's extension.
 *
 * The state is keyed by the profile id the extension generates and persists in
 * its own `chrome.storage.local`: Chrome gives every profile a separate store,
 * so each profile yields a different id even though the extension files are the
 * same. The number and the optional custom name are assigned by the app, never
 * by the extension.
 */
export interface ExtensionProfileState {
  id: string
  /** Permanent display number, assigned once when the profile first registered. */
  profileNumber: number
  /** The name the user gave this profile, or null for the automatic one. */
  customName: string | null
  connected: boolean
  paired: boolean
  protocolVersion: number | null
  lastSeenAt: number
}

/** The manager state the extension info is read from. */
export interface ExtensionStateView {
  readonly profiles: ReadonlyMap<string, ExtensionProfileState>
  readonly selectedProfileId: string | null
  readonly connectionStatus: NativeMessagingConnectionStatus
  readonly legacyConnectedAt: number
  readonly extensionLastSeenAt: number
  readonly extensionProtocolVersion: number | null
  readonly paired: boolean
  readonly environment: QuizlabEnvironment
  readonly waitingSince: number | null
  readonly profilesPersistenceError: string | null
}

/** The live status of the profile the user selected. */
function selectedProfileState(view: ExtensionStateView): ExtensionProfileState | undefined {
  const id = view.selectedProfileId
  return id ? view.profiles.get(id) : undefined
}

/** Whether a protocol-2 extension is currently talking to the app. */
function isLegacyConnected(view: ExtensionStateView, now = Date.now()): boolean {
  return view.legacyConnectedAt > 0 && now - view.legacyConnectedAt <= 120000
}

/** The status of the selected profile, or the legacy single-extension state. */
function deriveStatus(view: ExtensionStateView, now = Date.now()): NativeMessagingConnectionStatus {
  const selected = selectedProfileState(view)
  if (selected?.connected) return 'connected'
  if (isLegacyConnected(view, now)) return 'connected'
  if ([...view.profiles.values()].some((profile) => profile.connected)) return 'connecting'

  // Before the first profile-aware request the old single-extension state is
  // still the only thing the app knows.
  if (view.profiles.size === 0) return view.connectionStatus
  if (view.connectionStatus === 'error') return 'error'
  if (view.connectionStatus === 'connecting' && view.extensionLastSeenAt === 0) {
    return 'connecting'
  }
  return 'disconnected'
}

/** The hint the settings page shows while it waits for the extension. */
function computeUserHint(
  status: NativeMessagingConnectionStatus,
  waitingSince: number | null,
  now = Date.now()
): string | null {
  if (status !== 'connecting') return null
  if (!waitingSince) return 'waiting'

  const elapsed = now - waitingSince
  if (elapsed > 30000) {
    return 'waiting_long'
  }
  return 'waiting'
}

/** The protocol version of the extension that is talking to the app. */
export function resolveProtocolVersion(view: ExtensionStateView, now = Date.now()): number | null {
  const selected = selectedProfileState(view)
  if (selected?.connected) return selected.protocolVersion
  if (isLegacyConnected(view, now)) return view.extensionProtocolVersion
  return selected?.protocolVersion ?? view.extensionProtocolVersion
}

/** What the settings page and the IPC status handler show. */
export function buildExtensionInfo(
  view: ExtensionStateView,
  now = Date.now()
): NativeMessagingExtensionInfo {
  const selectedProfileId = view.selectedProfileId
  const selected = selectedProfileState(view)
  const status = deriveStatus(view, now)
  const isLegacyActive = isLegacyConnected(view, now)
  const isPaired = selected?.connected
    ? selected.paired
    : isLegacyActive
      ? view.paired
      : (selected?.paired ?? view.paired)
  const profiles: NativeMessagingExtensionProfile[] = [...view.profiles.values()]
    .map((profile) => ({
      id: profile.id,
      profileNumber: profile.profileNumber,
      customName: profile.customName,
      connected: profile.connected,
      paired: profile.paired,
      protocolVersion: profile.protocolVersion,
      selected: profile.id === selectedProfileId
    }))
    // The number is the permanent order: renumbering by connection state would
    // make the rows jump whenever a Chrome window closes.
    .sort((left, right) => left.profileNumber - right.profileNumber)

  return {
    status,
    paired: isPaired,
    environment: view.environment,
    error: status === 'error' ? 'Bridge server not running' : undefined,
    waitingSince: view.waitingSince,
    userHint: computeUserHint(status, view.waitingSince, now),
    profiles,
    selectedProfileId,
    ...(view.profilesPersistenceError
      ? { profilePersistenceError: view.profilesPersistenceError }
      : {})
  }
}
