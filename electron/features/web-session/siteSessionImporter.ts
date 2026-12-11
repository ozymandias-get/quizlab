/**
 * Per-site cookie import.
 *
 * The Chrome extension hands over the cookies of one site; this module writes
 * them into that site's own Electron session partition and drops the cookies of
 * the same site that the browser no longer sends.
 *
 * The safety of the whole feature rests on one rule: a cookie is written only
 * when its domain belongs to the site that is being imported. The allowed
 * domains are a parameter and never a global — the caller passes the target's
 * own domain list — so a cookie of another site can neither be written into
 * this session nor be deleted from it. The rule itself lives in
 * `siteSessionCookies.ts`, which the router and the wipe read as well.
 *
 * The rules about how a cookie is written (host-only vs. domain-wide, the
 * scheme, the expiry) come from the Google-only implementation this feature
 * generalises; they live in `siteSessionCookieIdentity.ts`, and the operations
 * on the session's cookie jar in `siteSessionCookieStore.ts`.
 */
import type { Session } from 'electron'

import { Logger } from '../../core/logger.js'
import {
  buildElectronCookiePayload,
  cookieKey,
  electronCookieKey,
  type ExternalBrowserCookie,
  externalCookieKey,
  packetScope,
  toExternalCookie
} from './siteSessionCookieIdentity.js'
import { domainHost, isCookieDomainAllowed, normalizeCookieDomain } from './siteSessionCookies.js'
import {
  flushStorage,
  type IncomingCookieIdentity,
  removeCookiesByKeys,
  removeStaleCookies,
  rollbackMatchesSnapshot,
  writeCookie
} from './siteSessionCookieStore.js'

export type { ExternalBrowserCookie } from './siteSessionCookieIdentity.js'

export interface ImportExternalCookiesOptions {
  /**
   * Snapshot the target before writing and restore it when any cookie fails.
   *
   * Used by the Chrome bridge: a half-written packet must not leave a session
   * that mixes the old and the new state.
   */
  rollbackOnPartialFailure?: boolean
  /**
   * Cookie names the guest owns and the donor must not touch.
   *
   * A page hosted in the app keeps its own layout preferences in cookies
   * (ChatGPT's `codex_sidebar_state` is the one this was found with). Those
   * names are skipped on write *and* on stale cleanup: importing the browser's
   * copy re-opens a panel the user closed here, and the cleanup would otherwise
   * delete a value the app created because the donor never had it. Identity
   * cookies are not in this list and keep being mirrored.
   */
  preserveCookieNames?: readonly string[]
}

export interface ImportExternalCookiesResult {
  imported: number
  failed: number
  rolledBack?: boolean
  rollbackFailed?: boolean
  /**
   * The rollback snapshot could not be read, so the import was refused before
   * anything was written.
   *
   * Deliberately not `rollbackFailed`: no cookie was touched, so the session is
   * in its original state and a quarantine would lock the site out for a
   * temporary read failure.
   */
  snapshotUnavailable?: boolean
  /** Cookies reached the store but the explicit disk flush failed. */
  flushFailed?: boolean
  /**
   * Cookies of the same identity that were replaced by the last value in the
   * packet. They were not written twice.
   */
  duplicatesDropped?: number
  /**
   * Whether the packet adds or removes a cookie identity compared with the
   * session the import started from.
   *
   * A value-only change (Google rotates `__Secure-1PSIDTS` and the `*CC`
   * tokens) is not an identity change. The bridge uses this to reload the open
   * views of the site exactly when the set of cookies changed — a sign-in, a
   * sign-out or an account switch — and not on every rotation.
   *
   * Only reported when the target was snapshotted before the write; without a
   * snapshot the comparison has no baseline.
   */
  identitySetChanged?: boolean
  /**
   * Stale cookies that were deliberately kept because Electron's removal API
   * cannot target their identity without touching an imported namesake.
   *
   * The import still succeeds; this is reported so the caller can show that the
   * session is not an exact mirror of the browser.
   */
  staleCookiesKept?: number
  /**
   * Distinct guest-owned cookie names (see `preserveCookieNames`) left as the
   * partition had them. Reported so a caller can show that the session is not
   * an exact mirror of the browser.
   */
  preserved?: number
}

/** The outcome of restoring the cookies the session held before an import. */
interface SnapshotRestoreResult {
  failed: boolean
  flushFailed: boolean
}

/**
 * Restores the snapshot of a session after a write or a flush failed.
 *
 * A rollback is only trusted when it could be verified and flushed: a restore
 * that lives in memory but not on disk is exactly the state a restart would
 * break.
 */
async function restoreSnapshot(
  targetSession: Session,
  snapshot: readonly ExternalBrowserCookie[],
  writes: readonly { key: string }[],
  allowedDomains: readonly string[],
  preserveCookieNames: ReadonlySet<string>
): Promise<SnapshotRestoreResult> {
  const snapshotKeys = new Set(snapshot.map(externalCookieKey))
  const newOnlyKeys = new Set(
    writes.map((write) => write.key).filter((key) => !snapshotKeys.has(key))
  )
  const restoredImport = await importExternalCookies(targetSession, [...snapshot], allowedDomains, {
    preserveCookieNames: [...preserveCookieNames]
  })
  const hasBeenRemoved = await removeCookiesByKeys(targetSession, newOnlyKeys, allowedDomains)
  const hasSnapshotBeenRestored = await rollbackMatchesSnapshot(
    targetSession,
    snapshot,
    allowedDomains
  )
  const hasFlushFailed = await flushStorage(targetSession, ' after a rollback')
  return {
    failed:
      restoredImport.failed > 0 ||
      restoredImport.flushFailed === true ||
      !hasBeenRemoved ||
      !hasSnapshotBeenRestored ||
      hasFlushFailed,
    flushFailed: hasFlushFailed
  }
}

/**
 * Writes the cookies of one site into that site's session.
 *
 * `allowedDomains` is the domain list of the target: a cookie whose domain is
 * outside it is not written at all — not written elsewhere, not logged.
 *
 * The return value counts the outcome: `imported` cookies made it into the
 * session, `failed` ones were rejected by Chromium or refused before writing.
 */
export async function importExternalCookies(
  targetSession: Session,
  cookies: ExternalBrowserCookie[],
  allowedDomains: readonly string[],
  options: ImportExternalCookiesOptions = {}
): Promise<ImportExternalCookiesResult> {
  // One write per cookie identity. A packet can name the same cookie twice:
  // the same host, name, path and scope with a different value, a different
  // secure flag or a different expiry. Two concurrent `cookies.set` calls for
  // the same identity would race inside the cookie store, and the final jar
  // would depend on the order the network service happened to use. The last
  // value of the packet wins, and every other identity — a host-only and a
  // domain-wide cookie of the same name are two of them — is still written in
  // parallel.
  const writeByIdentity = new Map<
    string,
    { payload: Electron.CookiesSetDetails; domain: string; key: string }
  >()
  const refusedByDomain = new Map<string, number>()
  const preserveCookieNames = new Set(options.preserveCookieNames ?? [])
  const preservedNames = new Set<string>()
  let duplicatesDropped = 0

  for (const cookie of cookies) {
    const domain = normalizeCookieDomain(cookie.domain)
    // A cookie of another site is not ours: it is neither written nor logged.
    if (!domain || !isCookieDomainAllowed(domain, allowedDomains)) continue

    // Guest-owned layout state is not mirrored from the donor. The packet's
    // copy would overwrite whatever the user chose inside the app, and the
    // stale cleanup below must not treat its absence from the donor as a
    // deletion either.
    const cookieName = typeof cookie.name === 'string' ? cookie.name.trim() : ''
    if (cookieName && preserveCookieNames.has(cookieName)) {
      preservedNames.add(cookieName)
      continue
    }

    const payload = buildElectronCookiePayload(cookie, allowedDomains)
    if (!payload) {
      // The cookie belongs to the site but cannot be written.
      refusedByDomain.set(domain, (refusedByDomain.get(domain) ?? 0) + 1)
      continue
    }

    const host = domainHost(domain)
    const key = cookieKey(host, payload.name, payload.path, packetScope(domain))
    if (writeByIdentity.has(key)) duplicatesDropped += 1
    // A replaced entry keeps the position of its last occurrence, which makes
    // the order of the unique writes deterministic.
    writeByIdentity.delete(key)
    writeByIdentity.set(key, { payload, domain, key })
  }

  for (const [domain, count] of refusedByDomain) {
    Logger.warn(
      `[SiteSessionImporter] ${count} cookie(s) of "${domain}" were refused: they carry no usable name.`
    )
  }
  if (duplicatesDropped > 0) {
    Logger.warn(
      `[SiteSessionImporter] ${duplicatesDropped} duplicate cookie identity(s) were dropped; ` +
        `the last value of the packet was written.`
    )
  }

  const writes = [...writeByIdentity.values()]
  const refusedCount = [...refusedByDomain.values()].reduce((sum, count) => sum + count, 0)

  // A rollback without a snapshot would be a guess. If the target cannot be
  // read, fail closed instead of writing cookies that can never be undone.
  let snapshot: ExternalBrowserCookie[] | null = null
  /**
   * The cookie identities the session held before the write, or null when the
   * session could not be read (or a scope could not be told apart).
   */
  let snapshotIdentityKeys: Set<string> | null = null
  if (options.rollbackOnPartialFailure && writes.length > 0) {
    try {
      const existing = await targetSession.cookies.get({})
      const siteCookies = existing.filter((cookie) =>
        isCookieDomainAllowed(cookie.domain, allowedDomains)
      )
      snapshot = siteCookies.map(toExternalCookie)
      // Preserved cookies are the guest's own layout state: the packet never
      // writes them, so they must not make every import look like a change.
      const compared = siteCookies.filter(
        (cookie) => !cookie.name || !preserveCookieNames.has(cookie.name)
      )
      const keys = compared.map(electronCookieKey)
      // A scope the session cannot report would make the comparison drift on
      // every push; no comparison is better than a reload loop.
      if (keys.every((key): key is string => key !== null)) {
        snapshotIdentityKeys = new Set(keys)
      }
    } catch {
      Logger.warn(
        '[SiteSessionImporter] The target could not be read for a rollback snapshot; refusing the import.'
      )
      return {
        imported: 0,
        failed: writes.length + refusedCount,
        // Nothing has been written, so this is not a failed rollback: the
        // caller must not quarantine a session that was never touched.
        rolledBack: false,
        snapshotUnavailable: true
      }
    }
  }

  let hasIdentitySetChanged: boolean | undefined
  if (snapshotIdentityKeys) {
    const incomingKeys = new Set(writes.map((write) => write.key))
    hasIdentitySetChanged =
      incomingKeys.size !== snapshotIdentityKeys.size ||
      [...incomingKeys].some((key) => !snapshotIdentityKeys.has(key)) ||
      [...snapshotIdentityKeys].some((key) => !incomingKeys.has(key))
  }

  const outcomes = await Promise.all(
    writes.map((write) => writeCookie(targetSession, write.payload, write.domain))
  )
  const imported = outcomes.filter(Boolean).length
  let failed = outcomes.length - imported + refusedCount

  const incoming: IncomingCookieIdentity[] = []
  for (const [index, hasBeenWritten] of outcomes.entries()) {
    if (!hasBeenWritten) continue
    const write = writes[index]
    const host = domainHost(write.domain)
    incoming.push({
      key: write.key,
      host,
      name: write.payload.name ?? '',
      path: write.payload.path || '/'
    })
  }

  // Only a complete write is a reliable basis for deleting old cookies. A
  // cleanup failure is part of the same import transaction: it must roll back
  // together with a partial write instead of reporting a half-changed session.
  let staleCookiesKept = 0
  if (imported > 0 && failed === 0) {
    const cleanup = await removeStaleCookies(
      targetSession,
      incoming,
      allowedDomains,
      preserveCookieNames
    )
    failed += cleanup.failed
    staleCookiesKept = cleanup.kept
  }

  const preserved = preservedNames.size
  const result = (): ImportExternalCookiesResult => ({
    imported,
    failed,
    ...(hasIdentitySetChanged === true ? { identitySetChanged: true } : {}),
    ...(duplicatesDropped > 0 ? { duplicatesDropped } : {}),
    ...(staleCookiesKept > 0 ? { staleCookiesKept } : {}),
    ...(preserved > 0 ? { preserved } : {})
  })
  const rolledBackResult = (
    rollback: Awaited<ReturnType<typeof restoreSnapshot>>,
    hasFlushFailed: boolean
  ): ImportExternalCookiesResult => ({
    ...result(),
    rolledBack: true,
    rollbackFailed: rollback.failed,
    ...(hasFlushFailed ? { flushFailed: true } : {})
  })

  if (failed > 0 && options.rollbackOnPartialFailure && snapshot !== null) {
    const rollback = await restoreSnapshot(
      targetSession,
      snapshot,
      writes,
      allowedDomains,
      preserveCookieNames
    )
    Logger.warn(
      `[SiteSessionImporter] ${failed} cookie(s) could not be written or cleaned up; ` +
        `rolled back ${rollback.failed ? 'incompletely' : 'to the previous session'}.`
    )
    return rolledBackResult(rollback, rollback.flushFailed)
  }

  if (failed > 0) {
    Logger.warn(`[SiteSessionImporter] ${failed} cookie(s) could not be written or cleaned up.`)
  }
  if (staleCookiesKept > 0) {
    Logger.warn(
      `[SiteSessionImporter] ${staleCookiesKept} stale cookie(s) were kept because the removal ` +
        `API cannot target their identity safely.`
    )
  }

  const hasFlushFailed = await flushStorage(targetSession, '')
  if (hasFlushFailed && options.rollbackOnPartialFailure && snapshot !== null) {
    // The cookies reached the store but could not be written to disk. A
    // restart may therefore load the old state while the user was told that
    // the session was imported. The import is undone and the restored state is
    // flushed as well; only a verified rollback is reported as such.
    const rollback = await restoreSnapshot(
      targetSession,
      snapshot,
      writes,
      allowedDomains,
      preserveCookieNames
    )
    Logger.warn(
      `[SiteSessionImporter] The import could not be flushed to disk; ` +
        `rolled back ${rollback.failed ? 'incompletely' : 'to the previous session'}.`
    )
    return rolledBackResult(rollback, true)
  }

  return { ...result(), ...(hasFlushFailed ? { flushFailed: true } : {}) }
}
