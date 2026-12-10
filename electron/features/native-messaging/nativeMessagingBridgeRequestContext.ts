import type { IncomingMessage, ServerResponse } from 'http'

import type { QuizlabEnvironment } from '../../../shared/constants/extensionRelease.js'
import {
  PROFILE_NAME_PATH,
  PROFILE_REPAIR_PATH,
  PROFILE_REVOKED_ERROR
} from '../../../shared/constants/siteSessionProtocol.js'
import { DEV_SERVER_ORIGIN } from '../../app/window/environment.js'
import { Logger } from '../../core/logger.js'
import { sendJson } from './nativeMessagingBridgeIo.js'
import type { BridgeOriginPolicy } from './nativeMessagingOrigin.js'
import { isProfileId, normalizeProfileName } from './nativeMessagingProfiles.js'

export { doesSignatureMatch, requireManagerSignature, sendJson } from './nativeMessagingBridgeIo.js'

/** The headers that identify the Chrome profile an extension instance runs in. */
export const PROFILE_ID_HEADER = 'x-quizlab-profile-id'
export const PROFILE_NAME_HEADER = 'x-quizlab-profile-name'

/**
 * The header an extension uses to name its own build.
 *
 * The port range and the pinned origin already separate the builds. This header
 * is a third, independent check: a request that says it comes from the other
 * environment is refused even if the origin check were ever misconfigured. An
 * extension that predates the header sends none, which stays acceptable for the
 * release build.
 */
export const ENVIRONMENT_HEADER = 'x-quizlab-environment'

export function getOriginPolicy(manager: unknown): BridgeOriginPolicy {
  const environment = readManagerEnvironment(manager)
  const isDevEnvironment = environment === 'dev'
  return {
    expectedExtensionOrigin: (manager as unknown as { _expectedExtensionOrigin: string | null })
      ._expectedExtensionOrigin,
    // The Vite origin is only needed while the renderer runs from the dev
    // server, and it stays the exact configured origin: "any localhost port"
    // is never allowed.
    allowedDevOrigins: isDevEnvironment && DEV_SERVER_ORIGIN ? [DEV_SERVER_ORIGIN] : [],
    isDev: isDevEnvironment
  }
}

/**
 * Which app this bridge belongs to.
 *
 * The manager resolves it from the process. A test double that does not carry
 * the field is the release bridge, which keeps the pinned-origin behaviour.
 */
export function readManagerEnvironment(manager: unknown): QuizlabEnvironment {
  const value = (manager as unknown as { _environment?: unknown })._environment
  if (value === 'dev') return 'dev'
  return 'prod'
}

/** The build the extension says it is, or null when it says nothing. */
export function readDeclaredEnvironment(req: IncomingMessage): string | null {
  const raw = req.headers[ENVIRONMENT_HEADER as never]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return normalized || null
}

export function rejectDisallowedOrigin(res: ServerResponse, origin: string | undefined): void {
  Logger.warn(`[NativeMessaging] Rejected request from disallowed origin: ${origin || '(none)'}`)
  res.writeHead(403, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: 'Forbidden' }))
}

/**
 * The protocol version the extension names in its requests.
 *
 * The header is the extension's own answer to "which protocol do you speak?".
 * A request without it comes from an extension that predates the handshake.
 */
function readProtocolVersion(header: string | string[] | undefined): number | null {
  const raw = Array.isArray(header) ? header[0] : header
  if (typeof raw !== 'string') return null
  const parsed = Number(raw.trim())
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return Math.floor(parsed)
}

export interface RequestProfile {
  id: string | undefined
  name: string
}

/**
 * The Chrome profile that made the request.
 *
 * The id is generated and persisted by the extension itself; Chrome gives each
 * profile its own `chrome.storage.local`, so two profiles never share one. The
 * name is display data the user typed in the popup and is URL-encoded because
 * it may contain Turkish characters.
 */
export function readRequestProfile(req: IncomingMessage): RequestProfile {
  const rawId = req.headers[PROFILE_ID_HEADER as never]
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId
  const id = isProfileId(idValue) ? idValue.trim() : undefined

  const rawName = req.headers[PROFILE_NAME_HEADER as never]
  const nameValue = Array.isArray(rawName) ? rawName[0] : rawName
  let name = ''
  if (typeof nameValue === 'string' && nameValue) {
    try {
      name = normalizeProfileName(decodeURIComponent(nameValue))
    } catch {
      name = ''
    }
  }
  return { id, name }
}

/**
 * What the extension signs.
 *
 * The profile id is part of the signed payload, so a captured request cannot
 * be relabelled as another profile without the pairing secret. This is not a
 * cryptographic identity between profiles: every paired copy holds the same
 * secret, which is why the selection check is enforced by the app.
 */
export function signingPayload(profileId: string, payload: string): string {
  return `${profileId}\n${payload}`
}

/**
 * Remembers the protocol version the extension reported.
 *
 * The manager holds it, so that the settings page can tell an extension that
 * is too old from one that is not there at all.
 */
export function recordProtocolVersion(
  manager: unknown,
  req: IncomingMessage,
  profileId: string | undefined
): void {
  const version = readProtocolVersion(req.headers['x-protocol-version' as never])
  if (version === null) return
  const mgr = manager as unknown as {
    _extensionProtocolVersion?: number | null
    recordExtensionProtocolVersion?: (id: string | undefined, value: number) => void
  }
  if (typeof mgr.recordExtensionProtocolVersion === 'function') {
    mgr.recordExtensionProtocolVersion(profileId, version)
    return
  }
  mgr._extensionProtocolVersion = version
}

/**
 * Remembers that the extension is talking to the app.
 *
 * A request from the paired extension's origin is the proof that the
 * extension is alive. The old heartbeat that posted cookies every minute is
 * gone — the extension pushes only when something changed — so without this
 * the app would keep saying "the extension is not connected" to an extension
 * that is running perfectly, and the row of an outdated extension would say
 * "not connected" instead of "reload the extension".
 */
function markExtensionSeen(manager: unknown, profile: RequestProfile): void {
  const mgr = manager as unknown as {
    markExtensionSeen(profileId?: string, profileName?: string): void
  }
  mgr.markExtensionSeen(profile.id, profile.name)
}

/**
 * Remembers liveness without proving the caller holds the pairing code.
 *
 * The Origin header alone is not authentication: a local process can forge it.
 * This helper may only update liveness, never create or persist a profile.
 */
export function markExtensionReachable(manager: unknown, profile: RequestProfile): void {
  const mgr = manager as unknown as {
    markExtensionReachable?(profileId?: string): void
  }
  mgr.markExtensionReachable?.(profile.id)
}

/** Remembers that the extension knows the pairing code. */
async function markExtensionPaired(manager: unknown, profile: RequestProfile): Promise<void> {
  const mgr = manager as unknown as {
    markExtensionPaired(profileId?: string): void | Promise<void>
  }
  await mgr.markExtensionPaired(profile.id)
}

/**
 * The signed-profile registration every bridge route runs once its signature
 * and revoked checks have passed, in this fixed order: liveness, protocol
 * version, then paired. The order is the contract — paired is the proof the
 * caller holds the pairing code, so it is recorded last, after the profile
 * may register itself. Routes with their own manager interface (the selector
 * bridge) keep their direct calls.
 */
export async function markSignedProfileSeen(
  manager: unknown,
  req: IncomingMessage,
  profile: RequestProfile
): Promise<void> {
  markExtensionSeen(manager, profile)
  recordProtocolVersion(manager, req, profile.id)
  await markExtensionPaired(manager, profile)
}

/** How often one revoked profile may write a warning to the log. */
const REVOKED_WARNING_INTERVAL_MS = 10 * 60 * 1000
const revokedWarningAt = new Map<string, number>()

/**
 * Refuses a signed request of a profile the user removed.
 *
 * This runs after the HMAC check, so the caller really is an extension copy
 * that holds the pairing code. It runs before any profile registration or
 * presence write, so a revoked id neither consumes a number nor becomes
 * connected again. An old extension that does not understand `profile_revoked`
 * keeps polling; the warning is throttled per profile so that retry loop cannot
 * fill the log.
 */
export function rejectRevokedProfile(
  manager: unknown,
  profile: RequestProfile,
  res: ServerResponse
): boolean {
  const mgr = manager as unknown as { isProfileRevoked?: (profileId?: string) => boolean }
  if (!profile.id || mgr.isProfileRevoked?.(profile.id) !== true) return false
  const now = Date.now()
  const lastWarned = revokedWarningAt.get(profile.id) ?? 0
  if (now - lastWarned >= REVOKED_WARNING_INTERVAL_MS) {
    revokedWarningAt.set(profile.id, now)
    Logger.warn('[NativeMessaging] Refused a request from a revoked Chrome profile')
  }
  sendJson(res, 403, { error: PROFILE_REVOKED_ERROR, retryable: false })
  return true
}

/** What a profile signs when it gives itself a custom name (or clears it). */
export function profileNameSigningPayload(profileId: string, body: string): string {
  return `${profileId}\n${PROFILE_NAME_PATH}\n${body}`
}

/** What a profile signs when it asks to be re-registered after a removal. */
export function profileRepairSigningPayload(
  profileId: string,
  challenge: string,
  body: string
): string {
  return `${profileId}\n${PROFILE_REPAIR_PATH}\n${challenge}\n${body}`
}

/** The largest body the small profile endpoints read. */
const MAX_PROFILE_BODY_SIZE = 16 * 1024

/**
 * Reads one small JSON body.
 *
 * The profile endpoints carry a name or a challenge, never a cookie packet, so
 * a tiny limit is enough. The answer is already written when the body does not
 * fit or the client goes away; the caller only has to stop.
 */
export function readSmallBody(
  req: IncomingMessage,
  res: ServerResponse
): Promise<{ body: string } | { failed: true }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let isSettled = false
    const finish = (value: { body: string } | { failed: true }) => {
      if (isSettled) return
      isSettled = true
      resolve(value)
    }
    req.on('data', (chunk: Buffer) => {
      if (isSettled) return
      size += chunk.length
      if (size > MAX_PROFILE_BODY_SIZE) {
        sendJson(res, 413, { error: 'packet_too_large' })
        req.socket?.end()
        finish({ failed: true })
        return
      }
      chunks.push(chunk)
    })
    req.on('aborted', () => finish({ failed: true }))
    req.on('error', () => finish({ failed: true }))
    req.on('end', () => {
      if (isSettled) return
      finish({ body: Buffer.concat(chunks).toString('utf8') })
    })
  })
}

/** The number and name the site list answers for the requesting profile. */
export function readProfileIdentity(
  manager: unknown,
  profile: RequestProfile
): { profileNumber: number | null; profileName: string | null } {
  const mgr = manager as unknown as {
    getProfileNumber?: (profileId: string) => number | null
    getProfileCustomName?: (profileId: string) => string | null
  }
  if (!profile.id) return { profileNumber: null, profileName: null }
  return {
    profileNumber: mgr.getProfileNumber?.(profile.id) ?? null,
    profileName: mgr.getProfileCustomName?.(profile.id) ?? null
  }
}

/** Exports the path constants, so the handler and the tests share one source. */
export { PROFILE_NAME_PATH, PROFILE_REPAIR_PATH, PROFILE_REVOKED_ERROR }

/**
 * Whether a signature matches a digest that was computed over a body.
 *
 * The digest is computed while the body comes in, so a body that is too large
 * to import can still be signed — the signature covers the whole body, not
 * only the part that was kept. A body past `MAX_COOKIE_READ_SIZE` is not read
 * to its end, so its signature is never checked and nothing is done with it.
 */
