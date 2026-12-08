import type { IncomingMessage, ServerResponse } from 'http'

import {
  SELECTOR_REQUEST_ID_HEADER,
  SELECTOR_TRANSFER_VERSION
} from '../../../shared/constants/selectorTransfer.js'
import { Logger } from '../../core/logger.js'
import {
  listEnabledSiteSessionTargets,
  openSiteSessionRound,
  SITE_SESSION_PROTOCOL_VERSION,
  type SiteSessionRound
} from '../web-session/siteSessionBridge.js'
import { handleCookiePost } from './nativeMessagingBridgeCookieHandler.js'
import {
  ENVIRONMENT_HEADER,
  getOriginPolicy,
  markExtensionPaired,
  markExtensionReachable,
  markExtensionSeen,
  PROFILE_ID_HEADER,
  PROFILE_NAME_HEADER,
  PROFILE_NAME_PATH,
  PROFILE_REPAIR_PATH,
  PROFILE_REVOKED_ERROR,
  profileNameSigningPayload,
  profileRepairSigningPayload,
  readDeclaredEnvironment,
  readManagerEnvironment,
  readProfileIdentity,
  readRequestProfile,
  readSmallBody,
  recordProtocolVersion,
  rejectDisallowedOrigin,
  rejectRevokedProfile,
  type RequestProfile,
  requireManagerSignature,
  sendJson,
  signingPayload
} from './nativeMessagingBridgeRequestContext.js'
import { isAllowedBridgeOrigin } from './nativeMessagingOrigin.js'
import { handleSelectorBridgeRequest } from './selectorBridge.js'

/** The payload the extension signs when it asks for the site list. */
const SITE_LIST_SIGNING_PAYLOAD = '/api/sites'

export function createBridgeRequestHandler(manager: unknown) {
  /**
   * One round per Chrome profile.
   *
   * Two profiles can ask for their site list at the same time. Each gets its
   * own round, so the packets of one profile are never accepted against the
   * target list that another profile opened.
   *
   * A round is opened once per profile even when two site-list requests
   * overlap: a second round opened while the packets of the first are still on
   * their way would replace the list they were prepared against.
   */
  const rounds = new Map<string, SiteSessionRound>()
  const roundOpenings = new Map<string, Promise<SiteSessionRound>>()

  function openRoundFor(profileId: string): Promise<SiteSessionRound> {
    const opening = roundOpenings.get(profileId)
    if (opening) return opening
    const next = openSiteSessionRound()
      .then((round) => {
        rounds.set(profileId, round)
        return round
      })
      .finally(() => {
        roundOpenings.delete(profileId)
      })
    roundOpenings.set(profileId, next)
    return next
  }

  /** The round of the packets that are on their way for this profile. */
  async function currentRound(profileId: string): Promise<SiteSessionRound> {
    const round = rounds.get(profileId)
    if (round) return round
    return openRoundFor(profileId)
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    const requestOrigin = req.headers.origin as string | undefined
    const originAllowed = isAllowedBridgeOrigin(requestOrigin, getOriginPolicy(manager))
    const profile = readRequestProfile(req)

    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    res.setHeader(
      'Access-Control-Allow-Headers',
      `Content-Type, x-hmac-signature, x-protocol-version, ${PROFILE_ID_HEADER}, ${PROFILE_NAME_HEADER}, ${ENVIRONMENT_HEADER}, ${SELECTOR_REQUEST_ID_HEADER}`
    )
    res.setHeader('Vary', 'Origin')
    if (originAllowed && requestOrigin) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin)
    }

    if (req.method === 'OPTIONS') {
      if (!originAllowed) {
        rejectDisallowedOrigin(res, requestOrigin)
        return
      }
      res.writeHead(204)
      res.end()
      return
    }

    if (!originAllowed) {
      rejectDisallowedOrigin(res, requestOrigin)
      return
    }

    // The extension names its build. A request that names the other environment
    // is not answered at all, even when the origin check above already passed:
    // the two builds are not interchangeable.
    const environment = readManagerEnvironment(manager)
    const declaredEnvironment = readDeclaredEnvironment(req)
    if (declaredEnvironment !== null && declaredEnvironment !== environment) {
      Logger.warn(
        `[NativeMessaging] Rejected a request of the "${declaredEnvironment}" extension on the "${environment}" bridge`
      )
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Forbidden' }))
      return
    }

    // The request passed the origin check, so something that can claim the
    // extension origin is alive. The Origin header is forgeable by a local
    // process, though, so this only touches liveness. A profile is registered
    // and persisted after the request proves it holds the pairing code.
    markExtensionReachable(manager, profile)

    // The profile-name and re-pair endpoints are small signed bodies of their
    // own. They run before the selector and cookie routes so those cannot read
    // their body first.
    if (req.url === PROFILE_NAME_PATH) {
      void handleProfileName(req, res, manager, profile)
      return
    }
    if (req.url === PROFILE_REPAIR_PATH) {
      void handleProfileRepair(req, res, manager, profile)
      return
    }

    // The magic selector transfer has its own endpoints, its own signature
    // payload and its own body limit. Routed before the cookie paths, so a pick
    // can never be read as a cookie packet.
    if (handleSelectorBridgeRequest(req, res, manager, profile)) return

    if (req.method === 'GET' && req.url === '/api/health') {
      const mgr = manager as unknown as {
        _extensionLastSeenAt: number
        instanceId: string
        isProfileRevoked?: (profileId?: string) => boolean
        issueRepairChallenge?: (profileId: string) => string | null
      }
      // The health answer carries no secret: the user pairs the extension by
      // pasting the code from the settings page into its popup. Both answers
      // share these fields; the revoked one adds its tombstone and nonce.
      const answerHealth = (extra?: Record<string, unknown>) =>
        sendJson(res, 200, {
          status: 'ok',
          timestamp: new Date().toISOString(),
          // Identifies this running bridge, so the extension can tell a restart
          // from the same bridge without seeing the secret itself.
          instanceId: mgr.instanceId,
          protocolVersion: SITE_SESSION_PROTOCOL_VERSION,
          // Additive feature advertisement: an extension that predates the
          // field ignores it, and a new extension disables the magic selector
          // against an app that does not name it instead of failing on a 404.
          capabilities: { selectors: SELECTOR_TRANSFER_VERSION },
          // The extension refuses a bridge of the other environment. The field
          // is additive: an extension that predates it ignores it, and the port
          // range and the pinned origin keep the two apps apart anyway.
          environment,
          ...extra
        })
      // A revoked profile may still find the bridge, but it must not become
      // connected or consume a number. The answer tells the extension why and
      // carries the one-time nonce an explicit re-pair has to sign.
      if (profile.id && mgr.isProfileRevoked?.(profile.id) === true) {
        const challenge = mgr.issueRepairChallenge?.(profile.id) ?? null
        answerHealth({ [PROFILE_REVOKED_ERROR]: true, repairChallenge: challenge })
        return
      }
      // The version is display-only (it tells an outdated extension from one
      // that is not installed), so the unsigned health probe may report it.
      // It cannot register a profile or change the selected source.
      recordProtocolVersion(manager, req, profile.id)
      mgr._extensionLastSeenAt = Date.now()
      Logger.info(`[NativeMessaging] Served bridge health check to origin: ${requestOrigin}`)
      answerHealth()
      return
    }

    if (req.method === 'GET' && req.url === '/api/sites') {
      if (!profile.id) {
        // An extension that predates profile identities still reaches this
        // endpoint. Refusing it with 400 would make the app show "not paired"
        // forever instead of "update the extension", and would make the
        // pairing dialog fail even though the code is correct.
        void handleLegacySiteListRequest(req, res, manager)
        return
      }
      void handleSiteListRequest(req, res, manager, profile, async () => {
        // The site list request opens the round: the packets that follow it
        // belong to it and share its target list. Overlapping requests of the
        // same profile share the opening instead of replacing each other.
        return openRoundFor(profile.id as string)
      })
      return
    }

    if (req.method === 'POST' && req.url === '/api/cookies') {
      if (!profile.id) {
        sendJson(res, 400, { error: 'Missing profile id' })
        return
      }
      handleCookiePost(req, res, manager, profile, currentRound)
      return
    }

    res.writeHead(404)
    res.end('Not found')
  }
}

/**
 * The list of sites the extension may read cookies for.
 *
 * The list is signed like the cookie packets are: the paired extension reads
 * its copy of the pairing code from `chrome.storage.local`, and every request
 * proves it holds that code.
 *
 * The signature is not the boundary that keeps a local process out. A local
 * process that can read the app's user data can read the same file, and one
 * that can impersonate the extension can sign perfectly. The signature only
 * raises the bar. The secret is deliberately not served over HTTP: an HTTP
 * endpoint that returns it can be called by any local process with a forged
 * Origin header.
 *
 * The real bound is the router: a packet is written only into a site that is
 * switched on, and every cookie in it has to belong to that site.
 */
async function handleSiteListRequest(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown,
  profile: RequestProfile,
  openRound: () => Promise<SiteSessionRound>
): Promise<void> {
  const mgr = manager as unknown as {
    getSelectedProfileId?: () => string | null
    getSelectionVersion?: () => number
  }
  const profileId = profile.id
  if (!profileId) {
    sendJson(res, 400, { error: 'Missing profile id' })
    return
  }
  if (
    !requireManagerSignature(
      req,
      res,
      manager,
      signingPayload(profileId, SITE_LIST_SIGNING_PAYLOAD),
      '[NativeMessaging] Rejected site list request: invalid signature'
    )
  ) {
    return
  }
  // A removed profile is refused before it can register itself again. This
  // runs after the signature check, so the caller proved that it holds the
  // pairing code; the answer is still final.
  if (rejectRevokedProfile(manager, profile, res)) return
  // Only now, with the pairing code proven, may the profile list change.
  markExtensionSeen(manager, profile)
  recordProtocolVersion(manager, req, profileId)
  await markExtensionPaired(manager, profile)
  const identity = readProfileIdentity(manager, profile)

  void openRound()
    .then((round) => listEnabledSiteSessionTargets(round))
    .then((list) => {
      // Every profile asks for the same list. The selection tells each one
      // whether it is the source the user picked; only that profile pushes.
      sendJson(res, 200, {
        ...list,
        selectedProfileId: mgr.getSelectedProfileId?.() ?? null,
        selectionVersion: mgr.getSelectionVersion?.() ?? 0,
        ...identity
      })
    })
    .catch((error: unknown) => {
      Logger.error('[NativeMessaging] Failed to list the site session targets:', error)
      sendJson(res, 500, { error: 'Internal error' })
    })
}

/**
 * The shared prelude of the two small profile endpoints.
 *
 * Only a POST that names its Chrome profile can reach a body. The refusal is
 * written here, so both endpoints answer a malformed request the same way.
 */
function readProfileEndpointTarget(
  req: IncomingMessage,
  res: ServerResponse,
  profile: RequestProfile
): string | null {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return null
  }
  const profileId = profile.id
  if (!profileId) {
    sendJson(res, 400, { error: 'Missing profile id' })
    return null
  }
  return profileId
}

/**
 * Reads the bounded JSON body of a small profile endpoint and returns one
 * string field.
 *
 * Writes the 400 answer itself and returns null when the body is not a JSON
 * object or the field is missing/not a string. The raw body is returned with
 * the value because the signature covers the body, not the parsed field.
 */
async function readProfileField(
  req: IncomingMessage,
  res: ServerResponse,
  field: string,
  options: { allowEmpty?: boolean } = {}
): Promise<{ body: string; value: string } | null> {
  const read = await readSmallBody(req, res)
  if ('failed' in read) return null
  const body = read.body

  let value: unknown
  try {
    const parsed = JSON.parse(body) as unknown
    if (!parsed || typeof parsed !== 'object') throw new Error('not an object')
    value = (parsed as Record<string, unknown>)[field]
  } catch {
    sendJson(res, 400, { error: 'invalid_payload' })
    return null
  }
  if (typeof value !== 'string' || (value.length === 0 && options.allowEmpty !== true)) {
    sendJson(res, 400, { error: 'invalid_payload' })
    return null
  }
  return { body, value }
}

/**
 * The shared prelude of the two small profile endpoints: the target check,
 * then the bounded body read.
 *
 * The order is the security contract and must not move: the method and the
 * profile id are validated before any body byte is read, and the body is read
 * before the caller checks the signature, because the signature covers the
 * raw body. Each refusal answer is written by the callees; the caller only
 * stops. A null result therefore means the response is already sent.
 */
async function readProfileEndpointField(
  req: IncomingMessage,
  res: ServerResponse,
  profile: RequestProfile,
  field: string,
  options?: { allowEmpty?: boolean }
): Promise<{ profileId: string; body: string; value: string } | null> {
  const profileId = readProfileEndpointTarget(req, res, profile)
  if (!profileId) return null
  const read = await readProfileField(req, res, field, options)
  if (!read) return null
  return { profileId, body: read.body, value: read.value }
}

/**
 * Gives the requesting profile a custom name, or clears it.
 *
 * The app is the only authority for names. The body and the profile id are
 * signed, and a heartbeat never posts here, so an old name in a request header
 * cannot overwrite a newer custom name. An empty name restores the automatic
 * numbered name.
 */
async function handleProfileName(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown,
  profile: RequestProfile
): Promise<void> {
  const read = await readProfileEndpointField(req, res, profile, 'name', { allowEmpty: true })
  if (!read) return
  const { profileId, body, value: name } = read

  const mgr = manager as unknown as {
    renameProfile(
      profileId: string,
      name: string | null
    ): Promise<'ok' | 'unknown_profile' | 'write_failed'>
  }
  if (
    !requireManagerSignature(
      req,
      res,
      manager,
      profileNameSigningPayload(profileId, body),
      '[NativeMessaging] Rejected profile name request: invalid signature'
    )
  ) {
    return
  }
  if (rejectRevokedProfile(manager, profile, res)) return

  // A signed request may be the first contact of a paired profile, so the
  // profile is registered before its name is written. The signature already
  // proved that the caller holds the pairing code.
  markExtensionSeen(manager, profile)
  recordProtocolVersion(manager, req, profileId)
  await markExtensionPaired(manager, profile)

  const outcome = await mgr.renameProfile(profileId, name)
  if (outcome !== 'ok') {
    sendJson(res, outcome === 'unknown_profile' ? 404 : 500, {
      error: outcome,
      retryable: outcome === 'write_failed'
    })
    return
  }
  const identity = readProfileIdentity(manager, profile)
  sendJson(res, 200, { success: true, ...identity })
}

/**
 * Re-registers a revoked profile after the user explicitly paired it again.
 *
 * The request signs the one-time challenge the health answer issued for this
 * revoked id. A normal heartbeat never calls this route, and an old signed
 * request does not contain the fresh nonce, so it cannot clear the tombstone.
 * The profile comes back as a new record with the next unused number.
 */
async function handleProfileRepair(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown,
  profile: RequestProfile
): Promise<void> {
  const read = await readProfileEndpointField(req, res, profile, 'challenge')
  if (!read) return
  const { profileId, body, value: challenge } = read

  const mgr = manager as unknown as {
    getSelectedProfileId?: () => string | null
    getSelectionVersion?: () => number
    repairProfile(
      profileId: string,
      challenge: string
    ): Promise<{ success: true; profileNumber: number } | { success: false; error: string }>
  }
  if (
    !requireManagerSignature(
      req,
      res,
      manager,
      profileRepairSigningPayload(profileId, challenge, body),
      '[NativeMessaging] Rejected profile repair request: invalid signature'
    )
  ) {
    return
  }

  const outcome = await mgr.repairProfile(profileId, challenge)
  if (!outcome.success) {
    if (outcome.error === 'invalid_challenge') {
      sendJson(res, 403, { error: 'invalid_challenge', retryable: true })
      return
    }
    if (outcome.error === 'unknown_profile') {
      sendJson(res, 403, { error: PROFILE_REVOKED_ERROR, retryable: false })
      return
    }
    sendJson(res, 500, { error: outcome.error, retryable: true })
    return
  }

  sendJson(res, 200, {
    success: true,
    profileNumber: outcome.profileNumber,
    profileName: null,
    selectedProfileId: mgr.getSelectedProfileId?.() ?? null,
    selectionVersion: mgr.getSelectionVersion?.() ?? 0
  })
}

/**
 * Answers an extension that predates profile ids.
 *
 * The signature is the old one (the path alone), and the answer deliberately
 * says protocol 1: an old extension reads that as "the app is too old for me"
 * and stops pushing instead of filling the bridge with packets that cannot
 * carry a profile id. The app has already recorded the version the extension
 * reported, so the settings row says "update the extension".
 */
async function handleLegacySiteListRequest(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown
): Promise<void> {
  if (
    !requireManagerSignature(
      req,
      res,
      manager,
      SITE_LIST_SIGNING_PAYLOAD,
      '[NativeMessaging] Rejected legacy site list request: invalid signature'
    )
  ) {
    return
  }
  markExtensionSeen(manager, { id: undefined, name: '' })
  recordProtocolVersion(manager, req, undefined)
  await markExtensionPaired(manager, { id: undefined, name: '' })

  void openSiteSessionRound()
    .then((round) => listEnabledSiteSessionTargets(round))
    .then((list) => {
      sendJson(res, 200, {
        ...list,
        protocolVersion: 1,
        selectedProfileId: null,
        selectionVersion: 0
      })
    })
    .catch((error: unknown) => {
      Logger.error('[NativeMessaging] Failed to list the targets for a legacy extension:', error)
      sendJson(res, 500, { error: 'Internal error' })
    })
}
