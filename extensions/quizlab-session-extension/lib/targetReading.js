/**
 * How one site's cookies and allowlisted storage entries are read: cookie
 * identity and normalization, the host-permission proof, and the bounded
 * localStorage read (including its temporary tab).
 *
 * Loaded by `background.js` with `importScripts` at the exact point this code
 * used to sit inline (after the pairing helpers, before the packet builder),
 * so declaration order is unchanged. Both files share one global lexical
 * scope in the worker: the only names this file borrows from `background.js`
 * are the `errorMessage` logger helper, and `declaredSchemes` comes from
 * `lib/hostPatterns.js`, which `background.js` loads first. This file must
 * not gain top-level executable statements beyond its constants.
 * The `vm` contract tests evaluate the files in the same order.
 */
/** The identity of a cookie: host, name, path and scope. */
function cookieIdentity(cookie) {
  const domain = typeof cookie.domain === 'string' ? cookie.domain.trim().toLowerCase() : ''
  const host = domain.replace(/^\.+/, '')
  const scope = domain.startsWith('.') ? 'domain' : 'host'
  const name = typeof cookie.name === 'string' ? cookie.name : ''
  const path = typeof cookie.path === 'string' && cookie.path ? cookie.path : '/'
  return `${host}::${name}::${path}::${scope}`
}

/**
 * The spellings a domain has to be queried with.
 *
 * Chrome matches the domain attribute of a cookie exactly: a query for
 * `.chatgpt.com` returns the domain-wide cookies of the site and nothing else.
 * The host-only cookies of the same site only come back when the host is
 * queried without the leading dot. Both spellings are therefore always asked
 * for — a domain that is written without a leading dot still has a
 * domain-wide spelling.
 */
function domainSpellings(domain) {
  const trimmed = typeof domain === 'string' ? domain.trim().toLowerCase() : ''
  const host = trimmed.replace(/^\.+/, '')
  if (!host) return []
  return trimmed.startsWith('.') ? [trimmed, host] : [host, `.${host}`]
}

async function readCookies(domain) {
  try {
    const found = await chrome.cookies.getAll({ domain })
    return Array.isArray(found) ? found : []
  } catch (error) {
    console.warn(
      '[Quizlab Bridge] The cookies of',
      domain,
      'could not be read:',
      errorMessage(error)
    )
    throw error
  }
}

/**
 * Whether the extension may read a host at all.
 *
 * A check that fails is a check that did not pass: a throwing permissions API
 * means that the permission could not be proven, not that it is there.
 */
async function containsAnyOrigin(patterns) {
  for (const pattern of patterns) {
    try {
      if (await chrome.permissions.contains({ origins: [pattern] })) return true
    } catch (error) {
      console.warn(
        '[Quizlab Bridge] The permission of',
        pattern,
        'could not be read:',
        errorMessage(error)
      )
      return false
    }
  }
  return false
}

/**
 * Whether the extension may read the site.
 *
 * A site the extension may not read is reported as such, so that the app can
 * tell it apart from a site the browser simply holds no session for.
 *
 * Every scheme declared for a domain has to be granted. The cookie query
 * includes subdomains, so an exact-host grant is not enough; and a scheme that
 * is missing would hide its cookies rather than fail the read, so a partial
 * grant is treated as no grant.
 */
async function hasPermission(domains) {
  if (!chrome.permissions || typeof chrome.permissions.contains !== 'function') {
    // Without the permissions API the host permissions of the manifest are
    // the answer, and they are granted when the extension is installed.
    return true
  }
  for (const domain of domains) {
    const host = typeof domain === 'string' ? domain.trim().toLowerCase().replace(/^\.+/, '') : ''
    if (!host) continue
    for (const scheme of declaredSchemes(host)) {
      const granted = await containsAnyOrigin([`${scheme}://*.${host}/*`])
      if (!granted) return false
    }
  }
  return true
}

/** The SameSite values Chrome reports and the app accepts. */
const SAME_SITE_VALUES = new Set(['unspecified', 'no_restriction', 'lax', 'strict'])

/**
 * A cookie in the shape the app reads it.
 *
 * The app refuses a whole packet when one of its cookies does not fit, so
 * every field falls back to a value the app knows instead of travelling as
 * `undefined`.
 */
function normalizeCookie(cookie) {
  const sameSite = typeof cookie.sameSite === 'string' ? cookie.sameSite : ''
  return {
    name: typeof cookie.name === 'string' ? cookie.name : '',
    value: typeof cookie.value === 'string' ? cookie.value : '',
    domain: typeof cookie.domain === 'string' ? cookie.domain : '',
    path: typeof cookie.path === 'string' && cookie.path ? cookie.path : '/',
    secure: cookie.secure === true,
    httpOnly: cookie.httpOnly === true,
    sameSite: SAME_SITE_VALUES.has(sameSite) ? sameSite : 'unspecified',
    expires:
      typeof cookie.expirationDate === 'number' ? Math.floor(cookie.expirationDate) : undefined
  }
}

/** The largest value one storage entry may carry, in UTF-8 bytes. */
const MAX_STORAGE_VALUE_LENGTH = 32 * 1024
/** The largest combined key + value size of one site's storage payload. */
const MAX_STORAGE_TOTAL_LENGTH = 48 * 1024
/** How long a temporary storage tab gets to finish loading. */
const STORAGE_TAB_TIMEOUT_MS = 10_000
/** How long the page may take to answer the storage read. */
const STORAGE_READ_TIMEOUT_MS = 5_000
const storageByteLength = (value) => new TextEncoder().encode(value).length

/** Rejects a promise that does not settle within the given time. */
function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/** Waits until a tab has finished loading, or reports that it did not. */
async function waitForTabComplete(tabId, timeoutMs = STORAGE_TAB_TIMEOUT_MS) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const tab = await chrome.tabs.get(tabId)
      if (!tab) return false
      if (tab.status === 'complete') return true
    } catch {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return false
}

/**
 * Reads the allowlisted localStorage entries of a site.
 *
 * A site can only be read from a tab on its own origin. An already open tab is
 * reused; when none is open, an inactive temporary tab is opened and closed
 * again. The read is bounded by the site's key allowlist and the value size,
 * and a page that is not on the site's origin is never read.
 */
async function readTargetLocalStorage(target, allowTemporaryTab = false) {
  const keys = Array.isArray(target.storageKeys) ? target.storageKeys : []
  const origins = Array.isArray(target.origins) ? target.origins : []
  if (keys.length === 0 || origins.length === 0) return { entries: [], tabOpen: false }
  if (!chrome.tabs || !chrome.scripting) return { entries: [], tabOpen: false }

  let tab = null
  let createdTabId = null
  try {
    const patterns = origins.map((origin) => `${origin}/*`)
    const tabs = await chrome.tabs.query({ url: patterns })
    tab = Array.isArray(tabs) ? tabs.find((candidate) => candidate && candidate.id) : null
    if (!tab) {
      // A temporary tab is only opened for an explicit transfer. The automatic
      // cookie poll must not open the site behind the user's back; an already
      // open tab is still used, because the user already chose to have it.
      if (!allowTemporaryTab) return { entries: [], tabOpen: false }
      tab = await chrome.tabs.create({ url: origins[0], active: false })
      createdTabId = tab?.id ?? null
    }
    if (!tab || typeof tab.id !== 'number') return { entries: [], tabOpen: false }

    if (tab.status !== 'complete') {
      const complete = await waitForTabComplete(tab.id)
      if (!complete) return { entries: [], tabOpen: false }
    }

    const injection = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (storageKeys) => {
          const entries = []
          for (const key of storageKeys) {
            try {
              const value = window.localStorage.getItem(key)
              if (typeof value === 'string') entries.push({ key, value })
            } catch {
              // A key the page refuses to read is skipped, not reported.
            }
          }
          return entries
        },
        args: [keys]
      }),
      STORAGE_READ_TIMEOUT_MS,
      'storage_read_timeout'
    )
    const result = Array.isArray(injection) ? injection[0] : null
    const rawEntries = Array.isArray(result?.result) ? result.result : []
    const entries = []
    let totalBytes = 0
    for (const entry of rawEntries) {
      if (!entry || typeof entry !== 'object') continue
      if (!keys.includes(entry.key) || typeof entry.value !== 'string') continue
      const valueBytes = storageByteLength(entry.value)
      if (valueBytes > MAX_STORAGE_VALUE_LENGTH) return { entries: [], tabOpen: true }
      totalBytes += storageByteLength(entry.key) + valueBytes
      if (totalBytes > MAX_STORAGE_TOTAL_LENGTH) return { entries: [], tabOpen: true }
      entries.push({ key: entry.key, value: entry.value })
    }
    return { entries, tabOpen: true }
  } catch {
    // The raw error can carry a page URL. The site id and the outcome are
    // enough for the log; no storage key or value is ever logged.
    console.warn('[Quizlab Bridge] The browser storage of', target.siteId, 'could not be read.')
    return { entries: [], tabOpen: false }
  } finally {
    if (createdTabId !== null) {
      try {
        await chrome.tabs.remove(createdTabId)
      } catch {
        // The tab may already be gone; nothing else to release.
        console.warn('[Quizlab Bridge] The temporary storage tab could not be closed.')
      }
    }
  }
}
