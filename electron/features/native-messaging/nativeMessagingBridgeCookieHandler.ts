import crypto from 'crypto'
import type { IncomingMessage, ServerResponse } from 'http'

import { Logger } from '../../core/logger.js'
import {
  PACKET_TOO_LARGE,
  parseSiteSessionPacket,
  recordOversizedSiteSessionPacket,
  type SiteSessionRound
} from '../web-session/siteSessionBridge.js'
import {
  markExtensionPaired,
  markExtensionSeen,
  matchesSignature,
  recordProtocolVersion,
  rejectRevokedProfile,
  type RequestProfile,
  sendJson
} from './nativeMessagingBridgeRequestContext.js'
import { MAX_COOKIE_BODY_SIZE, MAX_COOKIE_READ_SIZE } from './nativeMessagingTypes.js'

/**
 * The status a packet that does not fit into the bridge is answered with.
 *
 * The status tells the extension that the packet was too large: a broken
 * connection would look like a network that is down, and the extension would
 * push the same packet again and again.
 */
const PACKET_TOO_LARGE_STATUS = 413

/**
 * The site a packet belongs to, read out of a body that is too large to parse.
 *
 * The site id is the first field of a packet, so it can be read out of the
 * beginning of the body even when the rest of it does not fit into the bridge.
 */
function readTargetId(body: string): string | null {
  const match = /"targetId"\s*:\s*"([^"]*)"/.exec(body)
  return match ? match[1] : null
}

export function handleCookiePost(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown,
  profile: RequestProfile,
  currentRound: (profileId: string) => Promise<SiteSessionRound>
): void {
  const profileId = profile.id
  if (!profileId) {
    sendJson(res, 400, { error: 'Missing profile id' })
    return
  }
  const mgr = manager as unknown as {
    _sharedSecret: string
    getSelectedProfileId?: () => string | null
    isSelectionChanging?: () => boolean
    isProfileRevoked?: (profileId: string) => boolean
  }
  const signature = req.headers['x-hmac-signature' as never] as string | undefined
  if (!signature) {
    Logger.warn('[NativeMessaging] Rejected cookie POST: missing HMAC signature')
    sendJson(res, 401, { error: 'Missing signature' })
    return
  }

  let bodySize = 0
  let oversized = false
  // A request is answered at most once: the early 413 and the `end` path can
  // both be reached when the body ends right at the read limit.
  let answered = false
  const chunks: Buffer[] = []
  // The signature covers the profile id and the whole body, so it is hashed
  // while the body comes in: a body that does not fit is never kept in memory
  // as a whole, and it is still signed. Only the bytes up to
  // `MAX_COOKIE_READ_SIZE` are ever hashed, see `stopReading` below.
  const digest = crypto.createHmac('sha256', mgr._sharedSecret)
  digest.update(`${profileId}\n`)

  /**
   * Answers a body the bridge will never read to its end.
   *
   * The rest of the upload is not read, hashed or kept: a body that is already
   * past every byte the bridge accepts can only be answered with 413, so
   * digesting the remaining bytes would cost CPU without changing the answer.
   * The signature of such a body cannot be verified any more, which is why
   * nothing is recorded for its site: an unverified body must not change app
   * state.
   */
  const stopReading = (): void => {
    if (answered) return
    answered = true
    chunks.length = 0
    Logger.warn('[NativeMessaging] Dropped a cookie payload that is too large to read')
    res.writeHead(PACKET_TOO_LARGE_STATUS, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: PACKET_TOO_LARGE }), () => {
      // End the socket instead of destroying it: a destroy while the client is
      // still writing resets the connection, and a reset can lose the 413 that
      // tells the extension not to push this packet again. Ending it is a
      // graceful FIN, so the answer is read first.
      req.socket?.end()
    })
  }

  req.on('data', (chunk: Buffer) => {
    // Once the answer is out nothing else is read from this body.
    if (answered) return
    // The chunk does not fit into what is left of the read budget: the body is
    // bigger than anything this bridge will ever look at, so it is answered
    // now. A single huge chunk is not hashed either, only the chunks before it
    // were.
    if (chunk.length > MAX_COOKIE_READ_SIZE - bodySize) {
      stopReading()
      return
    }
    const remaining = Math.max(0, MAX_COOKIE_BODY_SIZE - bodySize)
    if (remaining > 0) {
      // Copy instead of keeping a view: a view of a large chunk pins the whole
      // chunk even when only its first bytes are kept.
      chunks.push(remaining >= chunk.length ? chunk : Buffer.from(chunk.subarray(0, remaining)))
    }
    bodySize += chunk.length
    if (bodySize > MAX_COOKIE_BODY_SIZE) oversized = true
    digest.update(chunk)
  })

  // A client that hangs up mid-upload is not a failure of the bridge, and an
  // unhandled `error` on the request would be thrown as an uncaught exception.
  req.on('error', (error: Error) => {
    answered = true
    chunks.length = 0
    Logger.warn(`[NativeMessaging] A cookie upload was cut off: ${error.message}`)
  })

  // The response can fail when the client is already gone. The answer is lost
  // either way, and the request cleans itself up in its own handlers.
  res.on('error', () => undefined)

  req.on('end', async () => {
    try {
      if (answered) return
      if (!matchesSignature(digest.digest('hex'), signature)) {
        Logger.warn('[NativeMessaging] Rejected cookie POST: invalid HMAC signature')
        sendJson(res, 401, { error: 'Invalid signature' })
        return
      }
      // A removed profile holds the same shared secret as every other one, so
      // its valid signature is not enough: the tombstone is checked before the
      // profile can register itself again.
      if (rejectRevokedProfile(manager, profile, res)) return
      // The signature covers the whole body, so the profile may be registered
      // only after this point.
      markExtensionSeen(manager, profile)
      recordProtocolVersion(manager, req, profileId)
      await markExtensionPaired(manager, profile)

      // Another profile may still have packets in flight when the user
      // switches the source. They carry a valid signature, but they are no
      // longer the session the user asked for.
      const selectedProfileId = mgr.getSelectedProfileId?.() ?? null
      if (!selectedProfileId) {
        // No source has been committed. The first pairing writes it, and that
        // write may have failed; without it the app cannot tell this packet
        // from one of another Chrome profile. Refusing is the only safe answer:
        // the next request retries the selection write.
        Logger.warn('[NativeMessaging] Refused a packet while no profile is selected')
        sendJson(res, 409, { error: 'selection_unavailable', retryable: true })
        return
      }
      if (selectedProfileId !== profileId) {
        Logger.warn('[NativeMessaging] Refused a packet from a profile that is not selected')
        sendJson(res, 403, { error: 'not_selected', retryable: false })
        return
      }
      if (mgr.isSelectionChanging?.()) {
        // The app is wiping the previous source's sessions. Accepting a packet
        // now would race the wipe, so the extension retries on its next poll.
        sendJson(res, 409, { error: 'selection_changing', retryable: true })
        return
      }

      if (oversized) {
        // The packet is bigger than the bridge reads, so it can never be
        // imported. The extension is told so instead of seeing a broken
        // connection: a broken connection looks like a network that is down,
        // and the extension would push the same packet again and again.
        Logger.warn('[NativeMessaging] Rejected an oversized cookie payload')
        const siteId = readTargetId(Buffer.concat(chunks).toString('utf8'))
        if (siteId) {
          await recordOversizedSiteSessionPacket(siteId)
        }
        sendJson(res, PACKET_TOO_LARGE_STATUS, { error: PACKET_TOO_LARGE })
        return
      }

      const body = Buffer.concat(chunks).toString('utf8')
      const packet = parseSiteSessionPacket(body)
      if (!packet) {
        Logger.warn('[NativeMessaging] Rejected cookie POST: malformed packet')
        sendJson(res, 400, { error: 'Malformed packet' })
        return
      }

      const outcome = await (
        await currentRound(profileId)
      ).accept(packet, {
        // Re-checked under the site lock: a removal or switch that begins after
        // the checks above but before the import has to win.
        isSourceStillAuthorized: () =>
          mgr.isProfileRevoked?.(profileId) !== true &&
          mgr.getSelectedProfileId?.() === profileId &&
          mgr.isSelectionChanging?.() !== true
      })
      if (!outcome.accepted) {
        Logger.warn(`[NativeMessaging] Refused a cookie packet: ${outcome.reason}`)
        // A round the app has already replaced, a running wipe and a source
        // that changed under the packet are retryable; after the retry the
        // extension sees the new source or the revocation and stops.
        const retryable = outcome.reason === 'stale_round' || outcome.reason === 'source_changed'
        sendJson(res, outcome.reason === 'domain_mismatch' ? 400 : retryable ? 409 : 403, {
          error: outcome.reason,
          retryable
        })
        return
      }

      // `accepted` and `success` answer different questions: the packet passed
      // the routing checks versus the session was really written. The old
      // field is kept for the extension, but it now tells the truth about the
      // import instead of about the envelope.
      const importSucceeded = outcome.importSucceeded ?? true
      sendJson(res, 200, {
        success: importSucceeded,
        accepted: true,
        importSucceeded,
        rolledBack: outcome.rolledBack === true,
        rollbackFailed: outcome.rollbackFailed === true,
        retryable: outcome.retryable === true,
        imported: outcome.imported ?? 0,
        failed: outcome.failed ?? 0,
        ...(outcome.staleCookiesKept !== undefined
          ? { staleCookiesKept: outcome.staleCookiesKept }
          : {}),
        ...(outcome.storageWritten !== undefined ? { storageWritten: outcome.storageWritten } : {}),
        ...(outcome.storageFailed !== undefined ? { storageFailed: outcome.storageFailed } : {}),
        ...(outcome.storageUncertain !== undefined
          ? { storageUncertain: outcome.storageUncertain }
          : {}),
        ...(outcome.storageRollbackFailed !== undefined
          ? { storageRollbackFailed: outcome.storageRollbackFailed }
          : {})
      })
    } catch (error) {
      Logger.error('[NativeMessaging] Failed to handle the cookie packet:', error)
      sendJson(res, 500, { error: 'Internal error' })
    }
  })
}
