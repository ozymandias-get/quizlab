import type { QuizlabEnvironment } from '../constants/extensionRelease.js'
import type { SiteSessionWipeStatus } from './siteSession.js'

export type NativeMessagingConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error'

/**
 * One installed copy of the extension.
 *
 * Chrome keeps `chrome.storage.local` separate per profile, so every profile
 * gets its own extension instance with its own profile id and its own
 * user-chosen name. The app can talk to all of them at once and has to know
 * which one the user selected as the cookie source.
 */
export interface NativeMessagingExtensionProfile {
  id: string
  /** The permanent number the app assigned when the profile first registered. */
  profileNumber: number
  /** The name the user gave this profile, or null for the automatic one. */
  customName: string | null
  connected: boolean
  paired: boolean
  protocolVersion: number | null
  selected: boolean
}

export interface NativeMessagingExtensionInfo {
  status: NativeMessagingConnectionStatus
  /**
   * Which app this bridge belongs to.
   *
   * The settings page uses it to name the build the user has to load: the
   * development app only talks to its own development extension.
   */
  environment: QuizlabEnvironment
  /**
   * Whether the extension has proved that it holds the pairing code.
   *
   * A separately installed extension can reach the health endpoint with its
   * pinned origin before it is paired. Only a signed request proves that the
   * user paired it, and only a paired extension can import sessions.
   */
  paired: boolean
  error?: string
  /** Timestamp (ms) when the connecting state began, or null. */
  waitingSince: number | null
  /** Localized hint text shown to the user when waiting. */
  userHint: string | null
  /** Every extension instance the app has heard from. */
  profiles: NativeMessagingExtensionProfile[]
  /** The profile whose cookies are imported, or null before the first one. */
  selectedProfileId: string | null
  /**
   * The last profile-list write that failed after its retry.
   *
   * The list is display data; a failure does not stop the bridge, but the
   * settings page can tell the user that names may not survive a restart.
   */
  profilePersistenceError?: string
}

/**
 * Outcome fields shared by switching the selected profile and by forgetting
 * one: both operations can clear the sessions imported from the previous
 * source, and both report the same wipe failures. The per-operation fields
 * whose meaning differs — which sites were cleared, whether part of the work
 * happened, and whether a re-import was requested — stay on the interfaces
 * below so each keeps its own explanation.
 */
interface NativeMessagingProfileResultBase {
  success: boolean
  error?: 'unknown_profile' | 'write_failed' | 'wipe_failed' | 'Unauthorized'
  /** Enabled sites whose sessions could not be cleared. */
  failedSiteIds?: string[]
  /** The per-store outcome of each failed wipe. */
  failedWipes?: Record<string, SiteSessionWipeStatus>
}

export interface NativeMessagingProfileSelectionResult extends NativeMessagingProfileResultBase {
  /**
   * Sites whose sessions were cleared before the switch could not be
   * completed. The selection may still point at the old profile; these sites
   * have to be imported again by that profile.
   */
  clearedSiteIds?: string[]
  /**
   * Whether part of the work happened: some sessions were cleared, or all
   * were cleared but the new selection could not be written. The operation is
   * not atomic and the caller must not present it as one.
   */
  partial?: boolean
  /**
   * Whether the old profile was asked to push the cleared sites again.
   *
   * The app cannot read Chrome itself; the recovery is the extension's next
   * poll. A failure to request it is not fatal, but the cleared sites then
   * stay signed out until the user syncs manually.
   */
  reimportRequested?: boolean
}

/**
 * The outcome of forgetting one Chrome profile in the app.
 *
 * Removing the selected source also clears the sessions imported from it, for
 * the same reason switching the source does: no session may outlive the
 * Chrome profile it was taken from.
 */
export interface NativeMessagingProfileRemovalResult extends NativeMessagingProfileResultBase {
  /** Sites whose sessions were cleared before the removal. */
  clearedSiteIds?: string[]
  /** Some sessions were cleared but the profile could not be removed. */
  partial?: boolean
  /** The still-selected profile was asked to push the cleared sites again. */
  reimportRequested?: boolean
}

/** The outcome of giving one Chrome profile a custom name, or clearing it. */
export interface NativeMessagingProfileRenameResult {
  success: boolean
  error?: 'unknown_profile' | 'write_failed' | 'Unauthorized'
}

export interface ChromeExtensionCookie {
  name: string
  value: string
  domain: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'strict' | 'lax' | 'no_restriction' | 'unspecified'
  expires?: number
}

/**
 * The folder of the extension that ships inside the app.
 *
 * Chrome cannot install an unpacked extension silently. The app copies the
 * bundled folder to a stable user location; the user loads that folder once
 * from `chrome://extensions` and pastes the pairing code.
 */
export interface NativeMessagingExtensionInstallResult {
  /** The absolute folder that contains `manifest.json`. */
  path: string
  /** The manifest version of the installed copy. */
  version: string
  /**
   * Whether the folder was written now. False means the copy from this app
   * version was already there and was reused.
   */
  refreshed: boolean
}
