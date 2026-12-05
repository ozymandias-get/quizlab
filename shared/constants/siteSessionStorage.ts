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
 * The key must match the allowlist exactly. Trimming would accept
 * `" userToken "` and then write that different key into the partition, which
 * is not the key the site reads. A key with surrounding whitespace is rejected.
 */
export function isAllowedSiteSessionStorageKey(siteId: string, key: string): boolean {
  if (typeof key !== 'string' || key.length === 0) return false
  if (PROHIBITED_KEYS.has(key)) return false
  return getSiteSessionStorageKeys(siteId).includes(key)
}

/**
 * The storage limits, in UTF-8 bytes.
 *
 * The packet parser measures bytes, not JavaScript string length: a string of
 * 32K multi-byte characters is much larger than a 32K-byte value. The
 * extension measures the same way so a value it sends is not refused by the app.
 */
export const MAX_SITE_SESSION_STORAGE_KEY_LENGTH = 128
export const MAX_SITE_SESSION_STORAGE_VALUE_LENGTH = 32 * 1024
/** The largest number of entries one site may carry. */
export const MAX_SITE_SESSION_STORAGE_ENTRIES = 16
/** The largest combined key + value size of one site's storage packet, in bytes. */
export const MAX_SITE_SESSION_STORAGE_TOTAL_LENGTH = 48 * 1024
