/**
 * The protocol the Chrome extension and the app agree on.
 *
 * The extension names the version it speaks on every request, and the app
 * reports its own in the site list. A mismatch tells the user to reload the
 * extension instead of leaving a connected extension that never imports.
 *
 * Version 3 added the Chrome profile id and name to every request, so the app
 * can run one extension instance per browser profile and select the source.
 *
 * Version 4 added the permanent profile number, the custom-name endpoint and
 * the revocation contract: a removed profile is refused with `profile_revoked`
 * and can only come back through an explicit re-pair.
 *
 * The release and development builds share this version. The health answer also
 * names the environment (`dev`/`prod`) and the extension names its own in a
 * request header; both fields are additive, so an older extension that ignores
 * them keeps working against the app it was paired with.
 */
export const SITE_SESSION_PROTOCOL_VERSION = 4

/**
 * The bridge route that gives a profile a custom name, or clears it.
 *
 * The body is signed together with the profile id and the path. A heartbeat
 * never posts here, so a stale name in a header cannot overwrite the app's
 * authoritative name.
 */
export const PROFILE_NAME_PATH = '/api/profile/name'

/**
 * The bridge route that re-registers a revoked profile after an explicit pair.
 *
 * The request has to sign a one-time challenge the health answer issued for the
 * revoked id. An ordinary request of the old copy cannot clear the tombstone.
 */
export const PROFILE_REPAIR_PATH = '/api/profile/repair'

/** The error a revoked profile gets instead of a normal answer. */
export const PROFILE_REVOKED_ERROR = 'profile_revoked'
