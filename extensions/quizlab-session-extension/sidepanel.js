/**
 * The side panel of the Quizlab Reader site session extension.
 *
 * The extension reads the cookies of the sites the app names and drives the
 * on-demand Magic Selector on supported AI tabs.
 */

/** The key the service worker persists the last site list under. */
const TARGETS_KEY = 'knownTargets'

/** The id of the element the site-permission status line lives in. */
const STATUS_ID = 'status'

/** The id of the element the sites are rendered into. */
const LIST_ID = 'sites'

/** What the sessions panel says to the user. */
const TEXTS = {
  appMissing: 'Önce Quizlab Reader uygulamasını açın ve site oturumunu etkinleştirin.',
  noSite: 'İzin gerektiren site yok.',
  allGranted: 'Bütün siteler için izin verilmiş.',
  someMissing: 'Bazı siteler için izin gerekiyor.',
  granted: 'İzin verilmiş',
  missing: 'İzin gerekiyor',
  grant: 'İzin ver',
  declined: 'İzin verilmedi.',
  failed: 'İzin verilemedi.'
}

function errorMessage(error) {
  if (error && typeof error.message === 'string') return error.message
  return String(error)
}

/** The host of a cookie domain, without the leading dot. */
function hostOf(domain) {
  if (typeof domain !== 'string') return ''
  return domain.trim().toLowerCase().replace(/^\.+/, '')
}

function originPatterns(host) {
  return declaredSchemes(host).map((scheme) => `${scheme}://*.${host}/*`)
}

/** The hosts a site needs a permission for. */
function hostsOf(target) {
  const domains = Array.isArray(target?.cookieDomains) ? target.cookieDomains : []
  const hosts = []
  for (const domain of domains) {
    const host = hostOf(domain)
    if (host && !hosts.includes(host)) hosts.push(host)
  }
  return hosts
}

/** Whether the extension may read a host, under every scheme it has to read. */
async function hasPermission(host) {
  if (!chrome.permissions || typeof chrome.permissions.contains !== 'function') {
    return true
  }
  for (const pattern of originPatterns(host)) {
    try {
      if (!(await chrome.permissions.contains({ origins: [pattern] }))) return false
    } catch (error) {
      console.warn(
        '[Quizlab Panel] The permission of',
        pattern,
        'could not be read:',
        errorMessage(error)
      )
      return false
    }
  }
  return true
}

/** The hosts of a site that still need a permission. */
async function missingHosts(hosts) {
  const missing = []
  for (const host of hosts) {
    if (!(await hasPermission(host))) missing.push(host)
  }
  return missing
}

function storageArea() {
  try {
    return chrome.storage.session || chrome.storage.local || null
  } catch {
    return null
  }
}

async function readPairingRejected() {
  const area = storageArea()
  if (!area) return false
  try {
    const stored = await area.get(['pairingInvalid'])
    return stored?.pairingInvalid === true
  } catch {
    return false
  }
}

async function readTargets() {
  const area = storageArea()
  if (!area) return null
  try {
    const stored = await area.get(TARGETS_KEY)
    const targets = stored ? stored[TARGETS_KEY] : undefined
    if (!Array.isArray(targets)) return null
    return targets
  } catch (error) {
    console.warn('[Quizlab Panel] The site list could not be read:', errorMessage(error))
    return null
  }
}

function setStatus(message) {
  const element = document.getElementById(STATUS_ID)
  if (!element) return
  element.textContent = message
}

function clearList() {
  const list = document.getElementById(LIST_ID)
  if (!list) return
  list.replaceChildren()
}

function updateSessionsBadge(missingCount) {
  const badge = document.getElementById('sessions-badge')
  if (!badge) return
  if (missingCount > 0) {
    badge.textContent = String(missingCount)
    badge.hidden = false
  } else {
    badge.textContent = '0'
    badge.hidden = true
  }
}

function titleOf(site) {
  if (typeof site.label === 'string' && site.label.trim()) return site.label
  if (site.siteId.startsWith('custom:')) return site.hosts[0]
  return site.siteId
}

function renderRow(site) {
  const row = document.createElement('li')
  row.className = 'site'

  const name = document.createElement('span')
  name.className = 'site-name'
  name.textContent = titleOf(site)

  const domains = document.createElement('span')
  domains.className = 'site-domains'
  domains.textContent = (site.missing.length > 0 ? site.missing : site.hosts).join(', ')

  const state = document.createElement('span')
  state.className = 'site-state'
  state.textContent = site.missing.length > 0 ? TEXTS.missing : TEXTS.granted

  row.appendChild(name)
  row.appendChild(domains)
  row.appendChild(state)

  if (site.missing.length === 0) return row

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'grant'
  button.textContent = TEXTS.grant
  button.addEventListener('click', () => {
    let request
    try {
      request = chrome.permissions.request({
        origins: [...new Set(site.missing.flatMap(originPatterns))]
      })
    } catch (error) {
      onFailed(error)
      return
    }
    void Promise.resolve(request).then(onGranted, onFailed)
  })

  row.appendChild(button)
  return row
}

async function onGranted(granted) {
  if (!granted) {
    setStatus(TEXTS.declined)
    return
  }
  await render()
}

function onFailed(error) {
  console.warn('[Quizlab Panel] The permission could not be requested:', errorMessage(error))
  setStatus(TEXTS.failed)
}

async function renderSites() {
  const targets = await readTargets()
  if (targets === null) {
    clearList()
    updateSessionsBadge(0)
    setStatus(TEXTS.appMissing)
    return
  }

  const sites = []
  for (const target of targets) {
    const siteId = typeof target?.siteId === 'string' ? target.siteId.trim() : ''
    if (!siteId) continue
    const hosts = hostsOf(target)
    if (hosts.length === 0) continue
    const missing = await missingHosts(hosts)
    sites.push({ siteId, hosts, missing, label: target.label })
  }

  const list = document.getElementById(LIST_ID)
  if (list) list.replaceChildren(...sites.map(renderRow))

  const missingCount = sites.filter((site) => site.missing.length > 0).length
  updateSessionsBadge(missingCount)
  if (sites.length === 0) setStatus(TEXTS.noSite)
  else if (missingCount === 0) setStatus(TEXTS.allGranted)
  else setStatus(TEXTS.someMissing)
}

function isPairingCode(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value.trim())
}

async function readPairingCode() {
  try {
    const stored = await chrome.storage.local.get(['bridgeSecret'])
    const code = stored ? stored.bridgeSecret : null
    return isPairingCode(code) ? code.trim().toLowerCase() : null
  } catch {
    return null
  }
}

// The profile/pairing/import controls live in their own file (see
// lib/panelControls.js for the load-order contract).

// The magic-selector controls live in their own file (see
// lib/selectorControls.js for the load-order contract).

async function render() {
  try {
    initNavigation()
    await initProfileControls()
    await initPairingControls()
    await initImportControls()
    await initSelectorControls()
    await renderSites()
  } catch (error) {
    console.warn('[Quizlab Panel] The panel could not be rendered:', errorMessage(error))
    setStatus(TEXTS.failed)
  }
}

void render()
