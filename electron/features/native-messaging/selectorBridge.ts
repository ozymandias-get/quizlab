/**
 * The two bridge routes of the magic selector transfer.
 *
 * They share the bridge's origin, environment, profile and HMAC rules but
 * nothing else with the cookie packets: the site catalogue is read from the
 * platform registry, the transfer has its own body limit, and a pick never
 * touches the cookie rounds or the session queue.
 *
 * Replay handling is deliberately narrow. A request id is remembered only after
 * the signature proved the caller holds the pairing code, and only for an
 * outcome that is deterministic (stored, refused, malformed). A retryable
 * refusal — a background load that timed out, a signed-out site, a verification
 * that found nothing — is *not* remembered: nothing was written, and the same
 * pick may be sent again once the page or the user's session is ready.
 */
import crypto from 'crypto'
import { BrowserWindow } from 'electron'
import type { IncomingMessage, ServerResponse } from 'http'

import type { SelectorSitesResponse } from '../../../shared/constants/selectorTransfer.js'
import {
  isSelectorRequestId,
  MAX_SELECTOR_BODY_SIZE,
  MAX_SELECTOR_READ_SIZE,
  MAX_SELECTOR_REQUEST_IDS,
  SELECTOR_REQUEST_ID_HEADER,
  SELECTOR_REQUEST_TTL_MS,
  SELECTOR_SITES_PATH,
  SELECTOR_TRANSFER_PATH,
  SELECTOR_TRANSFER_VERSION,
  selectorSitesSigningPayload,
  selectorTransferSigningPayload
} from '../../../shared/constants/selectorTransfer.js'
import { APP_CONFIG } from '../../app/constants.js'
import { Logger } from '../../core/logger.js'
import type { SelectorIngestResult, SelectorLiveView } from '../ai/selectorIngest.js'
import { findSelectorSiteMatch, type SelectorSiteTarget } from '../ai/selectorTargets.js'
import type { SelectorVerificationView } from '../ai/selectorVerificationView.js'

/** The success answer of a stored pick. */
const STATUS_PICK_TOO_LARGE = 413

let ingestFactory: ((signal: AbortSignal) => RequestIngest) | null = null

/** One bridge request's ingestion plus the temporary view it may have opened. */
interface RequestIngest {
  ingest: (raw: unknown, options?: { signal?: AbortSignal }) => Promise<SelectorIngestResult>
  release: () => Promise<void>
}

interface RequestProfile {
  id: string | undefined
  name: string
}

/** What the routes need from the bridge manager. */
interface SelectorBridgeManager {
  _sharedSecret: string
  markExtensionSeen?: (profileId?: string, profileName?: string) => void
  markExtensionPaired?: (profileId?: string) => void | Promise<void>
}

/** The request ids this bridge has answered deterministically. */
interface ReplayAnswer {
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

function requestKey(profileId: string, requestId: string): string {
  return `${profileId}\n${requestId}`
}

/** A hash of the body, used only to tell a retry from a reused request id. */
function bodyFingerprint(body: string): string {
  return crypto.createHash('sha256').update(body).digest('hex')
}

/**
 * The answer a retry has to get.
 *
 * `new` means the id is free. `conflict` means the same id arrived with a
 * different body: it is refused instead of replayed as if it were the original
 * pick.
 */
function lookupReplay(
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

function beginRequest(
  key: string,
  hash: string
): {
  answer: Promise<ReplayAnswer>
  settle: (answer: ReplayAnswer, deterministic: boolean) => void
} {
  let resolve!: (answer: ReplayAnswer) => void
  const answer = new Promise<ReplayAnswer>((settle) => {
    resolve = settle
  })
  inFlightRequests.set(key, { bodyHash: hash, answer })
  const settle = (value: ReplayAnswer, deterministic: boolean) => {
    inFlightRequests.delete(key)
    if (deterministic) {
      const at = Date.now()
      answeredRequests.set(key, { at, bodyHash: hash, answer: value })
      pruneRequestIds(at)
    }
    resolve(value)
  }
  return { answer, settle }
}

/** Whether a signature matches the payload it is supposed to cover. */
function isValidSignature(payload: string, signature: string | undefined, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex')
  return crypto.timingSafeEqual(
    Buffer.from(expected.toLowerCase()),
    Buffer.from(signature.toLowerCase())
  )
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  // A request is answered at most once: an early 413, a timeout and a late
  // exception all race, and writing twice would corrupt the response stream.
  if (res.headersSent || res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

/**
 * Turns a closed client connection into an abort for this request only.
 *
 * `res.close` after a normal `end` is completion, not a disconnect, so only a
 * response that has not finished writing aborts. The request socket can also
 * close before the body is complete; that is treated the same way.
 */
function watchClientDisconnect(
  req: IncomingMessage,
  res: ServerResponse,
  controller: AbortController
): () => void {
  const abort = () => {
    if (!controller.signal.aborted) controller.abort()
  }
  const onRequestAborted = () => abort()
  const onRequestClose = () => {
    if (!req.complete) abort()
  }
  const onResponseClose = () => {
    if (!res.writableEnded) abort()
  }

  req.once('aborted', onRequestAborted)
  req.once('close', onRequestClose)
  res.once('close', onResponseClose)

  return () => {
    req.removeListener('aborted', onRequestAborted)
    req.removeListener('close', onRequestClose)
    res.removeListener('close', onResponseClose)
  }
}

/** Reads a bounded JSON body and hands it back as a string. */
function readBoundedBody(
  req: IncomingMessage,
  res: ServerResponse
): Promise<{ body: string } | { tooLarge: true } | { aborted: true }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    let oversized = false

    const finish = (value: { body: string } | { tooLarge: true } | { aborted: true }) => {
      if (settled) return
      settled = true
      resolve(value)
    }

    req.on('data', (chunk: Buffer) => {
      if (settled) return
      if (chunk.length > MAX_SELECTOR_READ_SIZE - size) {
        // Nothing past the read budget is kept or hashed; the answer is final.
        oversized = true
        chunks.length = 0
        sendJson(res, STATUS_PICK_TOO_LARGE, { error: 'packet_too_large' })
        req.socket?.end()
        finish({ tooLarge: true })
        return
      }
      const remaining = Math.max(0, MAX_SELECTOR_BODY_SIZE - size)
      if (remaining > 0) {
        chunks.push(remaining >= chunk.length ? chunk : Buffer.from(chunk.subarray(0, remaining)))
      }
      size += chunk.length
    })
    req.on('aborted', () => finish({ aborted: true }))
    req.on('error', () => finish({ aborted: true }))
    req.on('end', () => {
      if (settled) return
      if (oversized || size > MAX_SELECTOR_BODY_SIZE) {
        sendJson(res, STATUS_PICK_TOO_LARGE, { error: 'packet_too_large' })
        finish({ tooLarge: true })
        return
      }
      finish({ body: Buffer.concat(chunks).toString('utf8') })
    })
  })
}

/** Announces the write, so the renderer drops its cached selectors at once. */
function broadcastConfigChanged(hostname: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) continue
    window.webContents.send(APP_CONFIG.IPC_CHANNELS.AI_CONFIG_CHANGED, hostname)
  }
}

export interface ViewSelectionDeps {
  listManagedAiViewIds: () => string[]
  getAiViewUrl: (viewId: string) => string | null
  getAiViewDocumentToken?: (viewId: string) => string | null
  getViewRuntimeState?: (viewId: string) => {
    visible: boolean
    isLoading: boolean
    hasError: boolean
    generation: number
  } | null
}

/**
 * Selects the best live managed view for `site`.
 *
 * Candidates are validated against `findSelectorSiteMatch` (rejecting login/
 * account paths, wrong paths, sibling sites on a shared canonical domain, and
 * ambiguous matches) and ranked deterministically by exact host, health,
 * load state, visibility, and generation.
 */
export function selectLiveViewForSite(
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[],
  deps: ViewSelectionDeps,
  matchSite: typeof findSelectorSiteMatch = findSelectorSiteMatch
): SelectorLiveView | null {
  interface RankedView {
    view: SelectorLiveView
    exactHost: boolean
    healthy: boolean
    settled: boolean
    visible: boolean
    generation: number
  }

  const candidates: RankedView[] = []
  for (const viewId of deps.listManagedAiViewIds()) {
    const url = deps.getAiViewUrl(viewId)
    if (!url) continue
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      continue
    }
    if (parsed.protocol !== 'https:') continue
    const host = parsed.hostname.toLowerCase()
    if (!host) continue

    const match = matchSite(host, sites, parsed.pathname)
    if (!match || match.ambiguous || match.site.siteId !== site.siteId) continue

    const runtime = deps.getViewRuntimeState ? deps.getViewRuntimeState(viewId) : undefined
    if (deps.getViewRuntimeState && runtime === null) continue

    candidates.push({
      view: {
        viewId,
        url,
        documentToken: deps.getAiViewDocumentToken?.(viewId) ?? undefined
      },
      exactHost: host === site.hostname,
      healthy: !(runtime?.hasError ?? false),
      settled: !(runtime?.isLoading ?? false),
      visible: runtime?.visible ?? false,
      generation: runtime?.generation ?? 0
    })
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => {
    if (a.healthy !== b.healthy) return a.healthy ? -1 : 1
    if (a.exactHost !== b.exactHost) return a.exactHost ? -1 : 1
    if (a.settled !== b.settled) return a.settled ? -1 : 1
    if (a.visible !== b.visible) return a.visible ? -1 : 1
    if (a.generation !== b.generation) return b.generation - a.generation
    return a.view.viewId < b.view.viewId ? -1 : a.view.viewId > b.view.viewId ? 1 : 0
  })
  return candidates[0].view
}

/**
 * Builds a fresh ingestion per request.
 *
 * The verification deps are shared, but the temporary view lease is not: one
 * request must never release another request's view. A factory keeps that
 * ownership local without putting per-request state in a module singleton.
 */
async function getIngestFactory(): Promise<(signal: AbortSignal) => RequestIngest> {
  if (ingestFactory) return ingestFactory
  const [{ createSelectorIngest }, targets, aiConfig, aiView, aiVerification] = await Promise.all([
    import('../ai/selectorIngest.js'),
    import('../ai/selectorTargets.js'),
    import('../ai/aiConfigHandlers.js'),
    import('../ai-view/aiWebContentsViewManager.js'),
    import('../ai/selectorVerificationView.js')
  ])

  const selectLiveView = (
    site: SelectorSiteTarget,
    sites?: readonly SelectorSiteTarget[]
  ): SelectorLiveView | null =>
    selectLiveViewForSite(
      site,
      sites && sites.length > 0 ? sites : [site],
      {
        listManagedAiViewIds: aiView.listManagedAiViewIds,
        getAiViewUrl: aiView.getAiViewUrl,
        getAiViewDocumentToken: aiView.getAiViewDocumentToken,
        getViewRuntimeState: (viewId) => {
          const entry = aiView.getManagedAiView?.(viewId)
          if (!entry) return null
          return {
            visible: entry.visible,
            isLoading: entry.isLoading,
            hasError: entry.loadError !== null,
            generation: entry.generation
          }
        }
      },
      targets.findSelectorSiteMatch
    )

  ingestFactory = (signal) => {
    let openedView: SelectorVerificationView | null = null

    const release = async (): Promise<void> => {
      const lease = openedView
      openedView = null
      if (lease) await lease.release().catch(() => undefined)
    }

    const findViewForSite = async (
      site: SelectorSiteTarget,
      sites?: readonly SelectorSiteTarget[]
    ): Promise<SelectorLiveView | null> => {
      const selected = selectLiveView(site, sites)
      if (!selected) return null
      const scoped = sites && sites.length > 0 ? sites : [site]
      // A view can exist while its first load, a reload or SPA hydration is
      // still running. One bounded, read-only readiness pass prevents verifying
      // against that half-built document; an already-ready view answers on the
      // first probe. The view is never reloaded.
      const readiness = await aiVerification.waitForLiveViewComposer(
        selected.viewId,
        site,
        scoped,
        signal
      )
      if (readiness === 'cancelled') return selected

      const url = aiView.getAiViewUrl(selected.viewId)
      if (!url) return { ...selected, ready: false }
      const token = aiView.getAiViewDocumentToken?.(selected.viewId) ?? null
      // Refresh the document baseline after the wait: an SPA route change during
      // readiness must not leave the ingest verifying a stale URL/token pair.
      const { documentToken: _previousToken, ...base } = selected
      return {
        ...base,
        url,
        ...(token ? { documentToken: token } : {}),
        ...(readiness === 'login_required' ? { loginRequired: true } : {}),
        ...(readiness === 'ready' ? {} : { ready: false })
      }
    }

    const ingest = createSelectorIngest({
      loadSites: targets.buildSelectorSiteTargets,
      readConfigs: aiConfig.readAiConfigMap,
      savePatch: (hostname, patch, field, options) =>
        aiConfig.saveAiConfigPatch(hostname, patch, {
          ...(field ? { pickedField: field } : {}),
          ...(options?.expectedTimestamp !== undefined
            ? { expectedTimestamp: options.expectedTimestamp }
            : {}),
          ...(options?.expectedSignature !== undefined
            ? { expectedSignature: options.expectedSignature }
            : {})
        }),
      findViewForSite,
      // Cold path: the site is not open (or is asleep, which destroys its view).
      // A hidden view of the same partition is opened and the request owns its
      // lease until `release()` runs. The active AI tab is never attached to or
      // touched, so nothing on screen and no user view changes.
      openViewForSite: async (site, sites) => {
        const opened = await aiVerification.openSelectorVerificationView(
          site,
          sites && sites.length > 0 ? sites : [site],
          signal
        )
        if (opened.status !== 'opened') return opened
        openedView = opened.view
        return {
          status: 'opened',
          view: {
            viewId: opened.view.viewId,
            url: opened.view.url,
            background: true,
            ...(opened.view.documentToken ? { documentToken: opened.view.documentToken } : {})
          }
        }
      },
      executeScript: (viewId, script, scriptSignal) =>
        abortableScript(aiView.executeAiViewScript(viewId, script), scriptSignal ?? signal),
      getViewUrl: async (viewId) => aiView.getAiViewUrl(viewId),
      getViewDocumentToken: async (viewId) => aiView.getAiViewDocumentToken?.(viewId) ?? null,
      broadcastConfigChanged,
      logVerificationFailure: (details) => {
        Logger.warn('[NativeMessaging] Selector verification failed:', JSON.stringify(details))
      }
    })

    return { ingest, release }
  }
  return ingestFactory
}

/**
 * Rejects when the request is cancelled, even if the guest script never settles.
 *
 * The script itself belongs to a `WebContents`; the last lease's release closes
 * that view, which tears the script down. Until then its result is ignored.
 */
function abortableScript<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    task.catch(() => undefined)
    return Promise.reject(new Error('aborted'))
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    task.then(
      (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
    )
  })
}

/**
 * Answers the selector site catalogue.
 *
 * The signature is checked against the path, exactly like the site session
 * list. The profile is registered only after the code is proven, so a forged
 * Origin header cannot add a profile.
 */
async function handleSelectorSites(
  req: IncomingMessage,
  res: ServerResponse,
  manager: SelectorBridgeManager,
  profile: RequestProfile
): Promise<void> {
  const profileId = profile.id
  if (!profileId) {
    sendJson(res, 400, { error: 'Missing profile id' })
    return
  }
  const signature = req.headers['x-hmac-signature' as never] as string | undefined
  if (!isValidSignature(selectorSitesSigningPayload(profileId), signature, manager._sharedSecret)) {
    Logger.warn('[NativeMessaging] Rejected selector site list request: invalid signature')
    sendJson(res, 401, { error: 'Invalid signature' })
    return
  }

  try {
    manager.markExtensionSeen?.(profile.id, profile.name)
    await manager.markExtensionPaired?.(profile.id)

    const [targets, aiConfig, aiView] = await Promise.all([
      import('../ai/selectorTargets.js'),
      import('../ai/aiConfigHandlers.js'),
      import('../ai-view/aiWebContentsViewManager.js')
    ])
    const [sites, configs] = await Promise.all([
      targets.buildSelectorSiteTargets(),
      aiConfig.readAiConfigMap().catch(() => ({}))
    ])
    const liveViewHosts: string[] = []
    for (const viewId of aiView.listManagedAiViewIds()) {
      const url = aiView.getAiViewUrl(viewId)
      if (!url) continue
      try {
        const host = new URL(url).hostname.toLowerCase()
        if (host && !liveViewHosts.includes(host)) liveViewHosts.push(host)
      } catch {
        continue
      }
    }
    const payload: SelectorSitesResponse = {
      version: SELECTOR_TRANSFER_VERSION,
      sites: sites.map((site) => {
        const status = targets.statusOfSite(site, configs)
        const canonicalStatus =
          site.canonicalHostname &&
          site.canonicalHostname !== site.hostname &&
          Object.prototype.hasOwnProperty.call(configs, site.canonicalHostname)
            ? targets.statusOfSite(site, configs, site.canonicalHostname)
            : undefined
        const hostStatuses = targets.hostStatusesOfSite?.(site, configs, liveViewHosts)
        return {
          siteId: site.siteId,
          displayName: site.displayName,
          hostname: site.hostname,
          hosts: site.hosts,
          fields: site.fields,
          ...(site.pathPrefix ? { pathPrefix: site.pathPrefix } : {}),
          ...(status ? { status } : {}),
          ...(canonicalStatus ? { canonicalStatus } : {}),
          ...(hostStatuses ? { hostStatuses } : {})
        }
      })
    }
    sendJson(res, 200, payload)
  } catch (error) {
    Logger.error('[NativeMessaging] Failed to build the selector site list:', error)
    sendJson(res, 500, { error: 'Internal error' })
  }
}

/** Answers one picked element: verified and stored, or refused with a reason. */
async function handleSelectorTransfer(
  req: IncomingMessage,
  res: ServerResponse,
  manager: SelectorBridgeManager,
  profile: RequestProfile
): Promise<void> {
  const profileId = profile.id
  if (!profileId) {
    sendJson(res, 400, { error: 'Missing profile id' })
    return
  }
  const requestIdHeader = req.headers[SELECTOR_REQUEST_ID_HEADER as never]
  const requestId = Array.isArray(requestIdHeader) ? requestIdHeader[0] : requestIdHeader
  if (!isSelectorRequestId(requestId)) {
    sendJson(res, 400, { error: 'invalid_request_id' })
    return
  }

  const read = await readBoundedBody(req, res)
  if ('tooLarge' in read || 'aborted' in read) return
  const body = read.body

  const signature = req.headers['x-hmac-signature' as never] as string | undefined
  if (
    !isValidSignature(
      selectorTransferSigningPayload(profileId, requestId, body),
      signature,
      manager._sharedSecret
    )
  ) {
    Logger.warn('[NativeMessaging] Rejected selector transfer: invalid signature')
    sendJson(res, 401, { error: 'Invalid signature' })
    return
  }

  try {
    // Proven to come from a paired extension; only now may the profile change.
    manager.markExtensionSeen?.(profile.id, profile.name)
    await manager.markExtensionPaired?.(profile.id)

    const key = requestKey(profileId, requestId)
    const hash = bodyFingerprint(body)
    const now = Date.now()
    const replay = lookupReplay(key, hash, now)
    if (replay.state === 'conflict') {
      // The id already belongs to another body. Replaying the stored answer
      // would pretend a different pick was stored, so it is refused instead.
      sendJson(res, 409, { error: 'request_id_reuse', retryable: false })
      return
    }
    if (replay.state === 'answer') {
      // A retry of a request whose answer the first attempt already produced
      // (the extension may not have received it). The real status and body are
      // repeated: a saved pick answers 200, a refusal answers its own refusal.
      const answer = await replay.answer
      sendJson(res, answer.status, answer.body)
      return
    }

    const pending = beginRequest(key, hash)
    let answer: ReplayAnswer
    let deterministic = false
    try {
      let parsedBody: unknown
      try {
        parsedBody = JSON.parse(body)
      } catch {
        answer = { status: 400, body: { error: 'invalid_payload', reason: 'malformed_json' } }
        deterministic = true
        pending.settle(answer, deterministic)
        sendJson(res, answer.status, answer.body)
        return
      }

      // The signed header and the body have to name the same request. A body
      // that names another id would be stored under a key the next retry with
      // the body's id cannot find.
      if (!parsedBody || typeof parsedBody !== 'object') {
        answer = { status: 400, body: { error: 'invalid_payload', reason: 'not_an_object' } }
        deterministic = true
        pending.settle(answer, deterministic)
        sendJson(res, answer.status, answer.body)
        return
      }
      const bodyRequestId = (parsedBody as { requestId?: unknown }).requestId
      if (bodyRequestId !== requestId) {
        // Not stored: the id itself has not been used successfully, so a
        // corrected body with the same id may still be processed.
        answer = { status: 400, body: { error: 'invalid_payload', reason: 'request_id_mismatch' } }
        deterministic = false
      } else {
        const disconnect = new AbortController()
        const stopWatching = watchClientDisconnect(req, res, disconnect)
        const request = (await getIngestFactory())(disconnect.signal)
        let outcome: SelectorIngestResult
        try {
          outcome = disconnect.signal.aborted
            ? { status: 'cancelled' }
            : await request.ingest(parsedBody, { signal: disconnect.signal })
        } finally {
          stopWatching()
          // A hidden verification view lives only for this request, even when
          // the ingestion threw or the client disconnected while it ran.
          await request.release()
        }
        switch (outcome.status) {
          case 'saved':
            answer = {
              status: 200,
              body: {
                status: 'saved',
                saved: true,
                hostname: outcome.hostname,
                field: outcome.field
              }
            }
            deterministic = true
            break
          case 'invalid_payload':
            answer =
              outcome.reason === 'hostname_url_mismatch'
                ? { status: 403, body: { error: 'host_mismatch' } }
                : {
                    status: 400,
                    body: { error: 'invalid_payload', reason: outcome.reason }
                  }
            deterministic = true
            break
          case 'unknown_site':
            answer = { status: 403, body: { error: 'unknown_site' } }
            deterministic = true
            break
          case 'ambiguous_site':
            answer = { status: 403, body: { error: 'ambiguous_site', retryable: false } }
            deterministic = true
            break
          case 'site_not_open':
            // Older callers only look for a live view. The current app opens a
            // temporary hidden one instead, so this is only a fallback.
            // Not remembered: the same pick may be sent again.
            answer = { status: 409, body: { error: 'site_not_open', retryable: true } }
            deterministic = false
            break
          case 'login_required':
            // The background view reached the provider's own sign-in surface.
            // Nothing is circumvented and nothing is written.
            answer = { status: 409, body: { error: 'login_required', retryable: true } }
            deterministic = false
            break
          case 'site_load_failed':
            // The temporary view could not reach a usable composer in time.
            // Nothing is written, so a retry is safe and not replayed.
            answer = {
              status: 504,
              body: {
                error: 'site_load_failed',
                reason: outcome.reason,
                retryable: true
              }
            }
            deterministic = false
            break
          case 'cancelled':
            // The client went away or the app is shutting down. Nothing is
            // committed (a completed save returns `saved` instead), and the
            // request id is not remembered so a reconnect can retry.
            answer = { status: 499, body: { error: 'cancelled', retryable: false } }
            deterministic = false
            break
          case 'verification_failed':
            // Not remembered either: the DOM may settle, and a retry is harmless
            // because nothing was written.
            answer = {
              status: 422,
              body: {
                error: 'verification_failed',
                reason: outcome.reason,
                ...(outcome.failedField ? { failedField: outcome.failedField } : {})
              }
            }
            deterministic = false
            break
          case 'save_failed':
            answer = { status: 500, body: { error: 'save_failed' } }
            deterministic = false
            break
        }
      }
    } catch (error) {
      // A dynamic import, a config read or the ingest itself can throw. The
      // request still has to end with an answer; a hung socket looks like a
      // network failure to the extension and hides the real cause.
      Logger.error('[NativeMessaging] Failed to handle the selector transfer:', error)
      answer = { status: 500, body: { error: 'internal_error' } }
      deterministic = false
    }
    pending.settle(answer, deterministic)
    sendJson(res, answer.status, answer.body)
  } catch (error) {
    // The signature was valid, so this is our own failure (a profile write, a
    // destroyed renderer). Never leave the request unanswered.
    Logger.error('[NativeMessaging] Selector transfer failed after authentication:', error)
    sendJson(res, 500, { error: 'internal_error' })
  }
}

/**
 * Routes the selector endpoints.
 *
 * Called after the bridge's origin and environment checks; returns false when
 * the request is not a selector one, so the cookie router keeps its own paths.
 * The answers are written asynchronously, so the flag is returned immediately.
 */
export function handleSelectorBridgeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  manager: unknown,
  profile: RequestProfile
): boolean {
  const pathname = (req.url || '').split('?')[0]
  if (pathname !== SELECTOR_SITES_PATH && pathname !== SELECTOR_TRANSFER_PATH) return false
  const bridgeManager = manager as SelectorBridgeManager

  if (pathname === SELECTOR_SITES_PATH) {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' })
      return true
    }
    void handleSelectorSites(req, res, bridgeManager, profile).catch((error: unknown) => {
      Logger.error('[NativeMessaging] Unhandled selector site list failure:', error)
      sendJson(res, 500, { error: 'Internal error' })
    })
    return true
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return true
  }
  void handleSelectorTransfer(req, res, bridgeManager, profile).catch((error: unknown) => {
    Logger.error('[NativeMessaging] Unhandled selector transfer failure:', error)
    sendJson(res, 500, { error: 'Internal error' })
  })
  return true
}
