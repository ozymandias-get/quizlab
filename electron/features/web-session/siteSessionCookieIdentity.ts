/**
 * What a cookie is, on the way between the browser and a session.
 *
 * The importer, the stale cleanup and the rollback all have to agree on when
 * two cookies are the same one. That answer is here: a cookie's identity is
 * its host, its name, its path and its scope (host-only or domain-wide), and
 * the two sides of the transfer spell some of those differently. The payload a
 * cookie is written as — the scheme, the domain and the expiry — is built here
 * too, because getting it wrong is what turns a host-only cookie into a
 * domain-wide one.
 */
import { domainHost, isCookieDomainAllowed, normalizeCookieDomain } from './siteSessionCookies.js'

/** A cookie as the Chrome extension reports it. */
export interface ExternalBrowserCookie {
  name: string
  value: string
  domain: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'Strict' | 'Lax' | 'None' | 'Unspecified'
  expires?: number
}

/**
 * The scope of a cookie: a host-only cookie or a domain-wide one.
 *
 * The scope is part of the identity of a cookie: a host-only cookie and a
 * domain-wide cookie of the same name and path are two different cookies, and
 * Chromium sends both of them.
 */
type CookieScope = 'host' | 'domain'

/**
 * The scope of a cookie the browser sends.
 *
 * The browser marks a domain-wide cookie with a leading dot in its domain; a
 * host-only cookie carries the bare host.
 */
export function packetScope(domain: string): CookieScope {
  return domain.startsWith('.') ? 'domain' : 'host'
}

/**
 * The scope of a cookie the session holds.
 *
 * Electron reports the scope in `hostOnly`. When the flag is missing the two
 * scopes cannot be told apart, and the caller keeps the cookie rather than
 * deleting a session the user may still need.
 */
export function sessionScope(cookie: Electron.Cookie): CookieScope | 'unknown' {
  if (cookie.hostOnly === true) return 'host'
  if (cookie.hostOnly === false) return 'domain'
  return 'unknown'
}

/**
 * The identity of a cookie inside a session: host, name and path.
 *
 * The host drops the leading dot of the domain, because the scope carries that
 * difference on its own and the two sides of the transfer do not have to
 * agree on how they spell it.
 */
function cookieIdentity(host: string, name: string | undefined, path: string | undefined): string {
  return `${host}::${(name ?? '').trim()}::${path || '/'}`
}

/** The identity of a cookie including its scope. */
export function cookieKey(
  host: string,
  name: string | undefined,
  path: string | undefined,
  scope: CookieScope
): string {
  return `${cookieIdentity(host, name, path)}::${scope}`
}

/** The identity of a browser-reported cookie. */
export function externalCookieKey(cookie: ExternalBrowserCookie): string {
  const domain = normalizeCookieDomain(cookie.domain) ?? ''
  return cookieKey(domainHost(domain), cookie.name, cookie.path, packetScope(domain))
}

/** The identity of a cookie already in the target session. */
export function electronCookieKey(cookie: Electron.Cookie): string | null {
  const host = domainHost(normalizeCookieDomain(cookie.domain) ?? '')
  const scope = sessionScope(cookie)
  if (!host || scope === 'unknown') return null
  return cookieKey(host, cookie.name, cookie.path, scope)
}

/** Rewrites an Electron cookie as the browser-shaped cookie the importer reads. */
export function toExternalCookie(cookie: Electron.Cookie): ExternalBrowserCookie {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.hostOnly
      ? domainHost(cookie.domain ?? '')
      : cookie.hostOnly === false && cookie.domain
        ? `.${domainHost(cookie.domain)}`
        : (cookie.domain ?? ''),
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite:
      cookie.sameSite === 'lax'
        ? 'Lax'
        : cookie.sameSite === 'strict'
          ? 'Strict'
          : cookie.sameSite === 'no_restriction'
            ? 'None'
            : 'Unspecified',
    expires: cookie.expirationDate
  }
}

function normalizeSameSite(
  sameSite: ExternalBrowserCookie['sameSite']
): Electron.CookiesSetDetails['sameSite'] {
  if (sameSite === 'Lax') return 'lax'
  if (sameSite === 'Strict') return 'strict'
  if (sameSite === 'None') return 'no_restriction'
  return 'unspecified'
}

/**
 * One spelling for both SameSite vocabularies.
 *
 * An import writes with the browser's word (`None`) while the session reports
 * Electron's (`no_restriction`). Comparing the raw values makes every
 * `SameSite=None` cookie look unrestored, so a rollback verification has to
 * fold both sides into this vocabulary first.
 */
export function canonicalSameSite(value: unknown): 'none' | 'lax' | 'strict' | 'unspecified' {
  const raw = String(value ?? 'unspecified').toLowerCase()
  if (raw === 'none' || raw === 'no_restriction') return 'none'
  if (raw === 'lax') return 'lax'
  if (raw === 'strict') return 'strict'
  return 'unspecified'
}

/**
 * The Electron payload of a browser cookie, or null when the cookie cannot be
 * written.
 *
 * A null payload is a refusal: the cookie carries no usable name, or it is
 * not one of the site's own cookies.
 */
export function buildElectronCookiePayload(
  cookie: ExternalBrowserCookie,
  allowedDomains: readonly string[]
): Electron.CookiesSetDetails | null {
  const domain = normalizeCookieDomain(cookie.domain)
  const name = typeof cookie.name === 'string' ? cookie.name.trim() : ''
  if (!domain || !name) return null
  if (!isCookieDomainAllowed(domain, allowedDomains)) return null

  const host = domainHost(domain)
  if (!host) return null
  if (
    cookie.path !== undefined &&
    (typeof cookie.path !== 'string' || !cookie.path.startsWith('/'))
  ) {
    return null
  }
  const cookiePath = cookie.path || '/'
  const payload: Electron.CookiesSetDetails = {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${cookiePath}`,
    name,
    value: cookie.value,
    path: cookiePath,
    secure: !!cookie.secure,
    httpOnly: !!cookie.httpOnly,
    sameSite: normalizeSameSite(cookie.sameSite)
  }

  // Electron normalises an explicit domain with a leading dot, which turns
  // host-only cookies into domain cookies. Preserve host-only cookies by
  // omitting `domain` unless the source cookie was already scoped broadly.
  if (domain.startsWith('.')) {
    payload.domain = domain
  }

  if (typeof cookie.expires === 'number' && Number.isFinite(cookie.expires) && cookie.expires > 0) {
    // Normalize seconds vs milliseconds: Unix timestamps in seconds are
    // ~1.5B-2B (year 2020-2035). Millisecond timestamps would be ~1.5T-2T.
    // If the value is > 1e12 (year 5138+), it is likely milliseconds.
    const expires =
      cookie.expires > 1e12 ? Math.floor(cookie.expires / 1000) : Math.floor(cookie.expires)
    payload.expirationDate = expires
  }

  return payload
}
