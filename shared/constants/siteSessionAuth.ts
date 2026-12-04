/**
 * How a site keeps the web session that QuizLab imports.
 *
 * The cookie bridge can only copy cookies. A site whose sign-in lives in
 * `localStorage`, `sessionStorage`, `IndexedDB`, or a browser/device-bound key
 * cannot be authenticated by that copy, even when the cookie import itself
 * succeeds. Saying "imported" for those sites would describe the transfer and
 * not the sign-in, which is exactly the false success this table prevents.
 *
 * The table is deliberately conservative:
 *
 *   - `cookies` is used only for the sites whose cookie path this build has
 *     already exercised end to end.
 *   - `browser_storage` is a verified non-cookie sign-in. The bridge does not
 *     copy the storage: the user signs in inside QuizLab instead.
 *   - `oauth`, `device_bound` and `unknown` are not claimed as cookie-only
 *     successes. The row tells the user that the sign-in could not be verified.
 *
 * The table describes the mechanism, not the current login state. It never
 * turns a completed cookie write into "signed in" or "signed out"; those need a
 * reliable per-site verifier that this build does not have.
 *
 * A new site starts as `unknown` until its mechanism has actually been checked.
 * Adding an entry here is a verification result, not a guess.
 */
export type SiteSessionAuthMode =
  'cookies' | 'browser_storage' | 'oauth' | 'device_bound' | 'unknown'

/**
 * The sites whose session mechanism this build has verified.
 *
 * Google and ChatGPT are the cookie paths the existing importer was built and
 * tested for. DeepSeek keeps its sign-in in `localStorage.userToken`; a cookie
 * import leaves the app signed out, so it is marked as a browser-storage site.
 * Every other site is `unknown` until it is checked the same way.
 */
const VERIFIED_AUTH_MODES: Readonly<Record<string, SiteSessionAuthMode>> = {
  google: 'cookies',
  chatgpt: 'cookies',
  deepseek: 'browser_storage'
}

/**
 * The verified auth mode of a site, or `unknown` when it has not been checked.
 *
 * `Object.hasOwn` keeps prototype-chain ids from resolving to a mode; a custom
 * site id is data from the user's catalogue and is not trusted to be a key of
 * this table.
 */
export function getSiteSessionAuthMode(siteId: string): SiteSessionAuthMode {
  if (!Object.hasOwn(VERIFIED_AUTH_MODES, siteId)) return 'unknown'
  return VERIFIED_AUTH_MODES[siteId] ?? 'unknown'
}

/** The verified auth modes, exposed for the catalogue audit and its tests. */
export function listVerifiedSiteSessionAuthModes(): Readonly<Record<string, SiteSessionAuthMode>> {
  return VERIFIED_AUTH_MODES
}
