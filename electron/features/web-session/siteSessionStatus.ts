/**
 * The status of one site, derived from what the app knows about it.
 *
 * The derivation is a pure function of its input: no clock, no I/O, no
 * hidden state. The settings row renders the code it returns, so the order of
 * the checks is the order of the meaning:
 *
 *   - A switch that is off is the loudest fact: the app will not touch the
 *     site's cookies, no matter what the extension or the last import says.
 *   - An extension that is missing or too old makes every later result
 *     meaningless, so it outranks them.
 *   - Only then does the last import result speak, together with the site's
 *     verified auth mode. A cookie import is not a sign-in for every site:
 *     DeepSeek keeps its token in localStorage, so the row says "sign in
 *     required" instead of claiming a verified session.
 */

import type { SiteSessionAuthMode } from '../../../shared/constants/siteSessionAuth.js'
import type { SiteSessionStatusCode } from '../../../shared/types/siteSession.js'
import type { SiteSessionTargetState } from './siteSessionConfig.js'

/**
 * Whether the site's sign-in lives outside the cookie jar.
 *
 * A browser-storage or device-bound site cannot be authenticated by the cookie
 * bridge. The user has to sign in inside QuizLab; the row says so instead of
 * treating the cookie write as a completed login.
 */
function needsInAppSignIn(authMode: SiteSessionAuthMode): boolean {
  return authMode === 'browser_storage' || authMode === 'device_bound'
}

export function deriveSiteSessionStatus(input: {
  enabled: boolean
  extensionConnected: boolean
  extensionVersionOk: boolean
  lastResult: SiteSessionTargetState['lastResult']
  hasLocalSession: boolean
  /**
   * The site's verified auth mechanism. Defaults to `cookies` for callers
   * that predate the auth table; the service always passes the real value.
   */
  authMode?: SiteSessionAuthMode
}): SiteSessionStatusCode {
  const authMode = input.authMode ?? 'cookies'

  if (!input.enabled) {
    // The import is off: the session the app holds is either the user's own
    // manual login or nothing at all. Local cookie data is not proof of a
    // verified sign-in, so the row uses the neutral `manual_session` label.
    return input.hasLocalSession ? 'manual_session' : 'signed_out'
  }

  if (!input.extensionConnected) return 'extension_missing'
  if (!input.extensionVersionOk) return 'extension_outdated'

  switch (input.lastResult) {
    case 'permission_missing':
      return 'permission_missing'
    case 'no_cookies':
      return 'no_cookies_in_browser'
    case 'failed':
      return 'import_failed'
    case 'imported':
      if (authMode === 'cookies') return 'imported'
      if (needsInAppSignIn(authMode)) return 'sign_in_required'
      // OAuth/SSO and unverified sites may work with cookies, but this build
      // has no proof of a signed-in session. Do not call it verified.
      return 'imported_unverified'
    default:
      // The import is on and the extension is ready, but nothing has been
      // imported yet: the user still has to sign in to the site in Chrome.
      return 'extension_connected'
  }
}
