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
 *     which stores the pair as staged candidates for first-use validation;
 *   - the session ends on timeout, navigation, cancel or a successful send.
 *
 * Evidence is bound to ONE send attempt. Each attempt snapshots the composer
 * and conversation structure before the send, has its own observation window,
 * and is discarded on failure. A mutation outside the composer only counts when
 * it added a *new* conversation block; streaming text inside an existing AI
 * message, side panels and notifications never count.
 */
;(() => {
  'use strict'

  const ENGINE = globalThis.QuizlabSelectorEngine
  const UI_ATTRIBUTE = 'data-quizlab-learning-ui'
  const SESSION_MS = 10 * 60 * 1000
  const SEND_WINDOW_MS = 3000
  const ATTEMPT_SETTLE_MS = 350
  const MAX_MUTATIONS = 120
  const TURN_SELECTOR =
    '[data-message-author-role], [data-testid*="conversation-turn" i], article, [role="article"]'
  const USER_TURN_SELECTOR =
    '[data-message-author-role="user"], [data-testid*="user-message" i], [data-testid*="human-message" i], [class*="user-message" i], [class*="human-message" i]'

  let active = null
  let messageListener = null

  function removeMessageListener() {
    if (!messageListener) return
    try {
      chrome.runtime.onMessage.removeListener(messageListener)
    } catch {
      // Listener already dropped.
    }
    messageListener = null
  }

  for (const cleanupName of ['__quizlabLearningCleanup', '__quizlabPickerCleanup']) {
    if (typeof globalThis[cleanupName] === 'function') {
      try {
        globalThis[cleanupName]()
      } catch {
        // Ignore cleanup failure from previous instance.
      }
    }
  }

  const { elementOf, isUserEvent } = globalThis.QuizlabPickerDom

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

  /**
   * Independent relation evidence for a click-derived fallback button. It is
   * built from the clicked element and the composer actually in use; the static
   * pair evidence (usually "no button found") is never reused for a different
   * control.
   */
  function buildFallbackPairEvidence(control, current) {
    const region = current.composerRegion
    const inputElement = current.inputElement
    let isSameComposerContainer = false
    try {
      isSameComposerContainer = Boolean(
        region && (region === control || region.contains(control)) && region.contains(inputElement)
      )
    } catch {
      isSameComposerContainer = false
    }
    let isSameForm = false
    try {
      const inputForm = inputElement && inputElement.closest('form, [role="form"]')
      const controlForm = control.closest('form, [role="form"]')
      isSameForm = Boolean(inputForm && controlForm && inputForm === controlForm)
      if (inputForm && controlForm && inputForm !== controlForm) {
        return {
          score: 0,
          rejected: true,
          signals: ['different_form'],
          commonAncestorDepth: 99,
          visualDistance: 9999,
          sameComposerContainer: false,
          sameForm: false
        }
      }
    } catch {
      isSameForm = false
    }
    if (!isSameComposerContainer) {
      return {
        score: 0,
        rejected: true,
        signals: ['outside_composer'],
        commonAncestorDepth: 99,
        visualDistance: 9999,
        sameComposerContainer: false,
        sameForm: isSameForm
      }
    }
    return {
      score: isSameForm ? 80 : 70,
      rejected: false,
      signals: ['clicked_control', 'same_composer_region', ...(isSameForm ? ['same_form'] : [])],
      commonAncestorDepth: 1,
      visualDistance: 0,
      sameComposerContainer: true,
      sameForm: isSameForm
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

  /** Explicit author roles carried by a turn or its descendants, never its text. */
  function turnRoles(element) {
    const roles = new Set()
    if (!element) return roles
    try {
      if (element.hasAttribute('data-message-author-role')) {
        roles.add(element.getAttribute('data-message-author-role'))
      }
      for (const node of element.querySelectorAll('[data-message-author-role]')) {
        roles.add(node.getAttribute('data-message-author-role'))
      }
      const closest = element.closest('[data-message-author-role]')
      if (closest) roles.add(closest.getAttribute('data-message-author-role'))
    } catch {
      // Ignore an unsupported selector in this DOM.
    }
    return roles
  }

  function hasAssistantRole(element) {
    const roles = turnRoles(element)
    return roles.has('assistant') || roles.has('system')
  }

  function looksLikeUserTurn(element) {
    if (!element) return false
    try {
      if (element.matches(USER_TURN_SELECTOR) || element.querySelector(USER_TURN_SELECTOR)) {
        return true
      }
      return element.closest('[data-message-author-role="user"]') !== null
    } catch {
      return false
    }
  }

  function countUserTurns(current) {
    try {
      return current.conversationRoot
        ? current.conversationRoot.querySelectorAll(USER_TURN_SELECTOR).length
        : 0
    } catch {
      return 0
    }
  }

  const BLOCKED_CONTROL_PATTERN =
    /(^|\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio|attach|attachment|upload|file|dosya|ekle|camera|kamera|image|photo|görsel|gorsel|add-file|search|ara|new-chat|newchat|menu|menü|more options|sidebar|settings|ayarlar|stop|durdur|regenerate|copy|kopyala|feedback|thumb|rate|close|kapat|dismiss)(\s|-|_|$)/i

  function controlSignal(control) {
    if (!control) return ''
    return [
      control.getAttribute('aria-label') || '',
      control.getAttribute('title') || '',
      control.getAttribute('data-testid') || '',
      control.getAttribute('name') || '',
      control.getAttribute('id') || '',
      typeof control.className === 'string' ? control.className : '',
      String(control.innerText || control.textContent || '').slice(0, 160)
    ].join(' ')
  }

  /**
   * A control the user actually clicked may be a send control that the static
   * discovery could not score (dynamic/icon-only). This is not a hard-reject
   * bypass: mic/attach/menu/stop controls and disabled controls are still
   * refused, and the candidate only becomes evidence after a real send.
   */
  function isPlausibleSendControl(control, region, inputElement) {
    if (!control || control.isConnected === false || !region) return false
    if (control.disabled === true || control.getAttribute('aria-disabled') === 'true') return false
    try {
      if (control.closest('[inert]')) return false
    } catch {
      return false
    }
    let isContained = false
    try {
      isContained = region === control || region.contains(control)
    } catch {
      isContained = false
    }
    if (!isContained) return false
    const signal = controlSignal(control)
    if (BLOCKED_CONTROL_PATTERN.test(signal)) return false
    if (ENGINE && typeof ENGINE.inferSendLikeControl === 'function') {
      try {
        if (ENGINE.inferSendLikeControl(control)) return true
      } catch {
        // Fall through to the structural check.
      }
    }
    // Icon-only fallback: the only usable control in the composer region, next
    // to a composer that actually holds text.
    if (!inputElement || ENGINE.isComposerEmpty(inputElement)) return false
    let usable = 0
    try {
      const controls = region.querySelectorAll(
        'button, [role="button"], input[type="submit"], input[type="button"]'
      )
      for (const candidate of controls) {
        if (candidate.disabled === true) continue
        if (candidate.getAttribute('aria-disabled') === 'true') continue
        if (BLOCKED_CONTROL_PATTERN.test(controlSignal(candidate))) continue
        usable += 1
        if (usable > 1) break
      }
    } catch {
      return false
    }
    return usable === 1
  }

  function bundleFromElement(element) {
    if (!element || typeof ENGINE.generateLocatorBundle !== 'function') return null
    try {
      const built = ENGINE.generateLocatorBundle(element, 'button')
      if (!built) return null
      const selector =
        typeof built.primarySelector === 'string' && built.primarySelector
          ? built.primarySelector
          : Array.isArray(built.candidates)
            ? built.candidates[0]
            : null
      if (!selector || !Array.isArray(built.candidates) || !built.fingerprint) return null
      return { selector, candidates: built.candidates, fingerprint: built.fingerprint }
    } catch {
      return null
    }
  }

  /** Direct children of the conversation root, used to tell a new block apart. */
  function snapshotConversation(current) {
    const directChildren = new Set()
    const turns = new Set()
    const root = current.conversationRoot
    if (!root) return { directChildren, turns, userTurnCount: 0 }
    for (const child of root.children) directChildren.add(child)
    try {
      for (const turn of root.querySelectorAll(TURN_SELECTOR)) turns.add(turn)
    } catch {
      // Ignore an unsupported selector in this DOM.
    }
    return { directChildren, turns, userTurnCount: countUserTurns(current) }
  }

  function clearAttempt(current) {
    if (!current.attempt) return
    if (current.attempt.timer) window.clearTimeout(current.attempt.timer)
    if (current.attempt.windowTimer) window.clearTimeout(current.attempt.windowTimer)
    current.attempt = null
  }

  function scheduleEvaluation(current) {
    const attempt = current.attempt
    if (!attempt || attempt.finished) return
    if (attempt.timer) window.clearTimeout(attempt.timer)
    attempt.timer = window.setTimeout(() => {
      if (!current.attempt || current.attempt !== attempt) return
      attempt.timer = null
      void evaluateSend(current, attempt)
    }, ATTEMPT_SETTLE_MS)
  }

  /**
   * Starts one attempt from a real interaction. The conversation snapshot is
   * taken here, before the site processes the click/Enter, so only blocks added
   * afterwards can count as the new message.
   */
  function beginAttempt(current, kind, discovered) {
    const result = discovered && discovered.result
    if (!result || !result.input) return false
    if (!current.inputElement || !current.inputElement.isConnected) return false
    // The attempt is only meaningful if the composer actually held user input
    // when the send started. The content itself is never read or stored.
    let hadContent = false
    try {
      hadContent = !ENGINE.isComposerEmpty(current.inputElement)
    } catch {
      hadContent = false
    }
    if (!hadContent) return false
    clearAttempt(current)
    const baseline = snapshotConversation(current)
    current.attempt = {
      kind,
      startedAt: Date.now(),
      startedHref: String(location.href || ''),
      inputElement: current.inputElement,
      conversationRoot: current.conversationRoot,
      finished: false,
      timer: null,
      windowTimer: null,
      baseline,
      newConversationBlock: false,
      bulkConversationChange: false,
      hrefWhenMessageAdded: null,
      inputHadContent: hadContent,
      inputBundle: result.input,
      buttonBundle: result.button || null,
      inputEvidence: result.inputEvidence || null,
      buttonEvidence: result.buttonEvidence || null,
      pairEvidence: result.pairEvidence || null
    }
    const attempt = current.attempt
    scheduleEvaluation(current)
    // The attempt window is bounded: a send that never renders a new message
    // leaves no evidence behind for a later, unrelated interaction.
    attempt.windowTimer = window.setTimeout(() => {
      if (current.attempt !== attempt) return
      clearAttempt(current)
    }, SEND_WINDOW_MS)
    current.timers.push(attempt.windowTimer)
    return true
  }

  async function evaluateSend(current, attempt) {
    if (!active || active !== current || current.attempt !== attempt || attempt.finished) return
    if (String(location.href || '') !== attempt.startedHref && !attempt.newConversationBlock) {
      // A URL change without a new conversation block is a real navigation, not
      // a send. Drop the attempt; a later interaction starts from a fresh
      // baseline. A send that both adds the message and updates the chat URL is
      // accepted on its structural evidence.
      clearAttempt(current)
      return
    }
    if (
      attempt.newConversationBlock &&
      attempt.hrefWhenMessageAdded &&
      attempt.hrefWhenMessageAdded !== attempt.startedHref &&
      String(location.href || '') !== attempt.startedHref
    ) {
      // The URL changed before the message was observed: this is a different
      // chat loading, not the user's send that navigated afterwards.
      clearAttempt(current)
      return
    }
    if (Date.now() - attempt.startedAt > SEND_WINDOW_MS) {
      clearAttempt(current)
      return
    }
    // Evidence must still describe the same composer and conversation root.
    if (
      !attempt.inputElement ||
      !attempt.inputElement.isConnected ||
      attempt.inputElement !== current.inputElement ||
      attempt.conversationRoot !== current.conversationRoot
    ) {
      clearAttempt(current)
      return
    }
    if (!attempt.inputHadContent) {
      clearAttempt(current)
      return
    }
    if (!current.inputElement || !ENGINE.isComposerEmpty(current.inputElement)) return

    const inputBundle = attempt.inputBundle
    const buttonBundle = attempt.buttonBundle
    if (!inputBundle || !buttonBundle) {
      if (attempt.kind === 'enter') {
        sendToWorker({
          type: 'selector_learning_incomplete',
          sessionId: current.sessionId,
          reason: 'enter_without_button_evidence'
        })
      }
      clearAttempt(current)
      return
    }
    if (!bundleHasIdentity(inputBundle) || !bundleHasIdentity(buttonBundle)) {
      clearAttempt(current)
      return
    }

    const thresholds = ENGINE.discoveryThresholds || {}
    if (
      typeof thresholds.inputMinScore === 'number' &&
      attempt.inputEvidence &&
      attempt.inputEvidence.score < thresholds.inputMinScore
    ) {
      clearAttempt(current)
      return
    }
    if (
      typeof thresholds.pairMinScore === 'number' &&
      attempt.pairEvidence &&
      attempt.pairEvidence.score < thresholds.pairMinScore
    ) {
      clearAttempt(current)
      return
    }
    if (attempt.pairEvidence && attempt.pairEvidence.rejected) {
      clearAttempt(current)
      return
    }

    // A real send is confirmed by a *new conversation block* plus a concrete
    // button bundle. A click alone or an emptied composer alone is not enough:
    // the click could have been swallowed and the composer can clear for reasons
    // unrelated to sending.
    const canConfirm = attempt.newConversationBlock && Boolean(attempt.buttonBundle)
    if (!canConfirm) {
      if (attempt.kind === 'enter') {
        sendToWorker({
          type: 'selector_learning_incomplete',
          sessionId: current.sessionId,
          reason: 'enter_without_button_evidence'
        })
      }
      clearAttempt(current)
      return
    }

    const evidence = ENGINE.learnedEvidence({
      composerFocused: current.focusedOnce,
      composerEdited: current.edited,
      sendControlClicked: attempt.kind === 'click',
      enterPressed: attempt.kind === 'enter',
      composerCleared: true,
      conversationChanged: attempt.newConversationBlock,
      sendControlConfirmed: true
    })
    if (evidence.independentSignals < 2) {
      clearAttempt(current)
      return
    }

    attempt.finished = true
    const sourceUrl = minimalUrl()
    const response = await sendToWorker({
      type: 'selector_learned_pair',
      sessionId: current.sessionId,
      payload: {
        input: { ...inputBundle, sourceUrl },
        button: { ...buttonBundle, sourceUrl },
        sourceUrl,
        discovery: {
          stage: 'behavioral',
          confidence: (attempt.inputEvidence && attempt.inputEvidence.score) || 0,
          buttonConfidence: (attempt.buttonEvidence && attempt.buttonEvidence.score) || 0,
          pairScore: (attempt.pairEvidence && attempt.pairEvidence.score) || 0,
          inputGap: (attempt.inputEvidence && attempt.inputEvidence.scoreGap) || 0,
          buttonGap: (attempt.buttonEvidence && attempt.buttonEvidence.scoreGap) || 0,
          behavioral: evidence
        }
      }
    })
    stopActive(response && response.ok === true ? 'saved' : 'learning_failed')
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
      conversationRoot: document.querySelector('main') || document.body,
      startHref: String(location.href || ''),
      focusedOnce: false,
      edited: false,
      attempt: null,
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
        if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
        if (!composerEdge(current, elementOf(event.target))) return
        let discovered = null
        try {
          discovered = ENGINE.discoverComposerPair()
        } catch {
          discovered = null
        }
        // Enter never invents a button: the bundle must come from an element the
        // discovery actually resolved in this DOM.
        beginAttempt(current, 'enter', discovered)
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
        // and captures the identity and evidence *before* the site swaps the
        // control out.
        const discovered = ENGINE.discoverComposerPair()
        const found = discovered && discovered.buttonElement
        const result = discovered && discovered.result
        if (!result || !result.input) return
        if (found && result.button) {
          if (result.pairEvidence && result.pairEvidence.rejected) return
          if (found !== control && !control.contains(found) && !found.contains(control)) return
          beginAttempt(current, 'click', discovered)
          if (current.attempt) current.attempt.buttonBundle = result.button
          return
        }
        // The static algorithm could not score this control (a dynamic or
        // icon-only send control). A real trusted click is additional evidence,
        // but every hard reject still applies and the candidate is only used
        // after the send produces a new conversation block. The static pair
        // evidence is deliberately NOT reused: it describes a candidate the
        // algorithm could not accept.
        const region = current.composerRegion
        if (!isPlausibleSendControl(control, region, current.inputElement)) return
        const fallbackBundle = bundleFromElement(control)
        if (!fallbackBundle) return
        const fallbackPair = buildFallbackPairEvidence(control, current)
        if (fallbackPair.rejected) return
        const synthetic = {
          inputElement: discovered.inputElement || current.inputElement,
          buttonElement: control,
          result: {
            ...result,
            button: fallbackBundle,
            buttonEvidence: null,
            pairEvidence: fallbackPair
          }
        }
        beginAttempt(current, 'click', synthetic)
      },
      true
    )

    if (current.conversationRoot && typeof MutationObserver === 'function') {
      let mutations = 0
      current.observer = new MutationObserver((records) => {
        if (!active || active !== current) return
        if (!current.attempt && String(location.href || '') !== current.startHref) {
          stopActive('navigated')
          return
        }
        const attempt = current.attempt
        if (!attempt || attempt.finished) return
        for (const record of records) {
          if (record.type !== 'childList') continue
          for (const added of record.addedNodes || []) {
            const element = elementOf(added)
            if (!element) continue
            if (insideComposerRegion(current, element)) continue
            // Streaming text inside an AI turn updates an element that already
            // existed when the send started; only a block outside the baseline
            // is new conversation evidence.
            let isInsideExistingTurn = false
            try {
              const turn = element.closest(TURN_SELECTOR)
              isInsideExistingTurn = Boolean(turn && attempt.baseline.turns.has(turn))
            } catch {
              isInsideExistingTurn = false
            }
            if (isInsideExistingTurn) continue
            // A new block is only user-message evidence when it carries an
            // explicit user turn signal and the number of user turns grew by
            // exactly one. A re-rendered wrapper, a new assistant turn, a loading
            // placeholder or a different chat that loads several turns at once
            // does not qualify. Unknown roles are not treated as user.
            const assistantTurn = hasAssistantRole(element)
            const userTurn = looksLikeUserTurn(element)
            const userTurnCount = countUserTurns(current)
            const delta = userTurnCount - attempt.baseline.userTurnCount
            if (delta > 1) attempt.bulkConversationChange = true
            if (!assistantTurn && userTurn && delta === 1 && !attempt.bulkConversationChange) {
              attempt.newConversationBlock = true
              attempt.hrefWhenMessageAdded = String(location.href || '')
            }
            mutations += 1
            if (mutations >= MAX_MUTATIONS) {
              try {
                current.observer.disconnect()
              } catch {
                // Ignore.
              }
              // Do not leave a session open with a dead observer.
              stopActive('mutation_limit')
              return
            }
          }
        }
        if (current.attempt === attempt) scheduleEvaluation(current)
      })
      try {
        current.observer.observe(current.conversationRoot, { childList: true, subtree: true })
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

  function teardown() {
    stopActive('cleanup')
    removeMessageListener()
    if (globalThis.__quizlabLearningCleanup === teardown) {
      delete globalThis.__quizlabLearningCleanup
    }
  }

  globalThis.__quizlabLearningCleanup = teardown

  if (chrome.runtime?.onMessage?.addListener) {
    messageListener = (message) => {
      if (!message || typeof message !== 'object') return
      if (message.type !== 'quizlab_selector_learn') return
      const sessionId = typeof message.sessionId === 'string' ? message.sessionId : ''
      if (!sessionId) return
      if (message.startHref && message.startHref !== location.href) return
      start({ sessionId })
    }
    chrome.runtime.onMessage.addListener(messageListener)
  }
})()
