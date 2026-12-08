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

function applyProfileLabel(name) {
  const label = document.getElementById('profile-label')
  if (label) label.textContent = `Bu Chrome profili: ${name}`
  document.title = `QuizLab — ${name}`
}

function setSettingsDrawerOpen(open) {
  const drawer = document.getElementById('settings-drawer')
  const toggle = document.getElementById('settings-toggle')
  if (!drawer || !toggle) return
  drawer.hidden = !open
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
}

function initNavigation() {
  const tabSelector = document.getElementById('tab-selector')
  const tabSessions = document.getElementById('tab-sessions')
  const panelSelector = document.getElementById('panel-selector')
  const panelSessions = document.getElementById('panel-sessions')
  const toggle = document.getElementById('settings-toggle')
  const drawer = document.getElementById('settings-drawer')

  if (toggle && drawer && !toggle.dataset.initialized) {
    toggle.dataset.initialized = 'true'
    toggle.addEventListener('click', () => {
      setSettingsDrawerOpen(drawer.hidden)
    })
  }

  if (!tabSelector || !tabSessions || !panelSelector || !panelSessions) return
  if (tabSelector.dataset.initialized) return
  tabSelector.dataset.initialized = 'true'

  const activate = (which) => {
    const isSelector = which === 'selector'
    tabSelector.setAttribute('aria-selected', isSelector ? 'true' : 'false')
    tabSessions.setAttribute('aria-selected', isSelector ? 'false' : 'true')
    tabSelector.tabIndex = isSelector ? 0 : -1
    tabSessions.tabIndex = isSelector ? -1 : 0
    panelSelector.hidden = !isSelector
    panelSessions.hidden = isSelector
  }

  tabSelector.addEventListener('click', () => activate('selector'))
  tabSessions.addEventListener('click', () => activate('sessions'))

  const handleKey = (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const next = event.currentTarget === tabSelector ? 'sessions' : 'selector'
      activate(next)
      ;(next === 'selector' ? tabSelector : tabSessions).focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      activate('selector')
      tabSelector.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      activate('sessions')
      tabSessions.focus()
    }
  }
  tabSelector.addEventListener('keydown', handleKey)
  tabSessions.addEventListener('keydown', handleKey)
}

async function initProfileControls() {
  const input = document.getElementById('profile-name-input')
  const button = document.getElementById('profile-name-btn')
  const state = document.getElementById('profile-state')
  const feedback = document.getElementById('profile-feedback')
  const revokedBanner = document.getElementById('profile-revoked')
  const syncButton = document.getElementById('sync-btn')
  const autoCheckbox = document.getElementById('auto-sync')
  if (!input || !button || button.dataset.initialized) return
  button.dataset.initialized = 'true'

  const readStoredName = async () => {
    try {
      const stored = await chrome.storage.local.get(['profileName'])
      return normalizeProfileName(stored.profileName) || DEFAULT_PROFILE_NAME
    } catch {
      return DEFAULT_PROFILE_NAME
    }
  }
  const readRevoked = async () => {
    try {
      const stored = await chrome.storage.local.get(['profileRevoked'])
      return stored.profileRevoked === true
    } catch {
      return false
    }
  }

  let storedName = await readStoredName()
  let hasStoredName = storedName !== DEFAULT_PROFILE_NAME
  input.value = storedName
  applyProfileLabel(storedName)
  if (state) {
    state.textContent = hasStoredName ? 'Kaydedildi' : 'Kaydedilmedi'
    state.dataset.saved = hasStoredName ? 'true' : 'false'
  }

  const applyRevokedState = (revoked) => {
    if (revokedBanner) revokedBanner.hidden = !revoked
    if (syncButton) syncButton.disabled = revoked
    if (autoCheckbox) autoCheckbox.disabled = revoked
    if (revoked && state) {
      state.textContent = "QuizLab'dan kaldırıldı"
      state.dataset.saved = 'false'
    }
  }
  applyRevokedState(await readRevoked())

  const showFeedback = (text, isSuccess) => {
    if (!feedback) return
    feedback.textContent = text
    feedback.dataset.state = isSuccess ? 'success' : 'error'
  }

  const save = () => {
    // An empty field is a real choice: it clears the custom name and the app
    // falls back to the automatic numbered name.
    const name = normalizeProfileName(input.value)
    if (button.disabled) return
    button.disabled = true
    new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'set_profile_name', name }, (response) => {
        resolve(chrome.runtime.lastError ? { success: false } : response)
      })
    })
      .then(async (response) => {
        button.disabled = false
        if (response && response.success) {
          storedName = normalizeProfileName(response.profileName) || (await readStoredName())
          hasStoredName = storedName !== DEFAULT_PROFILE_NAME
          input.value = storedName
          applyProfileLabel(storedName)
          if (state) {
            state.textContent = 'Kaydedildi'
            state.dataset.saved = 'true'
          }
          showFeedback('Profil adı kaydedildi.', true)
          return
        }
        if (response && response.error === 'profile_revoked') {
          await applyRevokedState(true)
          showFeedback(
            "Bu profil QuizLab'dan kaldırıldı. Yeniden kullanmak için eşleştirin.",
            false
          )
          return
        }
        if (response && response.error === 'bridge_unreachable') {
          showFeedback('QuizLab açık değil. Profil adı uygulama üzerinden kaydedilir.', false)
          return
        }
        if (response && response.error === 'unauthorized') {
          showFeedback('Eşleştirme kodu QuizLab tarafından kabul edilmedi.', false)
          return
        }
        applyProfileLabel(storedName)
        if (state) {
          state.textContent = hasStoredName ? 'Kaydedildi' : 'Kaydedilmedi'
          state.dataset.saved = hasStoredName ? 'true' : 'false'
        }
        showFeedback('Profil adı kaydedilemedi.', false)
      })
      .catch((error) => {
        button.disabled = false
        applyProfileLabel(storedName)
        console.warn('[Quizlab Panel] The profile name could not be saved:', errorMessage(error))
        showFeedback('Profil adı kaydedilemedi.', false)
      })
  }

  button.addEventListener('click', save)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    }
  })

  // A successful pair clears the revoked state in the worker; the open panel
  // has to reflect that without a reload.
  document.addEventListener('quizlab:paired', () => {
    void (async () => {
      applyRevokedState(await readRevoked())
      storedName = await readStoredName()
      storedName = storedName || DEFAULT_PROFILE_NAME
      input.value = storedName
      applyProfileLabel(storedName)
      if (state) {
        state.textContent = storedName !== DEFAULT_PROFILE_NAME ? 'Kaydedildi' : 'Kaydedilmedi'
        state.dataset.saved = storedName !== DEFAULT_PROFILE_NAME ? 'true' : 'false'
      }
      showFeedback('Eşleştirildi.', true)
    })()
  })
}

async function initPairingControls() {
  const input = document.getElementById('pairing-code-input')
  const button = document.getElementById('pair-btn')
  const state = document.getElementById('pair-state')
  const feedback = document.getElementById('pair-feedback')
  const settingsToggle = document.getElementById('settings-toggle')
  if (!input || !button || button.dataset.initialized) return
  button.dataset.initialized = 'true'

  const existing = await readPairingCode()
  const rejected = await readPairingRejected()
  const needsPairing = !existing || rejected

  if (existing && !rejected && state) {
    state.textContent = 'Eşleştirildi'
    state.dataset.paired = 'true'
  }
  if (settingsToggle) {
    settingsToggle.dataset.attention = needsPairing ? 'true' : 'false'
  }
  if (needsPairing) {
    setSettingsDrawerOpen(true)
  }

  const showFeedback = (text, isSuccess) => {
    if (!feedback) return
    feedback.textContent = text
    feedback.dataset.state = isSuccess ? 'success' : 'error'
  }

  if (rejected) {
    showFeedback(
      'Quizlab bu eklentinin eşleştirme kodunu kabul etmiyor. Uygulamadaki yeni kodu yapıştırın.',
      false
    )
  }

  button.addEventListener('click', () => {
    const code = typeof input.value === 'string' ? input.value.trim().toLowerCase() : ''
    if (!isPairingCode(code)) {
      showFeedback('Kod 64 karakterlik olmalı. Kodu uygulamadan kopyalayın.', false)
      return
    }
    if (button.disabled) return
    button.disabled = true
    showFeedback('Eşleştiriliyor...', true)
    new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'pair', secret: code }, (response) => {
        resolve(chrome.runtime.lastError ? { success: false } : response)
      })
    })
      .then((response) => {
        button.disabled = false
        if (response && response.success) {
          if (state) {
            state.textContent = 'Eşleştirildi'
            state.dataset.paired = 'true'
          }
          if (settingsToggle) {
            settingsToggle.dataset.attention = 'false'
          }
          if (typeof document.dispatchEvent === 'function') {
            try {
              document.dispatchEvent(new CustomEvent('quizlab:paired'))
            } catch {
              // Ignore in restricted contexts.
            }
          }
          if (response.settingsSaved === false) {
            showFeedback(
              'Eşleştirildi ancak kod kalıcı olarak kaydedilemedi. Tarayıcı yeniden başlarsa yeniden eşleştirin.',
              false
            )
          } else if (response.notSelected) {
            showFeedback(
              'Eşleştirildi. Bu Chrome profili Quizlab’da seçili değil; Ayarlar → Site Oturumları bölümünden bu profili seçin.',
              false
            )
          } else if (response.result === 'refused') {
            showFeedback(
              'Eşleştirildi, ancak oturumlar şu an aktarılamadı. Site oturumları ekranındaki durumu kontrol edin.',
              false
            )
          } else if (response.result === 'partial') {
            showFeedback(
              'Eşleştirildi. Bazı oturumlar aktarıldı; bazı sitelerde Chrome oturumu yok ya da izin eksik.',
              false
            )
          } else if (response.result === 'storage_incomplete') {
            showFeedback(
              'Eşleştirildi. Çerezler aktarıldı ancak oturum verisi doğrulanamadı; Quizlab’daki site satırını kontrol edin.',
              false
            )
          } else if (response.result === 'no_cookies') {
            showFeedback('Eşleştirildi. Chrome’da bu siteler için oturum bulunamadı.', true)
          } else if (response.result === 'permission_missing') {
            showFeedback('Eşleştirildi, ancak bazı siteler için izin eksik.', false)
          } else {
            showFeedback('Eşleştirildi. Aktarım tamamlandı; giriş durumu Quizlab’da görünür.', true)
            setSettingsDrawerOpen(false)
          }
          void renderSites()
        } else if (response && response.error === 'invalid_code') {
          showFeedback(
            'Kod kabul edilmedi. Uygulamadaki güncel kodu kopyaladığınızdan emin olun.',
            false
          )
        } else if (response && response.error === 'bridge_unreachable') {
          showFeedback('Quizlab’a ulaşılamadı. Uygulamanın açık olduğunu kontrol edin.', false)
        } else {
          showFeedback('Eşleştirilemedi.', false)
        }
      })
      .catch((error) => {
        button.disabled = false
        console.warn('[Quizlab Panel] The pairing failed:', errorMessage(error))
        showFeedback('Eşleştirilemedi.', false)
      })
  })
}

async function initImportControls() {
  const syncBtn = document.getElementById('sync-btn')
  const feedback = document.getElementById('sync-feedback')
  const auto = document.getElementById('auto-sync')
  const siteSelect = document.getElementById('site-select')
  if (!syncBtn || syncBtn.dataset.initialized) return
  syncBtn.dataset.initialized = 'true'
  const area = chrome.storage?.local
  const stored = area ? await area.get(['autoSync']) : {}
  let savedAutoSync = stored?.autoSync !== false
  if (auto) auto.checked = savedAutoSync
  if (siteSelect) {
    const targets = await readTargets()
    for (const target of targets || []) {
      const option = document.createElement('option')
      option.value = target.siteId
      option.textContent = titleOf({ ...target, hosts: hostsOf(target) })
      siteSelect.appendChild(option)
    }
  }
  const showFeedback = (text, isSuccess) => {
    if (!feedback) return
    feedback.textContent = text
    feedback.dataset.state = isSuccess ? 'success' : 'error'
  }
  let autoSyncPending = false
  const applyAutoSync = (value) => {
    savedAutoSync = value
    if (auto) auto.checked = value
  }

  auto?.addEventListener('change', () => {
    if (!auto || autoSyncPending) return
    const next = auto.checked
    autoSyncPending = true
    auto.disabled = true
    const settle = () => {
      autoSyncPending = false
      auto.disabled = false
    }
    try {
      chrome.runtime.sendMessage({ type: 'set_auto_sync', enabled: next }, (response) => {
        const error = chrome.runtime.lastError
        settle()
        if (error || response?.settingsSaved !== true) {
          auto.checked = savedAutoSync
          showFeedback('Eşitleme ayarı kaydedilemedi.', false)
          return
        }
        applyAutoSync(next)
        if (!response.success) {
          showFeedback('Eşitleme ayarı kaydedildi ancak aktarım tamamlanamadı.', false)
        }
      })
    } catch (error) {
      settle()
      auto.checked = savedAutoSync
      console.warn('[Quizlab Panel] The automatic sync setting failed:', errorMessage(error))
      showFeedback('Eşitleme ayarı kaydedilemedi.', false)
    }
  })

  syncBtn?.addEventListener('click', () => {
    if (syncBtn.disabled) return
    syncBtn.disabled = true
    showFeedback('Site oturumları aktarılıyor...', true)
    chrome.runtime.sendMessage(
      { type: 'sync_now', targetId: siteSelect?.value || undefined },
      (response) => {
        const error = chrome.runtime.lastError
        syncBtn.disabled = false
        if (auto && !error && typeof response?.autoSync === 'boolean') {
          applyAutoSync(response.autoSync)
        }
        if (!error && response?.result === 'not_selected') {
          showFeedback(
            'Bu Chrome profili Quizlab’da seçili değil. Quizlab → Ayarlar → Site Oturumları bölümünden bu profili seçin, sonra burada yeniden Aktar’a basın.',
            false
          )
        } else if (!error && response?.result === 'no_cookies') {
          showFeedback(
            'Aktarım için Chrome’da oturum çerezi bulunamadı. Sitede oturum açık mı kontrol edin.',
            false
          )
        } else if (!error && response?.result === 'permission_missing') {
          showFeedback('Bu siteler için izin eksik. Aşağıdaki site listesinden izin verin.', false)
        } else if (!error && response?.result === 'partial') {
          showFeedback(
            'Bazı oturumlar aktarıldı; bazı sitelerde Chrome oturumu yok ya da izin eksik.',
            false
          )
        } else if (!error && response?.result === 'storage_incomplete') {
          showFeedback(
            'Çerezler aktarıldı ancak oturum verisi doğrulanamadı. Quizlab’daki site satırındaki durumu kontrol edin.',
            false
          )
        } else if (!error && response?.success) {
          showFeedback(
            'Aktarım tamamlandı. Giriş durumu Quizlab’daki site satırında görünür.',
            true
          )
        } else {
          showFeedback(
            'Aktarım tamamlanamadı. Quizlab açık olmalı; site izinini ve Chrome oturumunu kontrol edin.',
            false
          )
        }
      }
    )
  })
}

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
