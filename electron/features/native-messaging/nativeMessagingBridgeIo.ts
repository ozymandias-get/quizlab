import crypto from 'crypto'
import type { IncomingMessage, ServerResponse } from 'http'

import { Logger } from '../../core/logger.js'

/**
 * Small HTTP/signature primitives shared by the native-messaging bridge and the
 * selector routes. Kept free of Electron imports so a route module can use them
 * without pulling the app environment into its tests.
 */
export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  // A request is answered at most once: an early 413, a timeout and a late
  // exception all race, and writing twice would corrupt the response stream.
  if (res.headersSent || res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** Whether a signature digest matches the value the extension sent. */
export function doesSignatureMatch(expected: string, signature: string | undefined): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false
  return crypto.timingSafeEqual(
    Buffer.from(expected.toLowerCase()),
    Buffer.from(signature.toLowerCase())
  )
}

/** Whether a signature matches the payload it is supposed to cover. */
function isValidSignature(payload: string, signature: string | undefined, secret: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex')
  return doesSignatureMatch(expected, signature)
}

/**
 * Verifies the request signature or answers 401.
 *
 * Every signed bridge route reads the same header and refuses with the same
 * status; keeping that in one place means a route cannot forget the header or
 * answer with a different body. `logMessage` names the route in the warning.
 */
function requireValidSignature(
  req: IncomingMessage,
  res: ServerResponse,
  secret: string,
  payload: string,
  logMessage: string
): boolean {
  const signature = req.headers['x-hmac-signature' as never] as string | undefined
  if (isValidSignature(payload, signature, secret)) return true
  Logger.warn(logMessage)
  sendJson(res, 401, { error: 'Invalid signature' })
  return false
}

/**
 * Verifies the request signature against the bridge manager's pairing secret.
 *
 * The secret is read from the manager here, so no route re-declares the
 * manager's `_sharedSecret` field just to sign a payload. The refusal is the
 * one {@link requireValidSignature} writes.
 */
export function requireManagerSignature(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown,
  payload: string,
  logMessage: string
): boolean {
  const secret = (manager as unknown as { _sharedSecret: string })._sharedSecret
  return requireValidSignature(req, res, secret, payload, logMessage)
}
