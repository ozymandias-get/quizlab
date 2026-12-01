import type {
  NativeMessagingConnectionStatus,
  NativeMessagingExtensionInfo
} from '@shared-core/types'

import crypto from 'crypto'
import { BrowserWindow } from 'electron'

import {
  extensionOriginForEnvironment,
  type QuizlabEnvironment
} from '../../../shared/constants/extensionRelease.js'
import { APP_CONFIG } from '../../app/constants.js'
import { Logger } from '../../core/logger.js'
import { createBridgeRequestHandler } from './nativeMessagingBridgeHandler.js'
import { NativeMessagingCredentials } from './nativeMessagingCredentials.js'
import { claimBridgeEnvironment, resolveBridgeEnvironment } from './nativeMessagingEnvironment.js'
import {
  buildExtensionInfo,
  type ExtensionProfileState,
  type ExtensionStateView,
  resolveProtocolVersion
} from './nativeMessagingExtensionInfo.js'
import {
  type ExtensionPresenceHost,
  forgetExtensionProtocolVersion,
  markExtensionPaired as markExtensionPairedOn,
  markExtensionReachable as markExtensionReachableOn,
  markExtensionSeen as markExtensionSeenOn,
  recordExtensionProtocolVersion as recordExtensionProtocolVersionOn,
  runLivenessTick
} from './nativeMessagingPresence.js'
import {
  isProfileId,
  NativeMessagingProfileStore,
  type PersistedExtensionProfile,
  type PersistedExtensionProfiles
} from './nativeMessagingProfiles.js'
import { NativeMessagingBridgeServer } from './nativeMessagingServerLifecycle.js'
import {
  BRIDGE_PORT,
  type BridgePortRange,
  resolveBridgePort,
  resolveBridgePortRange
} from './nativeMessagingTypes.js'

class NativeMessagingManager {
  private _connectionStatus: NativeMessagingConnectionStatus = 'disconnected'
  private _port: number = BRIDGE_PORT
  private _portRange: BridgePortRange = resolveBridgePortRange('prod')
  private _environment: QuizlabEnvironment = 'prod'
  private _environmentReady = false
  private _paired = false
  private _waitingSince: number | null = null
  private _sharedSecret: string = crypto.randomBytes(32).toString('hex')
  private readonly _instanceId: string = crypto.randomBytes(16).toString('hex')
  private _extensionLastSeenAt: number = 0
  private _legacyConnectedAt: number = 0
  private _extensionProtocolVersion: number | null = null
  private _expectedExtensionOrigin: string | null = null
  private readonly _profileStore = new NativeMessagingProfileStore()
  private readonly _profiles = new Map<string, ExtensionProfileState>()
  private _selectedProfileId: string | null = null
  private _selectionVersion: number = 0
  private _selectionChangeDepth: number = 0
  private _profilesPersistenceError: string | null = null
  /**
   * The last load failed with an I/O error.
   *
   * The in-memory profile list is then incomplete, and writing it back would
   * replace the healthy file on disk with that incomplete snapshot.
   */
  private _profilesLoadFailed = false
  private _profilesWrite: Promise<void> = Promise.resolve()
  /**
   * The selection writers that are running, one at a time.
   *
   * A pairing, a user click and a restart recovery all change the same two
   * values. Serializing them is what keeps the memory and the disk from
   * disagreeing: every writer persists first and commits after its own write,
   * so the last committed write is the only state either side holds.
   */
  private _selectionWrite: Promise<unknown> = Promise.resolve()

  /**
   * The HTTP listener, its port fallback and its liveness timer.
   *
   * The state they touch stays in this class; the server calls back into it.
   */
  private readonly _server = new NativeMessagingBridgeServer({
    createBridgeHandler: () => createBridgeRequestHandler(this),
    getBridgePort: () => this._port,
    setBridgePort: (port) => {
      this._port = port
    },
    getBridgePortRange: () => this._portRange,
    onBridgeListening: () => {
      this._connectionStatus = 'connecting'
      this._waitingSince = Date.now()
    },
    onBridgePortsExhausted: () => {
      Logger.error(
        `[NativeMessaging] No available port in the ${this._environment} range ` +
          `${this._portRange.start}-${this._portRange.end}`
      )
      this._connectionStatus = 'error'
      this._waitingSince = null
    },
    onBridgeBindError: () => {
      this._connectionStatus = 'error'
      this._waitingSince = null
    },
    onBridgeHealthTick: (now) => {
      runLivenessTick(this.presence, now)
    }
  })

  get connectionStatus(): NativeMessagingConnectionStatus {
    return this._connectionStatus
  }

  /**
   * Which app this bridge belongs to.
   *
   * A packaged build is production, a checkout started by the dev script is
   * development. The value decides the port range and the single extension
   * origin the bridge accepts, so it is resolved from the process and never
   * from a user setting.
   */
  get environment(): QuizlabEnvironment {
    return this._environment
  }

  /**
   * Whether this environment claimed the user data folder.
   *
   * False means the folder belongs to the other environment (a custom
   * `QUIZLAB_PROFILE`/`QUIZLAB_USER_DATA_DIR`). The bridge then refuses to
   * start instead of sharing the pairing secret and the profile selection.
   */
  get environmentReady(): boolean {
    return this._environmentReady
  }

  get port(): number {
    return this._port
  }

  /** Identifies this running bridge; the health answer carries it. */
  get instanceId(): string {
    return this._instanceId
  }

  getExtensionInfo(): NativeMessagingExtensionInfo {
    return buildExtensionInfo(this.stateView())
  }

  /** The manager state, as the readable extension info sees it. */
  private stateView(): ExtensionStateView {
    return {
      profiles: this._profiles,
      selectedProfileId: this._selectedProfileId,
      connectionStatus: this._connectionStatus,
      legacyConnectedAt: this._legacyConnectedAt,
      extensionLastSeenAt: this._extensionLastSeenAt,
      extensionProtocolVersion: this._extensionProtocolVersion,
      paired: this._paired,
      environment: this._environment,
      waitingSince: this._waitingSince,
      profilesPersistenceError: this._profilesPersistenceError
    }
  }

  /**
   * The profile whose cookies the app imports.
   *
   * An explicit selection survives restarts. Before the user picked one, the
   * first profile the app heard from is used, which keeps a single-profile
   * setup working without an extra step.
   */
  getSelectedProfileId(): string | null {
    // The selection is materialized when a profile first pairs, not derived
    // from whichever profile happens to be connected. A live fallback would
    // silently switch the cookie source when a Chrome window closes.
    return this._selectedProfileId
  }

  /** The revision the extension compares to notice a selection change. */
  getSelectionVersion(): number {
    return this._selectionVersion
  }

  /**
   * Whether the app is clearing the sessions of the previous profile.
   *
   * While this is true the bridge refuses cookie packets: a packet from the
   * newly selected profile could otherwise land between the switch and the
   * wipe and be deleted by it.
   */
  beginSelectionChange(): void {
    this._selectionChangeDepth += 1
  }

  endSelectionChange(): void {
    this._selectionChangeDepth = Math.max(0, this._selectionChangeDepth - 1)
  }

  isSelectionChanging(): boolean {
    return this._selectionChangeDepth > 0
  }

  /** Whether the app has heard from this profile. */
  hasProfile(profileId: string): boolean {
    return isProfileId(profileId) && this._profiles.has(profileId.trim())
  }

  /**
   * Selects the Chrome profile to take cookies from.
   *
   * The selection is written to disk before it is committed to memory and
   * before it is reported: the bridge accepts packets for whatever
   * `getSelectedProfileId()` says, so a memory-first switch would accept the
   * new profile's packets against a selection a restart never saw. A profile
   * that has not contacted the app yet cannot be selected.
   */
  selectProfile(profileId: string): Promise<boolean> {
    return this.runSelectionWrite(async () => {
      if (!this.hasProfile(profileId)) return false
      const id = profileId.trim()
      if (this._selectedProfileId === id) return true

      const nextVersion = this._selectionVersion + 1
      try {
        await this.persistProfiles({ selectedProfileId: id, selectionVersion: nextVersion })
      } catch (error) {
        // Nothing was committed: the previous source stays authoritative, both
        // in memory and on disk.
        Logger.warn('[NativeMessaging] The profile selection could not be saved:', error)
        return false
      }
      this._selectedProfileId = id
      this._selectionVersion = nextVersion
      // The status page shows which profile is selected; the event makes it
      // refetch without waiting for its poll.
      this.broadcastExtensionConnected()
      return true
    })
  }

  /**
   * Forgets one Chrome profile in the app.
   *
   * The removal is written before it is committed: a failed write leaves both
   * the list and the selection as they were. Removing the selected source
   * clears the selection and advances the revision in the same write, so a
   * restart cannot load a file that names a profile that is gone. The caller
   * that removes the selected source clears its imported sessions first.
   *
   * A profile whose extension is still running re-registers with its next
   * request: this is "forget", not "block".
   */
  removeProfile(profileId: string): Promise<boolean> {
    return this.runSelectionWrite(async () => {
      if (!this.hasProfile(profileId)) return false
      const id = profileId.trim()
      const wasSelected = this._selectedProfileId === id
      const nextSelection = wasSelected ? null : this._selectedProfileId
      const nextVersion = wasSelected ? this._selectionVersion + 1 : this._selectionVersion

      try {
        await this.writeProfileSnapshot({
          selectedProfileId: nextSelection,
          selectionVersion: nextVersion,
          profiles: [...this._profiles.values()]
            .filter((profile) => profile.id !== id)
            .map((profile) => ({ id: profile.id, name: profile.name }))
        })
      } catch (error) {
        Logger.warn('[NativeMessaging] The Chrome profile could not be removed:', error)
        // A name write may already have left the profile out: write the full
        // list again so a failed removal is not half-applied on disk.
        await this.persistProfiles().catch(() => undefined)
        return false
      }

      this._profiles.delete(id)
      if (wasSelected) {
        this._selectedProfileId = null
        this._selectionVersion = nextVersion
      }
      this.broadcastExtensionConnected()
      return true
    })
  }
  /** Runs one selection write after the previous one finished. */
  private runSelectionWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this._selectionWrite.catch(() => undefined).then(task)
    this._selectionWrite = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /**
   * The code the user copies into the extension popup.
   *
   * It is the signing secret itself. The settings UI shows it behind an
   * explicit action; it never travels on the HTTP bridge.
   */
  getPairingCode(): string {
    return this._sharedSecret
  }

  /**
   * The protocol version the extension reported, or null when it reported none.
   *
   * The extension names the protocol it speaks in every request it makes to
   * the bridge. An extension that reports nothing is an extension the user
   * has to reload: it may be an old copy that predates the handshake.
   */
  getExtensionProtocolVersion(): number | null {
    return resolveProtocolVersion(this.stateView())
  }

  /** Records that an origin-allowed request reached the bridge. */
  markExtensionReachable(profileId?: string): void {
    markExtensionReachableOn(this.presence, profileId)
  }

  /** Remembers that the paired extension is talking to the app. */
  markExtensionSeen(profileId?: string, profileName?: string): void {
    markExtensionSeenOn(this.presence, profileId, profileName)
  }

  /** Remembers that the extension proved it holds the pairing code. */
  async markExtensionPaired(profileId?: string): Promise<void> {
    await markExtensionPairedOn(this.presence, profileId)
  }

  /** Remembers the protocol version named by one extension instance. */
  recordExtensionProtocolVersion(profileId: string | undefined, version: number): void {
    recordExtensionProtocolVersionOn(this.presence, profileId, version)
  }

  /** The manager state, as the presence tracking that mutates it sees it. */
  private get presence(): ExtensionPresenceHost {
    return this as unknown as ExtensionPresenceHost
  }

  async initialize(): Promise<void> {
    this._environment = resolveBridgeEnvironment()
    this._portRange = resolveBridgePortRange(this._environment)
    this._port = resolveBridgePort(this._environment)

    // The pairing secret, the Chrome profile selection and the prepared
    // extension folder all live in the user data directory. Before anything is
    // read or written there, the folder has to belong to this environment; a
    // custom `QUIZLAB_PROFILE`/`QUIZLAB_USER_DATA_DIR` can otherwise point both
    // builds at one folder and silently share the very data this feature keeps
    // apart.
    const claim = await claimBridgeEnvironment(this._environment)
    if (!claim.ok) {
      this._environmentReady = false
      this._connectionStatus = 'error'
      this._waitingSince = null
      Logger.error(
        claim.owner
          ? `[NativeMessaging] The user data folder belongs to the "${claim.owner}" environment; ` +
              `the "${this._environment}" bridge will not start. Use a separate QUIZLAB_PROFILE or ` +
              'QUIZLAB_USER_DATA_DIR for the development build.'
          : `[NativeMessaging] The user data folder could not be claimed for the "${this._environment}" ` +
              'environment; its marker is unreadable or corrupt. The bridge will not start.'
      )
      return
    }
    this._environmentReady = true

    // The secret is persisted once and paired with the extension by hand. It
    // is never handed out over HTTP: an HTTP response can be read by any local
    // process that can forge the Origin header, which would defeat the
    // signature it is supposed to enable. A corrupt or unreadable secret is
    // not regenerated: the bridge stays off and the stored secret is kept.
    try {
      this._sharedSecret = await NativeMessagingCredentials.loadOrCreateSharedSecret()
    } catch (error) {
      this._environmentReady = false
      this._connectionStatus = 'error'
      this._waitingSince = null
      Logger.error(
        '[NativeMessaging] The pairing secret could not be loaded; the bridge will not start:',
        error
      )
      return
    }
    this._expectedExtensionOrigin = extensionOriginForEnvironment(this._environment)
    await this.loadProfiles()
    Logger.info(
      `[NativeMessaging] ${this._environment} bridge; expected extension origin: ` +
        `${this._expectedExtensionOrigin}; ports ${this._portRange.start}-${this._portRange.end}`
    )
    await this._server.start()
  }

  /**
   * Reads the names and the selection from the last run.
   *
   * A profile that is not running right now starts disconnected. The selection
   * is kept even while its profile is away, so a restart does not silently
   * switch the cookie source to another Chrome profile.
   */
  private async loadProfiles(): Promise<void> {
    let stored: PersistedExtensionProfiles
    try {
      stored = await this._profileStore.load()
    } catch (error) {
      this._profilesLoadFailed = true
      this._profilesPersistenceError =
        'The Chrome profile list could not be read; it will not be overwritten.'
      Logger.error('[NativeMessaging] The Chrome profile list could not be read:', error)
      return
    }

    this._profilesLoadFailed = false
    this._selectedProfileId = stored.selectedProfileId
    this._selectionVersion = stored.selectionVersion
    for (const profile of stored.profiles) {
      if (this._profiles.has(profile.id)) continue
      this._profiles.set(profile.id, {
        id: profile.id,
        name: profile.name,
        connected: false,
        paired: false,
        protocolVersion: null,
        lastSeenAt: 0
      })
    }
  }

  /**
   * Writes the names and the selection, one write at a time.
   *
   * The snapshot is built when the write runs, not when it is queued: a name
   * change that was queued before a selection was committed must not write the
   * old selection back to disk after the new one landed. Only the caller that
   * commits a selection passes it explicitly; every other write carries the
   * state that is committed at that moment.
   */
  private persistProfiles(selection?: {
    selectedProfileId: string | null
    selectionVersion: number
  }): Promise<void> {
    return this.enqueueProfileWrite(() => {
      const state = selection ?? {
        selectedProfileId: this._selectedProfileId,
        selectionVersion: this._selectionVersion
      }
      return {
        selectedProfileId: state.selectedProfileId,
        selectionVersion: state.selectionVersion,
        profiles: [...this._profiles.values()].map((profile) => ({
          id: profile.id,
          name: profile.name
        }))
      }
    })
  }

  /** Writes one explicit snapshot, after the previous write finished. */
  private writeProfileSnapshot(state: {
    selectedProfileId: string | null
    selectionVersion: number
    profiles: PersistedExtensionProfile[]
  }): Promise<void> {
    return this.enqueueProfileWrite(() => state)
  }

  /**
   * Serializes profile writes and builds the snapshot at execution time.
   *
   * The builder runs inside the queue so a write queued before a selection
   * commit cannot persist the old selection after the new one lands.
   */
  private enqueueProfileWrite(
    build: () => Omit<PersistedExtensionProfiles, 'version'>
  ): Promise<void> {
    this._profilesWrite = this._profilesWrite
      .catch(() => undefined)
      .then(() => this.saveProfileSnapshot({ version: 1 as const, ...build() }))
    return this._profilesWrite
  }

  /**
   * Saves the profile list with one retry.
   *
   * A failed write used to be logged and forgotten; the renderer then showed a
   * name that the next start would not have. The retry covers a transient
   * lock, and a permanent failure is exposed through `getExtensionInfo()`
   * instead of being invisible.
   */
  private async saveProfileSnapshot(snapshot: {
    version: 1
    selectedProfileId: string | null
    selectionVersion: number
    profiles: PersistedExtensionProfile[]
  }): Promise<void> {
    if (this._profilesLoadFailed) {
      this._profilesPersistenceError =
        'The Chrome profile list could not be read; it will not be overwritten.'
      throw new Error(
        'The Chrome profile list could not be read; refusing to overwrite it with an incomplete snapshot.'
      )
    }

    let lastError: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this._profileStore.save(snapshot)
        this._profilesPersistenceError = null
        return
      } catch (error) {
        lastError = error
      }
    }
    this._profilesPersistenceError =
      lastError instanceof Error ? lastError.message : String(lastError)
    throw lastError
  }

  stopServer(): void {
    this._server.stop()
    this._connectionStatus = 'disconnected'
    this._waitingSince = null
    this._legacyConnectedAt = 0
    for (const profile of this._profiles.values()) profile.connected = false
    forgetExtensionProtocolVersion(this.presence)
  }

  private broadcastExtensionConnected(): void {
    const allWindows = BrowserWindow.getAllWindows()
    for (const win of allWindows) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(APP_CONFIG.IPC_CHANNELS.NATIVE_MESSAGING_EXTENSION_CONNECTED)
      }
    }
  }

  broadcastExtensionDisconnected(): void {
    const allWindows = BrowserWindow.getAllWindows()
    for (const win of allWindows) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(APP_CONFIG.IPC_CHANNELS.NATIVE_MESSAGING_EXTENSION_DISCONNECTED)
      }
    }
  }

  dispose(): void {
    this.stopServer()
  }
}

export const nativeMessagingManager = new NativeMessagingManager()
