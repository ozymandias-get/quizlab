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

interface Attempt {
  owner: string
  refs: number
  viewId: string | null
  promise: Promise<AttemptResult>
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
  const onSiteHost = site.hosts.some(
    (allowed) => parsed.hostname === allowed || parsed.hostname.endsWith(`.${allowed}`)
  )
  return onSiteHost ? 'login' : 'foreign'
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

type LoadOutcome = 'loaded' | { reason: string }

/**
 * Waits for the first main-frame load to settle.
 *
 * `did-finish-load` alone is not enough: a renderer crash or a navigation that
 * never settles has to end the wait too, and `did-fail-load` with `ERR_ABORTED`
 * is the normal result of a redirect, not a failure.
 */
function waitForFirstLoad(viewId: string, timeoutMs: number): Promise<LoadOutcome> {
  const entry = getManagedAiView(viewId)
  if (!entry) return Promise.resolve({ reason: 'view_closed' })
  if (!entry.isLoading && entry.hasLoadedOnce) {
    return Promise.resolve(entry.loadError ? { reason: 'load_failed' } : 'loaded')
  }

  return new Promise((resolve) => {
    const webContents = entry.webContents
    let finished = false

    const cleanup = () => {
      clearTimeout(timer)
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

    const timer = setTimeout(() => finish({ reason: 'load_timeout' }), Math.max(0, timeoutMs))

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

type ReadyOutcome = 'ready' | 'login_required' | { reason: string }

/**
 * Waits until the site's own composer is discoverable, under one deadline.
 *
 * The SPA can finish its document load long before the composer exists, so the
 * read-only readiness probe is repeated until it finds one. Every loop first
 * re-checks the address: a redirect to an auth surface ends the wait at once
 * instead of burning the remaining budget on a page that can never match.
 */
async function waitForComposerReadiness(
  viewId: string,
  site: SelectorSiteTarget,
  sites: readonly SelectorSiteTarget[],
  readinessScript: string
): Promise<ReadyOutcome> {
  const load = await waitForFirstLoad(viewId, SELECTOR_VERIFICATION_LOAD_TIMEOUT_MS)
  if (load !== 'loaded') return { reason: load.reason }

  const deadline = Date.now() + SELECTOR_VERIFICATION_READY_TIMEOUT_MS
  let sawEligiblePage = false

  for (;;) {
    if (!getManagedAiView(viewId)) return { reason: 'view_closed' }

    const url = getAiViewUrl(viewId)
    if (!url) return { reason: 'view_closed' }
    const urlState = classifyViewUrl(url, site, sites)
    if (urlState === 'login') return 'login_required'
    if (urlState === 'foreign') return { reason: 'navigation_away' }

    sawEligiblePage = true
    const raw = await executeReadiness(viewId, readinessScript)
    if (isComposerReady(raw)) {
      // A signed-out landing page can expose a demo composer, so a visible
      // sign-in control decides the outcome before verification runs. The check
      // is boolean-only; no page text leaves the guest.
      if (await hasSignInSurface(viewId)) return 'login_required'
      return 'ready'
    }

    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await delay(Math.min(SELECTOR_VERIFICATION_POLL_MS, remaining))
  }

  // A signed-out Gemini page keeps the same URL and simply shows a sign-in
  // link. The hint is href-only and is consulted only after the composer never
  // appeared, so a normal page with a footer login link is not misclassified.
  if (await hasSignInSurface(viewId)) return 'login_required'
  return { reason: sawEligiblePage ? 'composer_not_ready' : 'page_not_ready' }
}

async function executeReadiness(viewId: string, readinessScript: string): Promise<unknown> {
  try {
    return await executeAiViewScript(viewId, readinessScript)
  } catch {
    return null
  }
}

async function hasSignInSurface(viewId: string): Promise<boolean> {
  try {
    return (await executeAiViewScript(viewId, SIGN_IN_HINT_SCRIPT)) === true
  } catch {
    return false
  }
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

  const viewId = `selector-verify-${randomUUID()}`
  try {
    await attachAiView({ viewId, source }, { verificationOwner: attempt.owner })
  } catch (error) {
    Logger.warn('[SelectorVerification] The hidden view could not be attached:', {
      siteId: site.siteId,
      error
    })
    return { status: 'site_load_failed', reason: 'attach_failed' }
  }

  if (shuttingDown) {
    await releaseVerificationAiView(viewId, attempt.owner).catch(() => undefined)
    return { status: 'site_load_failed', reason: 'shutting_down' }
  }

  // Remember the view as soon as it exists, so an app shutdown can close it even
  // while the readiness loop is still running.
  attempt.viewId = viewId
  try {
    const readinessScript = await readinessScriptForSite(site)
    const readiness = await waitForComposerReadiness(viewId, site, sites, readinessScript)
    if (readiness !== 'ready') {
      await releaseVerificationAiView(viewId, attempt.owner)
      if (readiness === 'login_required') return { status: 'login_required' }
      return { status: 'site_load_failed', reason: readiness.reason }
    }
  } catch (error) {
    // A script or listener failure must not leave the temporary view behind.
    await releaseVerificationAiView(viewId, attempt.owner).catch(() => undefined)
    throw error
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
  sites: readonly SelectorSiteTarget[]
): Promise<SelectorVerificationOpenResult> {
  if (shuttingDown) return { status: 'site_load_failed', reason: 'shutting_down' }
  const key = site.siteId
  let attempt = attempts.get(key)
  if (!attempt) {
    const created: Attempt = {
      owner: `selector-verification-${randomUUID()}`,
      refs: 0,
      viewId: null,
      promise: Promise.resolve({ status: 'site_load_failed', reason: 'not_started' })
    }
    created.promise = createVerificationView(created, site, sites)
      .catch((error: unknown) => {
        Logger.warn('[SelectorVerification] The verification view failed:', error)
        return { status: 'site_load_failed', reason: 'open_failed' } as AttemptResult
      })
      .then((result) => {
        if (result.status !== 'opened' && attempts.get(key) === created) attempts.delete(key)
        return result
      })
    attempts.set(key, created)
    attempt = created
  }

  const shared = attempt
  shared.refs += 1
  const result = await shared.promise

  if (result.status !== 'opened') {
    shared.refs -= 1
    if (shared.refs <= 0 && attempts.get(key) === shared) attempts.delete(key)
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

async function releaseAttempt(key: string, attempt: Attempt): Promise<void> {
  attempt.refs -= 1
  if (attempt.refs > 0) return
  if (attempts.get(key) === attempt) attempts.delete(key)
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
