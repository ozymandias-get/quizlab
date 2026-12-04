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
 *   - Only then does the last transfer result speak.
 *
 * A site's auth mode describes how its sign-in is stored; it does not describe
 * whether the user is signed in right now. A completed cookie transfer is
 * therefore reported as a transfer, never as a verified sign-in. The app has no
 * reliable, per-site login probe, so the neutral "not verified" states are the
 * truthful ones. In particular, a browser-storage site is not permanently
 * marked "sign in required": after the user signs in inside QuizLab the row
 * must not keep claiming that the sign-in is still missing.
 */

import type { SiteSessionAuthMode } from '../../../shared/constants/siteSessionAuth.js'
import type { SiteSessionStatusCode } from '../../../shared/types/siteSession.js'
import type { SiteSessionTargetState } from './siteSessionConfig.js'

export function deriveSiteSessionStatus(input: {
  enabled: boolean
  extensionConnected: boolean
  extensionVersionOk: boolean
  lastResult: SiteSessionTargetState['lastResult']
  /**
   * Whether the partition holds at least one cookie of this site.
   *
   * This is local cookie data, not proof of a verified sign-in. It is only
   * used to tell "some local data exists" from "there is nothing at all".
   */
  hasLocalCookieData: boolean
  /**
   * The site's verified auth mechanism. It is required so a new caller cannot
   * silently fall back to the cookie success path; an unverified site must pass
   * `unknown`.
   */
  authMode: SiteSessionAuthMode
}): SiteSessionStatusCode {
  if (!input.enabled) {
    // The import is off: the app holds either local cookie data or nothing.
    // Local data is not proof of a verified sign-in, so the row uses the
    // neutral `manual_session` label instead of claiming a login.
    return input.hasLocalCookieData ? 'manual_session' : 'signed_out'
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
      // A cookie write is a transfer result, not a sign-in. Even a known
      // cookie site can be signed out or on a different account inside the
      // app; the row must not turn the transfer into a verified session.
      return input.authMode === 'cookies' ? 'imported' : 'imported_unverified'
    default:
      // The import is on and the extension is ready, but nothing has been
      // imported yet: the user still has to sign in to the site in Chrome.
      return 'extension_connected'
  }
}
