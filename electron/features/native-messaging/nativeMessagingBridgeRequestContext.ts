import crypto from 'crypto'
import type { IncomingMessage, ServerResponse } from 'http'

import type { QuizlabEnvironment } from '../../../shared/constants/extensionRelease.js'
import { DEV_SERVER_ORIGIN } from '../../app/window/environment.js'
import { Logger } from '../../core/logger.js'
import type { BridgeOriginPolicy } from './nativeMessagingOrigin.js'
import { isProfileId, normalizeProfileName } from './nativeMessagingProfiles.js'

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

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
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
export function markExtensionSeen(manager: unknown, profile: RequestProfile): void {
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
export async function markExtensionPaired(
  manager: unknown,
  profile: RequestProfile
): Promise<void> {
  const mgr = manager as unknown as {
    markExtensionPaired(profileId?: string): void | Promise<void>
  }
  await mgr.markExtensionPaired(profile.id)
}

/** Whether a signature matches the payload it is supposed to cover. */
export function isValidSignature(
  payload: string,
  signature: string | undefined,
  secret: string
): boolean {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex')
  return matchesSignature(expected, signature)
}

/**
 * Whether a signature matches a digest that was computed over a body.
 *
 * The digest is computed while the body comes in, so a body that is too large
 * to import can still be signed — the signature covers the whole body, not
 * only the part that was kept. A body past `MAX_COOKIE_READ_SIZE` is not read
 * to its end, so its signature is never checked and nothing is done with it.
 */
export function matchesSignature(expected: string, signature: string | undefined): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false
  return crypto.timingSafeEqual(
    Buffer.from(expected.toLowerCase()),
    Buffer.from(signature.toLowerCase())
  )
}
