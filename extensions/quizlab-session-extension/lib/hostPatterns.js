/**
 * Host-permission helpers shared by the service worker and the side panel.
 *
 * Loaded as a classic script: `importScripts('lib/hostPatterns.js')` in the
 * service worker and a `<script>` tag before `sidepanel.js` in the panel. Both
 * contexts need the same answer to "which schemes may I read a host's cookies
 * under?", so the logic lives here once instead of in two drifting copies.
 */

/** The host patterns the extension manifest declares. */
function manifestHostPatterns() {
  try {
    const manifest = chrome.runtime && chrome.runtime.getManifest()
    const patterns = manifest && manifest.host_permissions
    return Array.isArray(patterns) ? patterns : []
  } catch {
    return []
  }
}

/** The bare host of a match pattern, or an empty string. */
function patternHostOf(pattern) {
  try {
    return new URL(pattern).hostname.toLowerCase().replace(/^\*\./, '')
  } catch {
    return ''
  }
}

/** The URL scheme of a match pattern, or an empty string. */
function patternSchemeOf(pattern) {
  try {
    return new URL(pattern).protocol.replace(/:$/, '')
  } catch {
    return ''
  }
}

/** Whether a host is the pattern host itself or one of its subdomains. */
function hostIsCovered(host, patternHost) {
  return host === patternHost || host.endsWith(`.${patternHost}`)
}

/**
 * The URL schemes the manifest declares for a host.
 *
 * The cookies API filters every cookie by the permission held for the URL the
 * cookie would be sent to: a `Secure` cookie is read under https, a plain one
 * under http. Google's session cookies (`SID`, `HSID`, `APISID`, `SIDCC`) are
 * plain, so a manifest that declares only the https pattern can never see them
 * and the packet would be silently incomplete. The schemes are read from the
 * manifest instead of a table here, so a site that needs http access declares
 * it where its host permissions live. A site requested through the optional
 * wildcard has no manifest pattern of its own; it is read under https like
 * every other site.
 */
function declaredSchemes(host) {
  const schemes = new Set()
  for (const pattern of manifestHostPatterns()) {
    const coveredHost = patternHostOf(pattern)
    if (!coveredHost || !hostIsCovered(host, coveredHost)) continue
    const scheme = patternSchemeOf(pattern)
    if (scheme) schemes.add(scheme)
  }
  if (schemes.size === 0) schemes.add('https')
  return [...schemes]
}
