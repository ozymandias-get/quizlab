/**
 * Replay protection for selector-transfer request ids.
 *
 * Deliberately narrow: a request id is remembered only after the signature
 * proved the caller holds the pairing code (the caller checks that first),
 * and only for an outcome that is deterministic (stored, refused,
 * malformed). A retryable refusal — a config write that lost its CAS race
 * or failed — is *not* remembered: nothing was committed, and the same pick
 * may be sent again.
 *
 * This module owns the two process-local maps; the transfer handler in
 * `selectorBridge.ts` is the only consumer.
 */
import crypto from 'crypto'

import {
  MAX_SELECTOR_REQUEST_IDS,
  SELECTOR_REQUEST_TTL_MS
} from '../../../shared/constants/selectorTransfer.js'

/** The request ids this bridge has answered deterministically. */
export interface ReplayAnswer {
  status: number
  body: unknown
}

interface ReplayEntry {
  at: number
  bodyHash: string
  answer: ReplayAnswer
}

interface InFlightEntry {
  bodyHash: string
  answer: Promise<ReplayAnswer>
}

const answeredRequests = new Map<string, ReplayEntry>()
const inFlightRequests = new Map<string, InFlightEntry>()

function pruneRequestIds(now: number): void {
  for (const [key, entry] of answeredRequests) {
    if (now - entry.at <= SELECTOR_REQUEST_TTL_MS) continue
    answeredRequests.delete(key)
  }
  // A long-running app must not grow this map without a bound.
  if (answeredRequests.size <= MAX_SELECTOR_REQUEST_IDS) return
  const ordered = [...answeredRequests.entries()].sort((left, right) => left[1].at - right[1].at)
  for (const [key] of ordered.slice(0, answeredRequests.size - MAX_SELECTOR_REQUEST_IDS)) {
    answeredRequests.delete(key)
  }
}

export function requestKey(profileId: string, requestId: string): string {
  return `${profileId}\n${requestId}`
}

/** A hash of the body, used only to tell a retry from a reused request id. */
export function bodyFingerprint(body: string): string {
  return crypto.createHash('sha256').update(body).digest('hex')
}

/**
 * The answer a retry has to get.
 *
 * `new` means the id is free. `conflict` means the same id arrived with a
 * different body: it is refused instead of replayed as if it were the original
 * pick.
 */
export function lookupReplay(
  key: string,
  hash: string,
  now: number
): { state: 'new' } | { state: 'conflict' } | { state: 'answer'; answer: Promise<ReplayAnswer> } {
  pruneRequestIds(now)
  const answered = answeredRequests.get(key)
  if (answered) {
    if (answered.bodyHash !== hash) return { state: 'conflict' }
    return { state: 'answer', answer: Promise.resolve(answered.answer) }
  }
  const inFlight = inFlightRequests.get(key)
  if (inFlight) {
    if (inFlight.bodyHash !== hash) return { state: 'conflict' }
    return { state: 'answer', answer: inFlight.answer }
  }
  return { state: 'new' }
}

export function beginRequest(
  key: string,
  hash: string
): {
  answer: Promise<ReplayAnswer>
  settle: (answer: ReplayAnswer, isDeterministic: boolean) => void
} {
  let resolve!: (answer: ReplayAnswer) => void
  const answer = new Promise<ReplayAnswer>((settle) => {
    resolve = settle
  })
  inFlightRequests.set(key, { bodyHash: hash, answer })
  const settle = (value: ReplayAnswer, isDeterministic: boolean) => {
    inFlightRequests.delete(key)
    if (isDeterministic) {
      const at = Date.now()
      answeredRequests.set(key, { at, bodyHash: hash, answer: value })
      pruneRequestIds(at)
    }
    resolve(value)
  }
  return { answer, settle }
}
