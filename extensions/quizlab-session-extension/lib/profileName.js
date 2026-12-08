/**
 * The display name of this Chrome profile, shared by the service worker
 * (`background.js`, via `importScripts`) and the side panel (`sidepanel.js`,
 * via a script tag loaded before it) so the two surfaces can never disagree
 * about what a normalized name is.
 *
 * Both contexts declare these names in their global scope; neither consumer
 * may redeclare them.
 */

/** The name shown until the app reports a numbered profile. */
const DEFAULT_PROFILE_NAME = 'Chrome'

/** The longest profile name either surface will show or send. */
const MAX_PROFILE_NAME_LENGTH = 60

/** A name the popup may show and the app may display. */
function normalizeProfileName(value) {
  if (typeof value !== 'string') return ''
  return value.trim().replaceAll(/\s+/g, ' ').slice(0, MAX_PROFILE_NAME_LENGTH)
}
