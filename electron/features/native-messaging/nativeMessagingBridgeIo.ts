import crypto from 'crypto'
import type { ServerResponse } from 'http'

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
export function matchesSignature(expected: string, signature: string | undefined): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false
  return crypto.timingSafeEqual(
    Buffer.from(expected.toLowerCase()),
    Buffer.from(signature.toLowerCase())
  )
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
