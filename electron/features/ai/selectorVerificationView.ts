/**
 * Opens a temporary, hidden managed view so a Chrome pick can be verified even
 * when the user never opened the site in QuizLab.
 *
 * The view is the app's normal `WebContentsView` for the target's own partition.
 * Reusing that path is what keeps the user's cookies, local storage, user agent
 * and session security policy exactly as they are in every other AI tab; no
 * cookie transfer, no new partition, no second browser stack.
 *
 * Lifecycle rules encoded here:
 *
 *   - concurrent picks for the same site share one attempt and one view;
 *   - the view is invisible and host-less, so it cannot move the active AI tab,
 *     the PDF surface or the window focus;
 *   - a real layout viewport is assigned even though the view is hidden, because
 *     a zero-sized view makes every DOM visibility check fail;
 *   - readiness reuses the site's own composer selectors plus the runtime's
 *     generic entry controls, polled under one bounded deadline rather than a
 *     fixed sleep;
 *   - navigation to a login/account surface is reported as `login_required`, not
 *     worked around;
 *   - only the verification owner can release the view, and a view a host has
 *     claimed is handed over instead of destroyed.
 */
import { randomUUID } from 'node:crypto'

import { GOOGLE_WEB_SESSION_APPS } from '../../../shared/constants/googleAiWebApps.js'
import type { AiPlatform } from '../../../shared/types/ai.js'
import type { AiViewSource } from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import { resolveAiViewTarget } from '../ai-view/aiViewTargets.js'
import {
  attachAiView,
  executeAiViewScript,
  getAiViewDocumentToken,
  getAiViewUrl,
  getManagedAiView,
  releaseVerificationAiView
} from '../ai-view/aiWebContentsViewManager.js'
import { AI_REGISTRY, INACTIVE_PLATFORMS } from './aiManager.js'
import { readCustomPlatforms } from './customPlatformStore.js'
import { findSelectorSiteMatch, type SelectorSiteTarget } from './selectorTargets.js'
import {
  buildReadinessScript,
  readinessSelectorsForPlatform,
  SIGN_IN_HINT_SCRIPT
} from './selectorVerificationReadiness.js'

/** How long the first document load may take before the pick gives up. */
export const SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS = 10_000

/** How long the composer may take to become accessible after that load. */
export const SELECTOR_VERIFICATION_READY_TIMEOUT_MS = 10_000

/** How often readiness is re-checked; short enough to start at once when ready. */
export const SELECTOR_VERIFICATION_POLL_MS = 250

/** A bounded final attempt to classify an unready page as signed out. */
export const SELECTOR_VERIFICATION_HINT_TIMEOUT_MS = 750

/**
 * Upper bound on temporary verification views for different sites.
 *
 * The bridge has no general request queue, so a burst of picks for many sites
 * would otherwise start one hidden renderer per site. Two is enough for normal
 * cross-tab use and keeps the temporary Chromium footprint bounded without
 * touching the user's AI tabs or `maxAliveTabs`.
 */
export const MAX_CONCURRENT_VERIFICATION_VIEWS = 2

/** A login or account page is never a composer, even on the site's own host. */
const LOGIN_PATH_PATTERN =
  /^\/(?:auth|login|log-in|log_in|signin|sign-in|sign_in|signup|sign-up|register|account|accounts|oauth|sso|session)(?:\/|$)/i

/** Hosts providers use for their sign-in surface (`auth.openai.com`, `accounts.google.com`). */
const LOGIN_HOST_PATTERN = /^(?:auth|login|signin|sign-in|accounts?|sso|oauth)(?:\.|$)/i

/** What one shared attempt produced. */
type AttemptResult =
  | { status: 'opened' }
  | { status: 'login_required' }
  | { status: 'site_load_failed'; reason: string }
  | { status: 'cancelled' }

interface Attempt {
  owner: string
  refs: number
  viewId: string | null
  promise: Promise<AttemptResult>
  /** Cancels this attempt only when its last interested caller goes away. */
  controller: AbortController
}

/** One in-flight attempt per site, shared by every concurrent pick. */
const attempts = new Map<string, Attempt>()

/**
 * Set by the app cleanup chain. Once quitting, a pick that has not attached its
 * view yet must not create one after the shutdown sweep has run.
 */
let shuttingDown = false

/** The view a caller may verify against, plus its single-use release handle. */
export interface SelectorVerificationView {
  viewId: string
  url: string
  documentToken?: string
  release: () => Promise<void>
}

export type SelectorVerificationOpenResult =
  | { status: 'opened'; view: SelectorVerificationView }
  | { status: 'login_required' }
  | { status: 'site_load_failed'; reason: string }
  | { status: 'cancelled' }

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/**
 * The managed-view source for a site from the app's own registry.
 *
 * The extension supplies a site id, never a URL or a partition. This function
 * is the only bridge from that id to a loadable target, so only catalogued
 * built-ins, Google apps and user-added platforms can ever get a view.
 */
function sourceForSite(site: SelectorSiteTarget): AiViewSource | null {
  const siteId = site.siteId
  if (siteId.startsWith('custom:')) {
    const modelId = siteId.slice('custom:'.length)
    return modelId ? { kind: 'ai-platform', modelId } : null
  }
  if (hasOwn(AI_REGISTRY, siteId)) return { kind: 'ai-platform', modelId: siteId }
  if (GOOGLE_WEB_SESSION_APPS.some((app) => app.id === siteId)) {
    return { kind: 'google-web-app', appId: siteId }
  }
  if (hasOwn(INACTIVE_PLATFORMS, siteId)) return { kind: 'ai-platform', modelId: siteId }
  return null
}

function targetMatchesSite(
  targetUrl: string,
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[]
): boolean {
  let parsed: URL
  try {
    parsed = new URL(targetUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  const match = findSelectorSiteMatch(parsed.hostname, sites, parsed.pathname)
  return Boolean(match && !match.ambiguous && match.site.siteId === site.siteId)
}

/**
 * The platform entry whose selectors describe this site's composer.
 */
async function platformForSite(site: SelectorSiteTarget): Promise<AiPlatform | null> {
  const siteId = site.siteId
  if (siteId.startsWith('custom:')) {
    const modelId = siteId.slice('custom:'.length)
    try {
      return (await readCustomPlatforms())[modelId] ?? null
    } catch {
      return null
    }
  }
  return hasOwn(AI_REGISTRY, siteId)
    ? AI_REGISTRY[siteId]
    : hasOwn(INACTIVE_PLATFORMS, siteId)
      ? INACTIVE_PLATFORMS[siteId]
      : null
}

/** The readiness probe for `site`, built from registry selectors only. */
async function readinessScriptForSite(site: SelectorSiteTarget): Promise<string> {
  return buildReadinessScript(readinessSelectorsForPlatform(await platformForSite(site)))
}

type UrlState = 'ok' | 'login' | 'foreign'

/**
 * Classifies the view's current address.
 *
 * `login` also covers a site host that moved onto an account/auth path: the
 * selector catalogue already excludes those paths, and reporting them as a
 * signed-out surface is more useful than a generic verification failure.
 */
function classifyViewUrl(
  rawUrl: string,
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[]
): UrlState {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return 'foreign'
  }
  if (parsed.protocol !== 'https:') return 'foreign'
  if (LOGIN_HOST_PATTERN.test(parsed.hostname) || LOGIN_PATH_PATTERN.test(parsed.pathname)) {
    return 'login'
  }
  const match = findSelectorSiteMatch(parsed.hostname, sites, parsed.pathname)
  if (match && !match.ambiguous && match.site.siteId === site.siteId) return 'ok'
  // Being on the site's hostname is not proof of a login page. An unsupported
  // route, a path-prefixed sibling or an ambiguous registry entry is simply not
  // a usable surface for this verification.
  return 'foreign'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isComposerReady(raw: unknown): boolean {
  return isRecord(raw) && raw.ready === true
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

type Budgeted<T> =
  { status: 'ok'; value: T } | { status: 'timeout' } | { status: 'aborted' } | { status: 'error' }

/**
 * Bounds one asynchronous step with the remaining budget and the caller's
 * cancellation signal.
 *
 * A late script result is dropped after this settles: the readiness loop never
 * sees it, so it cannot turn a timed-out check into a successful one.
 */
function withBudget<T>(
  task: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Budgeted<T>> {
  if (signal?.aborted) {
    task.catch(() => undefined)
    return Promise.resolve({ status: 'aborted' })
  }
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (result: Budgeted<T>) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => finish({ status: 'aborted' })

    timer = setTimeout(() => finish({ status: 'timeout' }), Math.max(0, timeoutMs))
    signal?.addEventListener('abort', onAbort, { once: true })
    task.then(
      (value) => finish({ status: 'ok', value }),
      () => finish({ status: 'error' })
    )
  })
}

type AttemptWait = { status: 'done'; result: AttemptResult } | { status: 'aborted' }

/** Lets one caller leave a shared attempt without cancelling the others. */
function waitForAttempt(
  promise: Promise<AttemptResult>,
  signal?: AbortSignal
): Promise<AttemptWait> {
  if (!signal) return promise.then((result) => ({ status: 'done', result }))
  if (signal.aborted) return Promise.resolve({ status: 'aborted' })
  return new Promise((resolve) => {
    let settled = false
    const finish = (outcome: AttemptWait) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      resolve(outcome)
    }
    const onAbort = () => finish({ status: 'aborted' })
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then((result) => finish({ status: 'done', result }))
  })
}

type LoadOutcome = 'loaded' | 'aborted' | { reason: string }

/**
 * Waits for the first main-frame load to settle.
 *
 * `did-finish-load` alone is not enough: a renderer crash or a navigation that
 * never settles has to end the wait too, and `did-fail-load` with `ERR_ABORTED`
 * is the normal result of a redirect, not a failure.
 */
function waitForFirstLoad(
  viewId: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<LoadOutcome> {
  if (signal?.aborted) return Promise.resolve('aborted')
  const entry = getManagedAiView(viewId)
  if (!entry) return Promise.resolve({ reason: 'view_closed' })
  if (!entry.isLoading && entry.hasLoadedOnce) {
    return Promise.resolve(entry.loadError ? { reason: 'load_failed' } : 'loaded')
  }

  return new Promise((resolve) => {
    const webContents = entry.webContents
    let finished = false

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      webContents.removeListener('did-stop-loading', onStop)
      webContents.removeListener('did-fail-load', onFail)
      webContents.removeListener('render-process-gone', onGone)
      webContents.removeListener('destroyed', onDestroyed)
    }

    const finish = (outcome: LoadOutcome) => {
      if (finished) return
      finished = true
      cleanup()
      resolve(outcome)
    }

    let timer: ReturnType<typeof setTimeout> | null = null
    const onAbort = () => finish('aborted')

    timer = setTimeout(() => finish({ reason: 'load_timeout' }), Math.max(0, timeoutMs))
    signal?.addEventListener('abort', onAbort, { once: true })

    const onStop = () => {
      const current = getManagedAiView(viewId)
      if (!current) return finish({ reason: 'view_closed' })
      if (current.loadError) return finish({ reason: 'load_failed' })
      finish('loaded')
    }
    const onFail = (
      _event: unknown,
      errorCode: number,
      _description: string,
      _url: string,
      isMainFrame: boolean
    ) => {
      if (!isMainFrame) return
      // ERR_ABORTED: the load was superseded by a redirect or a newer load.
      if (errorCode === -3) return
      finish({ reason: 'load_failed' })
    }
    const onGone = () => finish({ reason: 'renderer_gone' })
    const onDestroyed = () => finish({ reason: 'view_closed' })

    webContents.on('did-stop-loading', onStop)
    webContents.on('did-fail-load', onFail)
    webContents.on('render-process-gone', onGone)
    webContents.once('destroyed', onDestroyed)
  })
}

type ReadyOutcome = 'ready' | 'login_required' | 'cancelled' | { reason: string }

/** A path with trailing slashes removed, so `/` and `/app/` compare cleanly. */
function normalizedPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '')
  return trimmed || '/'
}

/**
 * Whether the current address is still the site's entry surface.
 *
 * The sign-in hint is only meaningful on the page the provider lands on when it
 * has no session. A login-looking link inside a conversation must not turn that
 * conversation into a signed-out page.
 */
function isEntrySurface(rawUrl: string, entryPathname: string): boolean {
  try {
    return normalizedPath(new URL(rawUrl).pathname) === normalizedPath(entryPathname)
  } catch {
    return false
  }
}

/**
 * Waits until the site's own composer is discoverable, under one deadline.
 *
 * The SPA can finish its document load long before the composer exists, so the
 * read-only readiness probe is repeated until it finds one. Every loop first
 * re-checks the address: a redirect to an auth surface ends the wait at once
 * instead of burning the remaining budget on a page that can never match.
 *
 * Each script call is bounded by the remaining budget. A promise that never
 * resolves therefore cannot keep this function (or the bridge request) alive
 * past the deadline, and its late result is discarded by `withBudget`.
 */
async function waitForComposerReadiness(
  viewId: string,
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[],
  readinessScript: string,
  entryPathname: string,
  signal?: AbortSignal
): Promise<ReadyOutcome> {
  const load = await waitForFirstLoad(viewId, SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS, signal)
  if (load === 'aborted') return 'cancelled'
  if (load !== 'loaded') return { reason: load.reason }

  const deadline = Date.now() + SELECTOR_VERIFICATION_READY_TIMEOUT_MS
  let sawEligiblePage = false

  for (;;) {
    if (signal?.aborted) return 'cancelled'
    if (!getManagedAiView(viewId)) return { reason: 'view_closed' }

    const url = getAiViewUrl(viewId)
    if (!url) return { reason: 'view_closed' }
    const urlState = classifyViewUrl(url, site, sites)
    if (urlState === 'login') return 'login_required'
    if (urlState === 'foreign') return { reason: 'navigation_away' }

    sawEligiblePage = true
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const budget = await withBudget(executeAiViewScript(viewId, readinessScript), remaining, signal)
    if (budget.status === 'aborted') return 'cancelled'
    if (budget.status === 'timeout') break
    if (budget.status === 'ok' && isComposerReady(budget.value)) {
      // A composer is the strongest evidence of a usable surface. A login link
      // elsewhere on the same page (account switching, another product, a
      // message body) is not enough to override it.
      return 'ready'
    }

    const pause = Math.min(SELECTOR_VERIFICATION_POLL_MS, remaining)
    if (pause > 0) await delay(pause)
  }

  // Only a page that never produced a composer is eligible for the hint, and
  // only on the site's entry surface. This keeps conversation links or a
  // provider's other-product login link from being read as "signed out".
  if (signal?.aborted) return 'cancelled'
  const currentUrl = getAiViewUrl(viewId)
  if (!currentUrl || !isEntrySurface(currentUrl, entryPathname)) {
    return { reason: sawEligiblePage ? 'composer_not_ready' : 'page_not_ready' }
  }

  const hint = await withBudget(
    executeAiViewScript(viewId, SIGN_IN_HINT_SCRIPT),
    SELECTOR_VERIFICATION_HINT_TIMEOUT_MS,
    signal
  )
  if (hint.status === 'aborted') return 'cancelled'
  if (hint.status === 'ok' && hint.value === true) return 'login_required'
  return { reason: sawEligiblePage ? 'composer_not_ready' : 'page_not_ready' }
}

/**
 * Waits for the composer of an already-open user view without reloading it.
 *
 * The view keeps its conversation, scroll position and draft. A page that is
 * already ready costs one read-only script call; a loading or hydrating page is
 * given the same bounded budget as the hidden path.
 */
export async function waitForLiveViewComposer(
  viewId: string,
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[],
  signal?: AbortSignal
): Promise<'ready' | 'login_required' | 'not_ready' | 'cancelled'> {
  if (signal?.aborted) return 'cancelled'
  const load = await waitForFirstLoad(viewId, SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS, signal)
  if (load === 'aborted') return 'cancelled'
  if (load !== 'loaded') return 'not_ready'

  const readinessScript = await readinessScriptForSite(site)
  const deadline = Date.now() + SELECTOR_VERIFICATION_READY_TIMEOUT_MS

  for (;;) {
    if (signal?.aborted) return 'cancelled'
    if (!getManagedAiView(viewId)) return 'not_ready'
    const url = getAiViewUrl(viewId)
    if (!url) return 'not_ready'
    const urlState = classifyViewUrl(url, site, sites)
    // A hard auth surface is still a login requirement. An unsupported same-host
    // route is not: it simply is not ready for this verification.
    if (urlState === 'login') return 'login_required'
    if (urlState === 'foreign') return 'not_ready'

    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const budget = await withBudget(executeAiViewScript(viewId, readinessScript), remaining, signal)
    if (budget.status === 'aborted') return 'cancelled'
    if (budget.status === 'timeout') break
    if (budget.status === 'ok' && isComposerReady(budget.value)) return 'ready'

    const pause = Math.min(SELECTOR_VERIFICATION_POLL_MS, remaining)
    if (pause > 0) await delay(pause)
  }
  return 'not_ready'
}

async function createVerificationView(
  attempt: Attempt,
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[]
): Promise<AttemptResult> {
  if (shuttingDown) return { status: 'site_load_failed', reason: 'shutting_down' }
  const source = sourceForSite(site)
  if (!source) return { status: 'site_load_failed', reason: 'unknown_target' }

  const target = await resolveAiViewTarget(source)
  if (!target) return { status: 'site_load_failed', reason: 'unknown_target' }
  if (!targetMatchesSite(target.url, site, sites)) {
    return { status: 'site_load_failed', reason: 'target_mismatch' }
  }
  if (shuttingDown) return { status: 'site_load_failed', reason: 'shutting_down' }
  if (attempt.controller.signal.aborted) return { status: 'cancelled' }

  let entryPathname = '/'
  try {
    entryPathname = new URL(target.url).pathname
  } catch {
    // targetMatchesSite already parsed it; keep the root fallback.
  }

  const viewId = `selector-verify-${randomUUID()}`
  try {
    await attachAiView({ viewId, source }, { verificationOwner: attempt.owner })
  } catch (error) {
    Logger.warn('[SelectorVerification] The hidden view could not be attached:', {
      siteId: site.siteId,
      error
    })
    // A partial attach can register the entry before a later step throws.
    await releaseVerificationAiView(viewId, attempt.owner).catch(() => undefined)
    return { status: 'site_load_failed', reason: 'attach_failed' }
  }

  if (shuttingDown || attempt.controller.signal.aborted) {
    // The last caller's release may already have run while `attachAiView` was
    // in flight, before `attempt.viewId` existed. Destroy here as well so the
    // just-created view cannot slip past the cleanup sweep.
    attempt.viewId = viewId
    await releaseVerificationAiView(viewId, attempt.owner).catch(() => undefined)
    return shuttingDown
      ? { status: 'site_load_failed', reason: 'shutting_down' }
      : { status: 'cancelled' }
  }

  // Remember the view as soon as it exists, so an app shutdown can close it even
  // while the readiness loop is still running.
  attempt.viewId = viewId
  try {
    const readinessScript = await readinessScriptForSite(site)
    const readiness = await waitForComposerReadiness(
      viewId,
      site,
      sites,
      readinessScript,
      entryPathname,
      attempt.controller.signal
    )
    if (readiness !== 'ready') {
      if (readiness === 'login_required') return { status: 'login_required' }
      if (readiness === 'cancelled') return { status: 'cancelled' }
      return { status: 'site_load_failed', reason: readiness.reason }
    }
  } catch (error) {
    // The caller's release (or the shutdown sweep) still owns the view; this
    // path only has to surface the failure.
    Logger.warn('[SelectorVerification] Readiness failed:', error)
    return { status: 'site_load_failed', reason: 'readiness_failed' }
  }

  return { status: 'opened' }
}

/**
 * Returns a lease for a hidden view of `site`.
 *
 * A live view is not considered here: the caller checks for one first, so an
 * already-open site keeps its conversation, scroll position and draft. This
 * function is only the cold path and never reloads a user view.
 */
export async function openSelectorVerificationView(
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[],
  signal?: AbortSignal
): Promise<SelectorVerificationOpenResult> {
  if (shuttingDown) return { status: 'site_load_failed', reason: 'shutting_down' }
  if (signal?.aborted) return { status: 'cancelled' }

  const key = site.siteId
  let attempt = attempts.get(key)
  if (!attempt) {
    if (attempts.size >= MAX_CONCURRENT_VERIFICATION_VIEWS) {
      return { status: 'site_load_failed', reason: 'verification_busy' }
    }
    const created: Attempt = {
      owner: `selector-verification-${randomUUID()}`,
      refs: 0,
      viewId: null,
      controller: new AbortController(),
      promise: Promise.resolve({ status: 'site_load_failed', reason: 'not_started' })
    }
    created.promise = createVerificationView(created, site, sites)
      .catch((error: unknown) => {
        Logger.warn('[SelectorVerification] The verification view failed:', error)
        return { status: 'site_load_failed', reason: 'open_failed' } as AttemptResult
      })
      .then((result) => result)
    attempts.set(key, created)
    attempt = created
  }

  const shared = attempt
  shared.refs += 1
  const waited = await waitForAttempt(shared.promise, signal)
  if (waited.status === 'aborted') {
    await releaseAttempt(key, shared)
    return { status: 'cancelled' }
  }

  const result = waited.result
  if (result.status !== 'opened') {
    // Keep the map entry until every interested caller has seen the shared
    // result; a failure for one is a failure for all, without cancelling them.
    await releaseAttempt(key, shared)
    return result
  }

  const viewId = shared.viewId
  const url = viewId ? getAiViewUrl(viewId) : null
  if (!viewId || !url) {
    await releaseAttempt(key, shared)
    return { status: 'site_load_failed', reason: 'view_closed' }
  }

  let released = false
  const documentToken = getAiViewDocumentToken(viewId)
  return {
    status: 'opened',
    view: {
      viewId,
      url,
      ...(documentToken ? { documentToken } : {}),
      release: async () => {
        if (released) return
        released = true
        await releaseAttempt(key, shared)
      }
    }
  }
}

/**
 * Drops one caller's interest in an attempt.
 *
 * The last caller cancels the attempt's own controller and destroys the view.
 * An earlier caller leaving never touches the shared work or another caller.
 */
async function releaseAttempt(key: string, attempt: Attempt): Promise<void> {
  attempt.refs -= 1
  if (attempt.refs > 0) return
  if (attempts.get(key) === attempt) attempts.delete(key)
  if (!attempt.controller.signal.aborted) attempt.controller.abort()
  if (attempt.viewId) await releaseVerificationAiView(attempt.viewId, attempt.owner)
}

/**
 * Closes every pending verification view.
 *
 * Called from tests and from the app cleanup chain through
 * `disposeSelectorVerificationViews`. A pending readiness wait sees its view
 * disappear (or its script throw) and ends without writing anything.
 */
export async function releaseAllSelectorVerificationViews(): Promise<void> {
  const pending = [...attempts.values()]
  attempts.clear()
  await Promise.all(
    pending.map(async (attempt) => {
      if (!attempt.controller.signal.aborted) attempt.controller.abort()
      if (!attempt.viewId) return
      await releaseVerificationAiView(attempt.viewId, attempt.owner)
    })
  )
}

/**
 * Permanently cancels verification views for an app that is quitting.
 *
 * The flag also covers the narrow window between target resolution and view
 * attachment: a view created after the sweep would otherwise outlive cleanup.
 */
export async function disposeSelectorVerificationViews(): Promise<void> {
  shuttingDown = true
  await releaseAllSelectorVerificationViews()
}
