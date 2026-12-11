/**
 * The main-process core of the site session bridge.
 *
 * The Chrome extension talks to the app over a loopback HTTP bridge. This
 * module holds the two things that bridge needs: the list of sites whose
 * session may be taken from Chrome, and the handling of a packet the extension
 * sends for one of them. Both the HTTP bridge and the renderer-facing service
 * go through here, so a packet is accepted or refused by the same rules no
 * matter which door it came in.
 */
import { type Session, session as electronSession } from 'electron'

/**
 * The protocol the extension and the app agree on.
 *
 * The constant lives in `shared/` so the settings UI can compare a profile's
 * reported version against the same number the bridge answers with.
 */
import { SITE_SESSION_PROTOCOL_VERSION } from '../../../shared/constants/siteSessionProtocol.js'
import {
  getSiteSessionStorageKeys,
  isAllowedSiteSessionStorageKey
} from '../../../shared/constants/siteSessionStorage.js'
import { getSiteUiStateCookieNames } from '../../../shared/constants/siteSessionUiStateCookies.js'
import { Logger } from '../../core/logger.js'
import { AI_REGISTRY } from '../ai/aiManager.js'
import { broadcastSiteSessionsChanged } from './siteSessionBroadcast.js'
import { getSiteSessionConfig, type SiteSessionConfig } from './siteSessionConfig.js'
import type { CookiePacket } from './siteSessionCookieRouter.js'
import { routeCookiePacket } from './siteSessionCookieRouter.js'
import { importExternalCookies } from './siteSessionImporter.js'
import { invalidateSiteSessionListCache } from './siteSessionListCache.js'
import { withSiteSessionLock } from './siteSessionLock.js'
import { type SiteSessionPacketOutcome, toImporterCookie } from './siteSessionPacket.js'
import { partitionExistsOnDisk } from './siteSessionPartitions.js'
import {
  isSiteSessionQuarantined,
  quarantineSiteAfterFailedRollback
} from './siteSessionQuarantineGate.js'
import { isRoundObsolete, type SiteSessionRoundMetadata } from './siteSessionRoundGuard.js'
import { importSiteSessionStorage } from './siteSessionStorage.js'
import {
  buildSiteSessionTargets,
  type SiteSessionTargetRow,
  siteSessionTargetsFingerprint
} from './siteSessionTargets.js'
import { refreshSiteSessionViews } from './siteSessionViews.js'

export { SITE_SESSION_PROTOCOL_VERSION }
export type { SiteSessionPacketOutcome } from './siteSessionPacket.js'
export { parseSiteSessionPacket } from './siteSessionPacket.js'
export { clearSiteSessionQuarantine } from './siteSessionQuarantineGate.js'

/** One site the extension may read cookies for. */
interface SiteSessionBridgeTarget {
  siteId: string
  label: string
  cookieDomains: string[]
  /** The origins whose localStorage may carry this site's sign-in. */
  origins: string[]
  /** The allowlisted localStorage keys of this site; empty when it has none. */
  storageKeys: string[]
}

/**
 * The parts of the app a packet is handled in.
 *
 * The defaults are the app's own: the shared config, the target list and the
 * Electron sessions. A caller that works on a state of its own — the
 * renderer-facing service, which knows its own config and its own sessions —
 * passes them in instead of letting the bridge reach for the singletons.
 */
export interface SiteSessionImportEnvironment {
  /** The persisted state of the import switches. */
  config: Pick<SiteSessionConfig, 'read' | 'recordResult'> &
    Partial<Pick<SiteSessionConfig, 'quarantine' | 'setEnabled'>>
  /** The sites the app knows about. */
  loadTargets: () => Promise<SiteSessionTargetRow[]>
  /** The session of a partition. */
  resolveSession: (partition: string) => Session
  /**
   * The sites of the round the packet belongs to.
   *
   * A round of packets shares one target list: the sites of a round do not
   * change while the extension pushes them, so the list is built once for
   * the round instead of once for every packet.
   */
  targets?: SiteSessionTargetRow[]
  /**
   * The versioned round the packet belongs to.
   *
   * A round is only valid for the configuration it was opened for. Reading the
   * version again before a write catches a packet that was prepared against a
   * target catalogue the user has already changed.
   */
  round?: SiteSessionRoundMetadata
  /**
   * Whether the profile that opened the round may still write its session.
   *
   * The check runs under the site lock, right before the import. A removal or
   * source change that is committed while the body is being read or a packet is
   * queued therefore cannot leave a session behind after its wipe.
   */
  isSourceStillAuthorized?: () => boolean
}

/** The session of a partition, as the app itself resolves it. */
function defaultResolveSession(partition: string): Session {
  return electronSession.fromPartition(partition)
}

/** The answer to the extension's question "which sites should I push?". */
export interface SiteSessionBridgeList {
  protocolVersion: number
  configVersion: number
  targets: SiteSessionBridgeTarget[]
}

/**
 * One round of packets from the extension.
 *
 * The extension pushes one packet per site, and the sites of a round do not
 * change while it pushes them: the target list is built once for the round
 * and shared by its packets, so a round with N sites reads the list once
 * instead of N times.
 *
 * The round has no lifetime of its own: the site list request opens the next
 * one, and the packets of a round arrive right after it.
 */
export interface SiteSessionRound extends SiteSessionRoundMetadata {
  /** The sites of the round: one partition and one cookie set per site. */
  readonly targets: SiteSessionTargetRow[]
  /** Handles one packet of the round. */
  accept(
    packet: CookiePacket,
    options?: { isSourceStillAuthorized?: () => boolean }
  ): Promise<SiteSessionPacketOutcome>
}

/**
 * Opens a round of packets.
 *
 * The caller that serves a round — the HTTP bridge — keeps the round and
 * hands it to every packet of the round. The stdio path handles one packet
 * at a time, so it has nothing to share and opens no round.
 */
export async function openSiteSessionRound(
  environment?: SiteSessionImportEnvironment
): Promise<SiteSessionRound> {
  const config = environment?.config ?? getSiteSessionConfig()
  const loadTargets = environment?.loadTargets ?? buildSiteSessionTargets
  const resolveSession = environment?.resolveSession ?? defaultResolveSession

  const [targets, state] = await Promise.all([loadTargets(), config.read()])
  const round: SiteSessionRoundMetadata = {
    configVersion: state.configVersion,
    openedAt: Date.now(),
    targetsFingerprint: siteSessionTargetsFingerprint(targets)
  }

  return {
    ...round,
    targets,
    accept: (packet, options) =>
      acceptSiteSessionPacket(packet, {
        config,
        loadTargets,
        resolveSession,
        targets,
        // The same object is shared by every packet of the round, so its
        // short-lived catalogue cache works across the burst.
        round,
        ...(options?.isSourceStillAuthorized
          ? { isSourceStillAuthorized: options.isSourceStillAuthorized }
          : {})
      })
  }
}

/**
 * The sites whose session may be taken from Chrome right now.
 *
 * The round that is given brings the target list with it: the extension is
 * told about the sites of the round and pushes a packet for every one of
 * them, so the list is read once for the whole round.
 */
export async function listEnabledSiteSessionTargets(
  round?: SiteSessionRound
): Promise<SiteSessionBridgeList> {
  const config = getSiteSessionConfig()
  const [state, targets] = await Promise.all([
    config.read(),
    round ? Promise.resolve(round.targets) : buildSiteSessionTargets()
  ])

  const enabledTargets = targets
    .filter((target) => state.targets[target.siteId]?.enabled === true)
    .map((target) => ({
      siteId: target.siteId,
      label:
        target.kind === 'google'
          ? 'Google'
          : AI_REGISTRY[target.siteId]?.displayName ||
            AI_REGISTRY[target.siteId]?.name ||
            target.hostname,
      cookieDomains: [...target.cookieDomains],
      origins: [...target.origins],
      storageKeys: [...getSiteSessionStorageKeys(target.siteId)]
    }))

  return {
    protocolVersion: SITE_SESSION_PROTOCOL_VERSION,
    configVersion: state.configVersion,
    targets: enabledTargets
  }
}

/**
 * Whether the app holds local cookie data for this site.
 *
 * This is deliberately weaker than "the user is signed in". A partition can
 * hold an old, expired or analytics-only cookie and still be signed out, and
 * a site whose sign-in lives in localStorage can be signed in with no auth
 * cookie at all. The answer is only used to tell "some local data exists" from
 * "there is nothing at all".
 *
 * A partition that was never used holds no data, and asking Electron for it
 * would create it: a user who never opened a platform should not get an empty
 * `persist:ai_*` folder for it. The check is skipped for such a partition.
 *
 * The session is resolved by the caller so that a caller which works on a
 * state of its own reads the session it knows about.
 */
export async function hasLocalCookieDataForTarget(
  target: SiteSessionTargetRow,
  resolveSession: (partition: string) => Session = defaultResolveSession
): Promise<boolean> {
  if (!(await partitionExistsOnDisk(target.partition))) return false

  const targetSession = resolveSession(target.partition)
  const cookies = await targetSession.cookies.get({}).catch(() => [])
  return cookies.some((cookie) => {
    const cookieHost = (cookie.domain ?? '').replace(/^\.+/, '').toLowerCase()
    if (!cookieHost) return false
    return target.cookieDomains.some((allowed) => {
      const allowedHost = allowed.replace(/^\.+/, '').toLowerCase()
      if (!allowedHost) return false
      return cookieHost === allowedHost || cookieHost.endsWith(`.${allowedHost}`)
    })
  })
}

/**
 * Handles one packet from the extension.
 *
 * The packet is refused whole unless it belongs to a site that is switched on
 * and every cookie in it belongs to that site. A refused packet writes
 * nothing and changes nothing.
 *
 * The switch is read twice: once for the routing, and once more right
 * before the import. The second read is what makes the race small: a packet
 * that arrives after the user turned the site off is refused, and only an
 * import that is already running can still finish after the wipe.
 *
 * The whole handling runs under the lock of the site, so that a switch that
 * is turned off while the packet is on its way waits for the import and
 * wipes afterwards: the session the user cancelled cannot come back.
 *
 * A packet that reports no cookies — or no permission — is not a failure: it
 * only records what the extension saw. The session the user may already have
 * inside the app is left alone.
 */
export async function acceptSiteSessionPacket(
  packet: CookiePacket,
  environment?: SiteSessionImportEnvironment
): Promise<SiteSessionPacketOutcome> {
  const outcome = await withSiteSessionLock(packet.targetId, () =>
    handleSiteSessionPacket(packet, environment)
  )

  if (outcome.accepted) {
    // The import changed what the settings row shows, so the list that is
    // kept is dropped before the fresh one is sent.
    invalidateSiteSessionListCache()

    // The renderer has to learn that an import happened: without the event the
    // row keeps the state it had and the feature looks like it did nothing.
    await broadcastSiteSessionsChanged()
  }

  return outcome
}

/** The handling of one packet, under the lock of its site. */
async function handleSiteSessionPacket(
  packet: CookiePacket,
  environment?: SiteSessionImportEnvironment
): Promise<SiteSessionPacketOutcome> {
  const config = environment?.config ?? getSiteSessionConfig()
  const loadTargets = environment?.loadTargets ?? buildSiteSessionTargets
  const resolveSession = environment?.resolveSession ?? defaultResolveSession

  // The targets are built first and the switch state is read afterwards: the
  // snapshot has to be as late as possible, because the router asks the
  // question "is this site switched on?" synchronously. The targets of a
  // round are the ones the round was opened with: they do not have to be
  // built again for every packet of the round.
  const targets = environment?.targets ?? (await loadTargets())
  const state = await config.read()

  // A round carries the configuration version it was opened for. A packet that
  // arrives after the user changed the switches or the target list belongs to
  // an obsolete catalogue, even when its target still exists.
  const round = environment?.round
  if (round && (await isRoundObsolete(round, loadTargets, state.configVersion))) {
    return { accepted: false, reason: 'stale_round' }
  }

  const enabledSiteIds = new Set(
    Object.entries(state.targets)
      .filter(([, targetState]) => targetState.enabled)
      .map(([siteId]) => siteId)
  )

  const routed = routeCookiePacket(packet, targets, (siteId) => enabledSiteIds.has(siteId))
  if (!routed.ok) {
    Logger.warn(`[SiteSessionBridge] Refused a packet: ${routed.reason}.`)
    return { accepted: false, reason: routed.reason }
  }

  const { target } = routed

  // A site whose rollback failed holds a session the app cannot vouch for. No
  // packet may touch it until the user clears it or switches the site on
  // again; switching the site on is the explicit recovery path.
  // An unreadable marker is treated as quarantine: failing open would let an
  // unverified session be overwritten exactly when the durable guard broke.
  if (await isSiteSessionQuarantined(target, state)) {
    Logger.warn(
      `[SiteSessionBridge] Refused a packet: the session of "${target.siteId}" is quarantined.`
    )
    return { accepted: false, reason: 'session_unverified' }
  }

  if (packet.status !== 'ok') {
    // Product decision: the import is a one-way transfer, not a live mirror.
    // A browser with no cookies for the site is not proof that the user wants
    // to be signed out of QuizLab: the app cannot tell an imported cookie from
    // one the user typed in. The existing session is therefore kept, and the
    // row reports the state of the browser without touching the partition.
    // Sign-out synchronisation would need an opt-in and per-cookie provenance.
    const result = packet.status === 'permission_missing' ? 'permission_missing' : 'no_cookies'
    await recordResult(config, target.siteId, result)
    return { accepted: true, importSucceeded: false, retryable: false }
  }

  // The switch is read once more right before the import: the user may have
  // turned the site off while the packet was on its way, and a session that
  // is written after that would outlive the wipe that follows the switch.
  if (!(await isStillEnabled(config, target.siteId))) {
    Logger.warn(`[SiteSessionBridge] Refused a packet: the switch of "${target.siteId}" is off.`)
    return { accepted: false, reason: 'target_disabled' }
  }

  // The source may have been removed or switched while the body was read or the
  // packet waited for the lock. This check runs inside the lock, so a wipe that
  // follows the switch or the removal cannot be undone by this import.
  if (environment?.isSourceStillAuthorized && !environment.isSourceStillAuthorized()) {
    Logger.warn('[SiteSessionBridge] Refused a packet: the source profile changed.')
    return { accepted: false, reason: 'source_changed' }
  }

  const targetSession = resolveSession(target.partition)
  // The donor is authoritative for identity cookies, never for the page's own
  // layout state: importing ChatGPT's sidebar cookie re-opens a panel the user
  // closed inside the app on every sync.
  const preserveCookieNames = getSiteUiStateCookieNames(target.siteId)
  const {
    imported,
    failed,
    rolledBack: isRolledBack,
    rollbackFailed: hasRollbackFailed,
    flushFailed: hasFlushFailed,
    staleCookiesKept,
    identitySetChanged: hasIdentitySetChanged
  } = await importExternalCookies(
    targetSession,
    packet.cookies.map(toImporterCookie),
    target.cookieDomains,
    { rollbackOnPartialFailure: true, preserveCookieNames }
  )

  // An import that wrote nothing is a failure the user has to see: without a
  // reason code the row would show the outcome without saying what went wrong,
  // and `lastError` would stay empty. A failed rollback gets its own code so
  // the partition is treated as unverified rather than merely "not imported".
  const hasWrittenSomething = imported > 0 && failed === 0 && !hasFlushFailed

  // The cookie import is the primary path. A site whose sign-in lives in
  // localStorage also gets its allowlisted entries written into the partition
  // after the cookies are in place, so the hidden storage window loads the same
  // session context. The keys are filtered against the target's allowlist
  // again here: the packet parser bounds the data, but the site decides which
  // keys are its own.
  let hasStorageFailed = false
  let hasStorageRollbackFailed = false
  let isStorageUncertain = false
  let storageWritten = 0
  const storageEntries = packet.storage?.local ?? []
  const isStorageEligible =
    !hasRollbackFailed && !hasFlushFailed && failed === 0 && storageEntries.length > 0
  if (isStorageEligible) {
    const allowed = storageEntries.filter((entry) =>
      isAllowedSiteSessionStorageKey(target.siteId, entry.key)
    )
    if (allowed.length !== storageEntries.length) {
      Logger.warn(
        `[SiteSessionBridge] Dropped ${storageEntries.length - allowed.length} ` +
          `storage entr${storageEntries.length - allowed.length === 1 ? 'y' : 'ies'} ` +
          `from the packet of "${target.siteId}".`
      )
    }
    if (allowed.length === 0) {
      hasStorageFailed = true
    } else {
      const storageResult = await importSiteSessionStorage(
        target.partition,
        target.origins[0] ?? '',
        allowed
      )
      storageWritten = storageResult.written
      hasStorageFailed = storageResult.failed > 0 || storageResult.error !== undefined
      hasStorageRollbackFailed = storageResult.rollbackFailed === true
      isStorageUncertain = storageResult.uncertain === true
    }
  }

  // Cookies written into a partition do not change the page that is already
  // loaded there. Only the Google group is reloaded: it is the one site whose
  // sign-in is handed to the external browser and whose apps share a partition,
  // so a view can sit signed out while the cookies arrive. Other providers have
  // their own per-conversation cookies (ChatGPT's `conv_key_*`), whose changing
  // identities would turn this into a reload per push. A storage import is the
  // other case where the loaded page has to be refreshed: its localStorage was
  // written by a hidden window, not by the visible one.
  if (
    (hasWrittenSomething && hasIdentitySetChanged === true && target.kind === 'google') ||
    storageWritten > 0
  ) {
    refreshSiteSessionViews(target.partition)
  }
  const hasImportSucceeded = hasWrittenSomething || storageWritten > 0
  let error = 'import_failed'
  if (hasRollbackFailed) error = 'session_restore_failed'
  else if (hasFlushFailed) error = 'flush_failed'
  else if (hasStorageRollbackFailed) error = 'storage_restore_failed'
  else if (isStorageUncertain) error = 'storage_result_unknown'
  else if (hasStorageFailed) error = 'storage_import_failed'

  if (hasRollbackFailed) {
    await quarantineSiteAfterFailedRollback(config, target, targets, targetSession, error)
    await recordResult(config, target.siteId, 'failed', error)
  } else {
    await recordResult(
      config,
      target.siteId,
      hasImportSucceeded ? 'imported' : 'failed',
      hasImportSucceeded && !hasStorageFailed && !isStorageUncertain && !hasStorageRollbackFailed
        ? undefined
        : error
    )
  }

  return {
    accepted: true,
    imported,
    failed,
    importSucceeded: hasImportSucceeded,
    rolledBack: isRolledBack === true,
    rollbackFailed: hasRollbackFailed === true,
    retryable: !hasRollbackFailed && !hasWrittenSomething,
    ...(staleCookiesKept !== undefined ? { staleCookiesKept } : {}),
    ...(storageEntries.length > 0
      ? {
          storageWritten,
          storageFailed: hasStorageFailed,
          storageUncertain: isStorageUncertain,
          storageRollbackFailed: hasStorageRollbackFailed
        }
      : {})
  }
}

/**
 * Whether the site is still switched on.
 *
 * The state is read from the disk again: the file is the truth, and a switch
 * that was turned in the meantime has to be seen before a cookie is written.
 */
async function isStillEnabled(
  config: Pick<SiteSessionConfig, 'read'>,
  siteId: string
): Promise<boolean> {
  const state = await config.read()
  return state.targets[siteId]?.enabled === true
}

/**
 * The reason code a packet that does not fit into the bridge is recorded with.
 *
 * The code is a plain string: the renderer shows the code of the `lastError`
 * through the `ws_error_*` keys, and the key of this one comes with the
 * translation of the code.
 */
export const PACKET_TOO_LARGE = 'packet_too_large'

/**
 * Records that the packet of a site did not fit into the bridge.
 *
 * Nothing was imported: the packet was larger than the bridge reads, so it
 * could not even be looked at. The row of the site says so instead of showing
 * the outcome of an earlier import, and the renderer hears about it because
 * the row of the site changed.
 */
export async function recordOversizedSiteSessionPacket(siteId: string): Promise<void> {
  const knownTarget = (await buildSiteSessionTargets()).some((target) => target.siteId === siteId)
  if (!knownTarget) return

  let didRecord = false
  await withSiteSessionLock(siteId, async () => {
    const config = getSiteSessionConfig()
    const state = await config.read()
    if (state.targets[siteId]?.enabled !== true) return
    await recordResult(config, siteId, 'failed', PACKET_TOO_LARGE)
    didRecord = true
  })
  if (!didRecord) return

  invalidateSiteSessionListCache()
  await broadcastSiteSessionsChanged()
}

/**
 * Records the outcome of an import.
 *
 * A state file that cannot be written must not take the bridge down with it:
 * the import itself already happened, and the row in the settings shows the
 * outcome of the *last* import, not a promise about the next one.
 */
async function recordResult(
  config: Pick<SiteSessionConfig, 'recordResult'>,
  siteId: string,
  result: 'imported' | 'no_cookies' | 'permission_missing' | 'failed',
  error?: string
): Promise<void> {
  try {
    await config.recordResult(siteId, result, error)
  } catch (writeError) {
    Logger.warn(
      `[SiteSessionBridge] The result of "${siteId}" could not be recorded: ` +
        `${writeError instanceof Error ? writeError.message : String(writeError)}`
    )
  }
}
