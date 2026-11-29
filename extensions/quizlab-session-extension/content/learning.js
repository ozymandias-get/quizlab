/**
 * Behavioral learning for the Magic Selector.
 *
 * Installed only when the user explicitly starts "learn from normal usage" in
 * the side panel. It watches the composer the user is already using, and after
 * a real (trusted) send it records the element identity of the send control.
 *
 * Hard privacy rules, enforced by construction:
 *   - message text, keystrokes, clipboard and IME payloads are never read;
 *   - only booleans ("was the composer edited", "did it become empty") and
 *     element identity attributes are kept;
 *   - nothing is sent anywhere except the existing QuizLab bridge transfer,
 *     which re-verifies the pair in the app;
 *   - the session ends on timeout, navigation, cancel or a successful send.
 */
;(() => {
  'use strict'

  const ENGINE = globalThis.QuizlabSelectorEngine
  const UI_ATTRIBUTE = 'data-quizlab-learning-ui'
  const SESSION_MS = 10 * 60 * 1000
  const SEND_WINDOW_MS = 3000
  const MAX_MUTATIONS = 120

  let active = null

  function isUserEvent(event) {
    if (!event) return false
    if (event.isTrusted === true) return true
    const testTrusted = globalThis.__quizlabPickerTestTrustedEvents
    return Boolean(testTrusted) && typeof testTrusted.has === 'function' && testTrusted.has(event)
  }

  function elementOf(node) {
    if (!node) return null
    return node.nodeType === 1 ? node : node.parentElement || null
  }

  function mountBadge(onStop) {
    const existing = document.querySelector(`[${UI_ATTRIBUTE}]`)
    if (existing) existing.remove()
    const host = document.createElement('div')
    host.setAttribute(UI_ATTRIBUTE, 'true')
    host.style.cssText =
      'position:fixed;right:14px;bottom:14px;z-index:2147483646;display:flex;align-items:center;gap:8px;' +
      'padding:8px 10px;border-radius:10px;background:#18181b;color:#fafafa;font:12px/1.3 system-ui,sans-serif;' +
      'box-shadow:0 6px 24px rgba(0,0,0,.28);'
    const text = document.createElement('span')
    text.textContent = 'QuizLab öğreniyor · gönderiminizi izliyor'
    const stop = document.createElement('button')
    stop.type = 'button'
    stop.textContent = 'Durdur'
    stop.style.cssText =
      'border:1px solid rgba(255,255,255,.3);background:transparent;color:inherit;border-radius:6px;' +
      'padding:2px 8px;font:inherit;cursor:pointer;'
    stop.addEventListener('click', () => onStop())
    host.appendChild(text)
    host.appendChild(stop)
    document.documentElement.appendChild(host)
    return host
  }

  function stopActive(reason) {
    const current = active
    if (!current) return
    active = null
    for (const [target, type, handler, options] of current.listeners) {
      try {
        target.removeEventListener(type, handler, options)
      } catch {
        // Ignore.
      }
    }
    for (const timer of current.timers) window.clearTimeout(timer)
    try {
      current.observer.disconnect()
    } catch {
      // Ignore.
    }
    try {
      current.badge.remove()
    } catch {
      // Ignore.
    }
    if (reason && current.sessionId) {
      sendToWorker({ type: 'selector_learning_stopped', sessionId: current.sessionId, reason })
    }
  }

  function sendToWorker(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false })
            return
          }
          resolve(response || { ok: false })
        })
      } catch {
        resolve({ ok: false })
      }
    })
  }

  function composerEdge(current, node) {
    if (!node || !current.inputElement) return false
    if (node === current.inputElement) return true
    try {
      return current.inputElement.contains(node)
    } catch {
      return false
    }
  }

  function insideComposerRegion(current, node) {
    if (!node) return false
    if (composerEdge(current, node)) return true
    try {
      return Boolean(current.composerRegion && current.composerRegion.contains(node))
    } catch {
      return false
    }
  }

  function minimalUrl() {
    try {
      const parsed = new URL(location.href)
      return `${parsed.origin}${parsed.pathname || '/'}`
    } catch {
      return location.origin + (location.pathname || '/')
    }
  }

  function bundleHasIdentity(bundle) {
    if (!bundle || !bundle.fingerprint) return false
    const fp = bundle.fingerprint
    return Boolean(
      fp.contentEditable ||
      fp.ariaLabel ||
      fp.dataTestId ||
      fp.safeId ||
      fp.name ||
      fp.placeholder ||
      (Array.isArray(fp.localPath) && fp.localPath.length > 1)
    )
  }

  async function evaluateSend(current) {
    if (!active || active !== current || current.finished) return
    const empty = ENGINE.isComposerEmpty(current.inputElement)
    if (!empty) return
    const evidence = ENGINE.learnedEvidence({
      composerFocused: current.focusedOnce,
      composerEdited: current.edited,
      sendControlClicked: current.sendClicked,
      enterPressed: current.enterPressed,
      composerCleared: true,
      conversationChanged: current.conversationChanged,
      sendControlConfirmed: false
    })
    if (evidence.independentSignals < 2) return
    if (!current.sendClicked && !current.enterPressed) return
    if (!current.conversationChanged && !current.sendClicked) return

    const discovered = ENGINE.discoverComposerPair()
    const result = discovered && discovered.result
    const clickedFallback = current.clickedBundle
    const inputBundle = (result && result.input) || current.inputBundle
    const buttonBundle = (result && result.button) || clickedFallback
    const pairEvidence = (result && result.pairEvidence) || current.pairEvidence
    if (!inputBundle || !buttonBundle) return
    if (!bundleHasIdentity(inputBundle) || !bundleHasIdentity(buttonBundle)) return

    const thresholds = ENGINE.discoveryThresholds || {}
    if (
      typeof thresholds.inputMinScore === 'number' &&
      result &&
      result.inputEvidence &&
      result.inputEvidence.score < thresholds.inputMinScore
    ) {
      return
    }
    if (
      typeof thresholds.pairMinScore === 'number' &&
      pairEvidence &&
      pairEvidence.score < thresholds.pairMinScore
    ) {
      return
    }
    if (pairEvidence && pairEvidence.rejected) return

    const canConfirm =
      current.sendClicked ||
      (current.enterPressed &&
        (current.conversationChanged ||
          (result && result.buttonEvidence && result.buttonEvidence.score >= 60)))
    if (!canConfirm) {
      // Enter can clear a composer without sending (multiline editor). Without
      // an independent signal, no button locator is invented.
      if (current.enterPressed) {
        sendToWorker({
          type: 'selector_learning_incomplete',
          sessionId: current.sessionId,
          reason: 'enter_without_button_evidence'
        })
      }
      return
    }

    const confirmed = ENGINE.learnedEvidence({
      composerFocused: current.focusedOnce,
      composerEdited: current.edited,
      sendControlClicked: current.sendClicked,
      enterPressed: current.enterPressed,
      composerCleared: true,
      conversationChanged: current.conversationChanged,
      sendControlConfirmed: true
    })
    current.finished = true
    const sourceUrl = minimalUrl()
    const response = await sendToWorker({
      type: 'selector_learned_pair',
      sessionId: current.sessionId,
      payload: {
        input: { ...inputBundle, sourceUrl },
        button: { ...buttonBundle, sourceUrl },
        sourceUrl,
        behavioral: confirmed,
        discovery: {
          stage: 'behavioral',
          confidence: (result && result.inputEvidence?.score) || 0,
          pairScore: (pairEvidence && pairEvidence.score) || 0,
          inputGap: (result && result.inputEvidence?.scoreGap) || 0,
          buttonGap: (result && result.buttonEvidence?.scoreGap) || 0
        }
      }
    })
    stopActive(response && response.ok === true ? 'saved' : 'learning_failed')
  }

  function scheduleEvaluation(current) {
    if (current.pendingCheck) window.clearTimeout(current.pendingCheck)
    const timer = window.setTimeout(() => {
      current.pendingCheck = null
      void evaluateSend(current)
    }, 350)
    current.pendingCheck = timer
    current.timers.push(timer)
  }

  function start(config) {
    if (!ENGINE || typeof ENGINE.discoverComposerPair !== 'function') return
    stopActive('restart')
    let discovered = null
    try {
      discovered = ENGINE.discoverComposerPair()
    } catch {
      discovered = null
    }
    const inputElement = discovered && discovered.inputElement
    const result = discovered && discovered.result
    if (!inputElement || !result || !result.input || !result.inputEvidence) {
      sendToWorker({
        type: 'selector_learning_stopped',
        sessionId: config.sessionId,
        reason: 'composer_not_found'
      })
      return
    }

    const current = {
      sessionId: config.sessionId,
      inputElement,
      composerRegion: ENGINE.findComposerContainer
        ? ENGINE.findComposerContainer(inputElement)
        : inputElement.parentElement,
      focusedOnce: false,
      edited: false,
      sendClicked: false,
      enterPressed: false,
      conversationChanged: false,
      clickedBundle: null,
      inputBundle: null,
      pairEvidence: null,
      finished: false,
      pendingCheck: null,
      timers: [],
      listeners: [],
      observer: null,
      badge: null
    }
    active = current

    const listen = (target, type, handler, options) => {
      target.addEventListener(type, handler, options)
      current.listeners.push([target, type, handler, options])
    }

    listen(
      document,
      'focusin',
      (event) => {
        if (!isUserEvent(event)) return
        if (insideComposerRegion(current, elementOf(event.target))) current.focusedOnce = true
      },
      true
    )
    for (const type of ['beforeinput', 'input', 'paste', 'drop', 'compositionend']) {
      listen(
        document,
        type,
        (event) => {
          if (!isUserEvent(event)) return
          if (!composerEdge(current, elementOf(event.target))) return
          current.edited = true
        },
        true
      )
    }
    listen(
      document,
      'keydown',
      (event) => {
        if (!isUserEvent(event)) return
        if (event.key !== 'Enter' || event.isComposing) return
        if (!composerEdge(current, elementOf(event.target))) return
        current.enterPressed = true
        scheduleEvaluation(current)
      },
      true
    )
    listen(
      document,
      'click',
      (event) => {
        if (!isUserEvent(event)) return
        const target = elementOf(event.target)
        if (!target) return
        let control = null
        try {
          control = target.closest('button, [role="button"], input[type="submit"]')
        } catch {
          control = null
        }
        if (!control) return
        // A click inside the composer region (or a send-labelled control next to
        // it) is the only candidate. The final pair is re-derived below.
        if (!insideComposerRegion(current, control)) return
        // Confirm the clicked control through the shared discovery rules before
        // treating it as the send button. This rejects attach/mic/menu clicks
        // and captures the identity before the site swaps the control out.
        const discovered = ENGINE.discoverComposerPair()
        const found = discovered && discovered.buttonElement
        const result = discovered && discovered.result
        if (!found || !result || !result.button || !result.input) return
        if (discovered.result.pairEvidence && discovered.result.pairEvidence.rejected) return
        if (found !== control && !control.contains(found) && !found.contains(control)) return
        current.sendClicked = true
        current.clickedBundle = result.button
        current.inputBundle = result.input
        current.pairEvidence = result.pairEvidence
        scheduleEvaluation(current)
      },
      true
    )

    const conversationRoot = document.querySelector('main') || document.body
    if (conversationRoot && typeof MutationObserver === 'function') {
      let mutations = 0
      current.observer = new MutationObserver((records) => {
        if (!active || active !== current) return
        for (const record of records) {
          const target = elementOf(record.target)
          if (insideComposerRegion(current, target)) continue
          mutations += 1
          if (mutations > MAX_MUTATIONS) break
          current.conversationChanged = true
        }
        if (current.sendClicked || current.enterPressed) scheduleEvaluation(current)
      })
      try {
        current.observer.observe(conversationRoot, { childList: true, subtree: true })
      } catch {
        current.observer = null
      }
    }

    current.badge = mountBadge(() => stopActive('user_cancelled'))
    const timeout = window.setTimeout(() => stopActive('timeout'), SESSION_MS)
    current.timers.push(timeout)
    const onUnload = () => stopActive('navigated')
    window.addEventListener('beforeunload', onUnload)
    current.listeners.push([window, 'beforeunload', onUnload, undefined])
  }

  globalThis.__quizlabLearningCleanup = () => stopActive('cleanup')

  if (chrome.runtime?.onMessage?.addListener) {
    chrome.runtime.onMessage.addListener((message) => {
      if (!message || typeof message !== 'object') return
      if (message.type !== 'quizlab_selector_learn') return
      const sessionId = typeof message.sessionId === 'string' ? message.sessionId : ''
      if (!sessionId) return
      if (message.startHref && message.startHref !== location.href) return
      start({ sessionId })
    })
  }
})()
