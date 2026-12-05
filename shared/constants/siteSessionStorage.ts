/**
 * The browser storage keys a site needs for its sign-in.
 *
 * The cookie bridge can only carry cookies. A site whose sign-in lives in
 * `localStorage` needs its own small allowlist: reading the whole storage would
 * copy analytics, cached conversations and unrelated personal data, and writing
 * arbitrary keys into a partition would let a compromised extension plant data
 * the app never asked for.
 *
 * A site without an entry has no storage transfer. Adding an entry is a
 * deliberate, site-specific decision; the keys must be verified against a real
 * sign-in before they are shipped.
 *
 * DeepSeek keeps the sign-in token in `userToken`. The companion keys are the
 * small set the web app writes next to it; they are copied so the token is not
 * restored without the rest of its session context. The list is intentionally
 * narrow and must be re-checked when DeepSeek changes its storage layout.
 */
const SITE_SESSION_STORAGE_KEYS: Readonly<Record<string, readonly string[]>> = {
  deepseek: ['userToken', 'settingsJwt', 'smidV2', 'deepseek-device-id:chat']
}

const PROHIBITED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * The storage keys of a site, or an empty list when it has no storage transfer.
 *
 * `Object.hasOwn` keeps prototype-chain ids from resolving to a list; a custom
 * site id is user data and is not trusted to be a key of this table.
 */
export function getSiteSessionStorageKeys(siteId: string): readonly string[] {
  if (!Object.hasOwn(SITE_SESSION_STORAGE_KEYS, siteId)) return []
  return SITE_SESSION_STORAGE_KEYS[siteId] ?? []
}

/**
 * Whether a key may be read from the browser and written into a partition.
 *
 * The allowlist is the first gate; this one also rejects keys that could modify
 * an object prototype if a caller ever passed the key to a plain object.
 */
export function isAllowedSiteSessionStorageKey(siteId: string, key: string): boolean {
  const normalized = typeof key === 'string' ? key.trim() : ''
  if (!normalized || PROHIBITED_KEYS.has(normalized)) return false
  return getSiteSessionStorageKeys(siteId).includes(normalized)
}

/** The largest key and value the bridge accepts for one storage entry. */
export const MAX_SITE_SESSION_STORAGE_KEY_LENGTH = 128
export const MAX_SITE_SESSION_STORAGE_VALUE_LENGTH = 32 * 1024
/** The largest number of entries one site may carry. */
export const MAX_SITE_SESSION_STORAGE_ENTRIES = 16
/** The largest combined key + value size of one site's storage packet. */
export const MAX_SITE_SESSION_STORAGE_TOTAL_LENGTH = 48 * 1024
