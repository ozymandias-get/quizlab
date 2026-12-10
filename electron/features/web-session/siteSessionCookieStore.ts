/**
 * The operations on a session's cookie jar.
 *
 * Writing a cookie, flushing the jar to disk, removing a cookie and deciding
 * which of the session's cookies the browser no longer sends all live here.
 * They are the primitives the import is built from, and the rollback uses the
 * same ones: a write that has to be undone must be measured with the same
 * identity rule the write used.
 *
 * Every failure is reported, never thrown: the caller decides whether a failed
 * write is a refused cookie or a session that has to be rolled back.
 */
import type { Session } from 'electron'

import { Logger } from '../../core/logger.js'
import {
  cookieKey,
  electronCookieKey,
  type ExternalBrowserCookie,
  externalCookieKey,
  sessionScope
} from './siteSessionCookieIdentity.js'
import {
  cookieRemovalUrls,
  domainHost,
  isCookieDomainAllowed,
  normalizeCookieDomain
} from './siteSessionCookies.js'

/** Writes one cookie and reports whether it made it into the session. */
export async function writeCookie(
  targetSession: Session,
  payload: Electron.CookiesSetDetails,
  domain: string
): Promise<boolean> {
  try {
    await targetSession.cookies.set(payload)
    return true
  } catch (error) {
    // The cookie value never reaches the log: only the domain and the reason.
    Logger.warn(
      `[SiteSessionImporter] A cookie of "${domain}" could not be written: ` +
        `${error instanceof Error ? error.message : String(error)}`
    )
    return false
  }
}

/**
 * Flushes the cookie store of the session and reports whether it failed.
 *
 * `flushStorageData()` is the DOMStorage API; it does not write the cookie
 * jar. The imported cookies live in memory until the cookie store is flushed,
 * so a restart shortly after an import could load the previous session while
 * the app reported the import as saved.
 */
export async function flushStorage(targetSession: Session, context: string): Promise<boolean> {
  try {
    await targetSession.cookies.flushStore()
    return false
  } catch (error) {
    Logger.warn(`[SiteSessionImporter] The cookie store could not be flushed${context}:`, error)
    return true
  }
}

/** Removes one cookie and reports whether it is gone. */
async function removeCookie(
  targetSession: Session,
  url: string,
  name: string,
  domain: string
): Promise<boolean> {
  try {
    await targetSession.cookies.remove(url, name)
    return true
  } catch (error) {
    Logger.warn(
      `[SiteSessionImporter] A cookie of "${domain}" could not be removed: ` +
        `${error instanceof Error ? error.message : String(error)}`
    )
    return false
  }
}

/**
 * Whether the browser still sends the cookie the session holds.
 *
 * The scope decides: only the cookie the packet carries with the same scope is
 * still sent. A host-only cookie and a domain-wide cookie of the same name and
 * path are two different cookies, and the browser sends one of them now.
 */
function isStillSent(
  existing: Electron.Cookie,
  host: string,
  incoming: ReadonlySet<string>
): boolean {
  const scope = sessionScope(existing)
  if (scope === 'unknown') {
    // The scope cannot be told apart: keep the cookie rather than delete a
    // session the user may still need.
    return (
      incoming.has(cookieKey(host, existing.name, existing.path, 'host')) ||
      incoming.has(cookieKey(host, existing.name, existing.path, 'domain'))
    )
  }
  return incoming.has(cookieKey(host, existing.name, existing.path, scope))
}

/**
 * A cookie the packet imported, as the stale cleanup sees it: the identity the
 * write produced, and the host and name a removal can be aimed at.
 */
export interface IncomingCookieIdentity {
  key: string
  host: string
  name: string
  path: string
}

/**
 * Whether removing an existing cookie by URL+name could also remove an
 * incoming cookie with the same name.
 *
 * Electron removes by URL and name, not by the exact cookie identity. When a
 * namesake shares the host and an overlapping path, the removal is skipped:
 * deleting a freshly written cookie would be worse than leaving a stale one.
 */
function doesRemovalConflictWithIncoming(
  existing: Electron.Cookie,
  host: string,
  incoming: readonly IncomingCookieIdentity[]
): boolean {
  const existingPath = existing.path || '/'
  return incoming.some((cookie) => {
    if (cookie.name !== existing.name || cookie.host !== host) return false
    return cookie.path.startsWith(existingPath) || existingPath.startsWith(cookie.path)
  })
}

/**
 * Drops the cookies of this site that the browser no longer sends.
 *
 * Only the domains of the site are touched: a neighbour's cookie that shares
 * the partition is none of this site's business. A stale cookie is matched by
 * its full identity (host, name, path and scope); a same-named cookie under a
 * different domain or path is no reason to keep it.
 */
export interface StaleCleanupResult {
  /** Removals that were attempted and failed. */
  failed: number
  /** Stale cookies that were deliberately kept because a removal was unsafe. */
  kept: number
}

export async function removeStaleCookies(
  targetSession: Session,
  incoming: readonly IncomingCookieIdentity[],
  allowedDomains: readonly string[],
  preserveCookieNames: ReadonlySet<string>
): Promise<StaleCleanupResult> {
  let existingCookies: Electron.Cookie[]
  try {
    existingCookies = await targetSession.cookies.get({})
  } catch {
    Logger.warn('[SiteSessionImporter] Existing cookies could not be read for cleanup.')
    return { failed: 1, kept: 0 }
  }
  const incomingKeys = new Set(incoming.map((cookie) => cookie.key))
  const removals: Promise<boolean>[] = []
  let kept = 0

  for (const existing of existingCookies) {
    if (!isCookieDomainAllowed(existing.domain, allowedDomains)) continue
    // Guest-owned state is not the donor's to remove: the browser never had a
    // copy because the value was created inside the app.
    if (existing.name && preserveCookieNames.has(existing.name)) continue

    const host = domainHost(normalizeCookieDomain(existing.domain) ?? '')
    if (!host) continue
    if (isStillSent(existing, host, incomingKeys)) continue

    // Electron removes by URL and name, not by exact domain, path and scope.
    // A removal can therefore also delete a freshly imported namesake.
    if (doesRemovalConflictWithIncoming(existing, host, incoming)) {
      kept += 1
      Logger.warn(
        `[SiteSessionImporter] A stale cookie of "${host}" was kept because the removal API ` +
          `cannot target its identity without touching an imported namesake.`
      )
      continue
    }

    const domain = normalizeCookieDomain(existing.domain) ?? ''
    for (const url of cookieRemovalUrls(existing.domain, existing.path, existing.secure)) {
      removals.push(removeCookie(targetSession, url, existing.name, domain))
    }
  }

  return {
    failed: (await Promise.all(removals)).filter((isRemoved) => !isRemoved).length,
    kept
  }
}

/** Removes only the cookies whose full identity is in `keys`. */
export async function removeCookiesByKeys(
  targetSession: Session,
  keys: ReadonlySet<string>,
  allowedDomains: readonly string[]
): Promise<boolean> {
  if (keys.size === 0) return true
  let existingCookies: Electron.Cookie[]
  try {
    existingCookies = await targetSession.cookies.get({})
  } catch {
    return false
  }

  let hasFailed = false
  for (const cookie of existingCookies) {
    if (!isCookieDomainAllowed(cookie.domain, allowedDomains)) continue
    const key = electronCookieKey(cookie)
    if (!key || !keys.has(key)) continue
    const domain = normalizeCookieDomain(cookie.domain) ?? ''
    for (const url of cookieRemovalUrls(cookie.domain, cookie.path, cookie.secure)) {
      if (!(await removeCookie(targetSession, url, cookie.name, domain))) hasFailed = true
    }
  }
  return !hasFailed
}

/** Whether the final cookie store matches the snapshot for this site. */
export async function rollbackMatchesSnapshot(
  targetSession: Session,
  snapshot: readonly ExternalBrowserCookie[],
  allowedDomains: readonly string[]
): Promise<boolean> {
  let existing: Electron.Cookie[]
  try {
    existing = await targetSession.cookies.get({})
  } catch {
    return false
  }

  const finalByKey = new Map<string, Electron.Cookie>()
  for (const cookie of existing) {
    if (!isCookieDomainAllowed(cookie.domain, allowedDomains)) continue
    const key = electronCookieKey(cookie)
    if (!key) return false
    finalByKey.set(key, cookie)
  }

  const sameSite = (value: unknown): string => String(value ?? 'unspecified').toLowerCase()
  const doesExpirationMatch = (
    expected: ExternalBrowserCookie,
    actual: Electron.Cookie
  ): boolean => {
    if (typeof expected.expires !== 'number' || !Number.isFinite(expected.expires)) {
      return typeof actual.expirationDate !== 'number'
    }
    if (typeof actual.expirationDate !== 'number') return false
    return Math.abs(expected.expires - actual.expirationDate) <= 1
  }

  for (const expected of snapshot) {
    const key = externalCookieKey(expected)
    const actual = finalByKey.get(key)
    if (!actual) return false
    if (
      actual.value !== expected.value ||
      !!actual.secure !== !!expected.secure ||
      !!actual.httpOnly !== !!expected.httpOnly ||
      sameSite(actual.sameSite) !== sameSite(expected.sameSite) ||
      !doesExpirationMatch(expected, actual)
    ) {
      return false
    }
    finalByKey.delete(key)
  }

  // Anything left is a cookie the rollback failed to remove or an old cookie
  // the snapshot did not describe.
  return finalByKey.size === 0
}
