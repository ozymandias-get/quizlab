/**
 * Quizlab magic selector engine — GENERATED FILE, DO NOT EDIT.
 *
 * Source of truth: electron/features/automation/lib/dom/pickerDomRuntime.ts and
 * electron/features/automation/pickerScript/targeting.ts. Regenerate with
 * `node scripts/generate-extension-selector-engine.mjs`.
 *
 * Loaded by the extension content script, so the Chrome picker and the
 * Electron picker describe elements with the exact same rules.
 */
var QuizlabSelectorEngine = (function () {
  'use strict';
        const GENERATED_TOKEN_REGEX = /(^--)|(^\d{5,}$)|([\da-z]{15,})|([a-z]+[_-]\d{5,}$)/i;
        const SAFE_CLASS_TOKEN_REGEX = /^[A-Za-z][\w-]{0,63}$/;
        const getSafeId = function getSafeId(el) {
  const id = el.getAttribute("id");
  if (!id || GENERATED_TOKEN_REGEX.test(id)) return null;
  return id;
};
        const getNthChild = function getNthChild(el) {
  const parent = el.parentElement;
  if (!parent) return null;
  const children = [...parent.children];
  const index = children.indexOf(el);
  return index >= 0 ? index + 1 : null;
};
        const getSafeClassTokens = function getSafeClassTokens(el) {
  const HASHED_UTILITY_CLASS_REGEX = /^(?=[a-z0-9]*\d)[a-z0-9]{1,12}$/;
  return [...el.classList].map((token) => token.trim()).filter(
    (token) => token && SAFE_CLASS_TOKEN_REGEX.test(token) && !GENERATED_TOKEN_REGEX.test(token) && !HASHED_UTILITY_CLASS_REGEX.test(token)
  ).slice(0, 3);
};
        const normalizeText = function normalizeText(value) {
  return String(value || "").replaceAll(/\s+/g, " ").trim();
};
        const getVisibleText = function getVisibleText(el) {
  const textValue = normalizeText(
    el.innerText || el.textContent || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt")
  );
  return textValue ? textValue.slice(0, 256) : null;
};
        const pushCandidate = function pushCandidate(target, selector) {
  if (!selector) return;
  const normalized = selector.trim();
  if (!normalized || target.includes(normalized)) return;
  target.push(normalized);
};
        const getPrimaryAttribute = function getPrimaryAttribute(el, kind) {
  const candidates = kind === "input" ? ["data-testid", "name", "placeholder", "aria-label"] : ["data-testid", "aria-label", "title", "name"];
  for (const attribute of candidates) {
    const val = el.getAttribute(attribute);
    if (val && val.trim() && val.length < 256) {
      return { attribute, value: val.trim() };
    }
  }
  return null;
};
        const isElementContentEditable = function isElementContentEditable(el) {
  if (el instanceof HTMLElement) {
    if (el.isContentEditable) return true;
  } else if (el.isContentEditable) {
    return true;
  }
  return el.getAttribute("contenteditable") === "true";
};
        const cssEscape = function cssEscape(value) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return String(value).replaceAll(/[!"#$%&'()*+,.\/:;<=>?@[\]^`{|}~]/g, "\\$&");
};
        const escapeCssStringValue = function escapeCssStringValue(str) {
  if (typeof str !== "string" || !str) return "";
  return str.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
};
        const buildSelectorSegment = function buildSelectorSegment(el) {
  const tag = el.tagName.toLowerCase();
  const safeId = getSafeId(el);
  if (safeId) {
    return `#${cssEscape(safeId)}`;
  }
  const testId = el.getAttribute("data-testid");
  if (testId && testId.length < 256) {
    return `${tag}[data-testid="${escapeCssStringValue(testId)}"]`;
  }
  const nthChild = getNthChild(el);
  return nthChild ? `${tag}:nth-child(${nthChild})` : tag;
};
        const buildLocalPath = function buildLocalPath(el) {
  const path = [];
  let current = el;
  while (current) {
    path.unshift(buildSelectorSegment(current));
    current = current.parentElement;
    if (path.length >= 8) break;
  }
  return path;
};
        const buildHostChain = function buildHostChain(el) {
  const hostChain = [];
  let currentRoot = el.getRootNode();
  while (currentRoot && "host" in currentRoot && currentRoot.host instanceof Element) {
    const host = currentRoot.host;
    hostChain.unshift({
      selector: buildSelectorSegment(host),
      tag: host.tagName.toLowerCase(),
      safeId: getSafeId(host),
      dataTestId: host.getAttribute("data-testid"),
      classTokens: getSafeClassTokens(host),
      nthChild: getNthChild(host)
    });
    currentRoot = host.getRootNode();
  }
  return hostChain;
};
        const buildCssCandidates = function buildCssCandidates(el, kind) {
  const tag = el.tagName.toLowerCase();
  const candidates = [];
  const safeId = getSafeId(el);
  const testId = el.getAttribute("data-testid");
  const name = el.getAttribute("name");
  const placeholder = el.getAttribute("placeholder");
  const ariaLabel = el.getAttribute("aria-label");
  const title = el.getAttribute("title");
  const role = el.getAttribute("role");
  const type = el.getAttribute("type");
  const classTokens = getSafeClassTokens(el);
  const isContentEditable = isElementContentEditable(el);
  if (safeId) {
    pushCandidate(candidates, `#${cssEscape(safeId)}`);
  }
  if (testId && testId.length < 256) {
    pushCandidate(candidates, `${tag}[data-testid="${escapeCssStringValue(testId)}"]`);
    pushCandidate(candidates, `[data-testid="${escapeCssStringValue(testId)}"]`);
  }
  if (name && name.length < 256) {
    pushCandidate(candidates, `${tag}[name="${escapeCssStringValue(name)}"]`);
  }
  if (placeholder && placeholder.length < 256) {
    pushCandidate(candidates, `${tag}[placeholder="${escapeCssStringValue(placeholder)}"]`);
  }
  if (kind === "button" && el.hasAttribute("data-composer-submit")) {
    pushCandidate(candidates, "[data-composer-submit]");
  }
  if (ariaLabel && ariaLabel.length < 256) {
    pushCandidate(candidates, `${tag}[aria-label="${escapeCssStringValue(ariaLabel)}"]`);
    if (role) {
      pushCandidate(
        candidates,
        `[role="${cssEscape(role)}"][aria-label="${escapeCssStringValue(ariaLabel)}"]`
      );
    }
  }
  if (kind === "button" && title && title.length < 256) {
    pushCandidate(candidates, `${tag}[title="${escapeCssStringValue(title)}"]`);
  }
  if (role) {
    pushCandidate(candidates, `${tag}[role="${cssEscape(role)}"]`);
  }
  if (type) {
    pushCandidate(candidates, `${tag}[type="${escapeCssStringValue(type)}"]`);
  }
  if (kind === "input" && isContentEditable) {
    pushCandidate(candidates, `${tag}[contenteditable="true"]`);
    if (role) {
      pushCandidate(candidates, `${tag}[contenteditable="true"][role="${cssEscape(role)}"]`);
    }
  }
  if (classTokens.length > 0) {
    pushCandidate(
      candidates,
      `${tag}${classTokens.map((token) => `.${cssEscape(token)}`).join("")}`
    );
    if (role) {
      pushCandidate(
        candidates,
        `${tag}[role="${cssEscape(role)}"]${classTokens.map((token) => `.${cssEscape(token)}`).join("")}`
      );
    }
  }
  if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(tag)) {
    pushCandidate(candidates, tag);
  }
  return candidates.slice(0, 12);
};
        const safeMatchesSelector = function safeMatchesSelector(el, selector) {
  try {
    if (!el || typeof selector !== "string" || !selector.trim()) return false;
    if (typeof el.matches !== "function") return false;
    return el.matches(selector);
  } catch {
    return false;
  }
};
        const pickVerifiedPrimary = function pickVerifiedPrimary(el, candidates) {
  if (!el || !Array.isArray(candidates) || candidates.length === 0) return null;
  const verified = candidates.filter((c) => safeMatchesSelector(el, c));
  if (verified.length === 0) return candidates[0] || null;
  const rootNode = typeof el.getRootNode === "function" ? el.getRootNode() : null;
  const scope = rootNode && typeof rootNode.querySelectorAll === "function" ? rootNode : typeof document !== "undefined" && typeof document.querySelectorAll === "function" ? document : null;
  if (scope) {
    for (const candidate of verified) {
      try {
        const matches = scope.querySelectorAll(candidate);
        if (matches.length === 1 && (!el.isConnected || matches[0] === el)) {
          return candidate;
        }
      } catch {
      }
    }
    if (el.isConnected) {
      for (const candidate of verified) {
        try {
          const matches = scope.querySelectorAll(candidate);
          if (matches.length > 0 && matches[0] === el) {
            return candidate;
          }
        } catch {
        }
      }
    }
  }
  return verified[0] || null;
};
        const inferSendLikeControl = function inferSendLikeControl(el) {
  const R = /\b(send|gönder|submit)\b|send-?message|sendmessage|send_message|composer-?send|send-button|sendbutton|submit_message|message_send|send_/i;
  const al = (el.getAttribute("aria-label") || "").toLowerCase();
  if (R.test(al)) return true;
  const title = (el.getAttribute("title") || "").toLowerCase();
  if (R.test(title)) return true;
  const tid = (el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "").toLowerCase();
  if (R.test(tid)) return true;
  if (el instanceof HTMLElement && typeof el.className === "string") {
    const cls = el.className.toLowerCase();
    if (R.test(cls)) return true;
  }
  return false;
};
        const getElementInfo = function getElementInfo(el) {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role");
  const type = el.getAttribute("type");
  const isContentEditable = isElementContentEditable(el);
  if (inferSendLikeControl(el)) {
    return {
      category: "button",
      labelEN: "Send Button",
      labelKey: "picker_el_submit",
      confidence: "high",
      tag,
      hintKey: "picker_hint_submit_correct",
      hintEN: ""
    };
  }
  const hasDictationAttr = el.hasAttribute("data-start-dictation") || el.hasAttribute("data-cancel-dictation") || el.hasAttribute("data-submit-dictation");
  const voiceSignals = [
    el.getAttribute("aria-label") || "",
    el.getAttribute("title") || "",
    el.getAttribute("data-testid") || "",
    el.getAttribute("data-test-id") || "",
    el.getAttribute("name") || ""
  ].join(" ").toLowerCase();
  const VOICE_CONTROL_REGEX = /(^|\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio)(\s|-|_|$)/i;
  if (hasDictationAttr || VOICE_CONTROL_REGEX.test(voiceSignals)) {
    return {
      category: "unknown",
      labelEN: "Voice / Dictation Button",
      confidence: "low",
      tag,
      hintEN: ""
    };
  }
  let category = "unknown";
  let labelEN = "Unknown";
  let confidence = "low";
  let hintEN = "";
  let labelKey;
  let hintKey;
  if (tag === "input") {
    if (type === "text" || type === "search" || !type) {
      category = "input";
      labelEN = "Text Input";
      labelKey = "picker_el_input";
      confidence = "high";
      hintKey = "picker_hint_input_correct";
    } else if (type === "submit" || type === "button") {
      category = "button";
      labelEN = "Submit Button";
      labelKey = "picker_el_submit";
      confidence = "high";
      hintKey = "picker_hint_submit_correct";
    } else {
      category = "input";
      labelEN = "Input Field";
      labelKey = "picker_el_input_field";
      confidence = "medium";
    }
  } else if (tag === "textarea") {
    category = "input";
    labelEN = "Message Box";
    labelKey = "picker_el_msg_box";
    confidence = "high";
    hintKey = "picker_hint_textarea_perfect";
  } else if (tag === "button" || role === "button") {
    category = "button";
    labelEN = "Button";
    labelKey = "picker_el_button";
    confidence = "high";
    hintKey = "picker_hint_button_send";
  } else if (role === "textbox" || isContentEditable) {
    category = "input";
    labelEN = "Message Input Area";
    labelKey = "picker_el_msg_area";
    confidence = "high";
    hintKey = "picker_hint_input_correct";
  } else if (tag === "div") {
    const element = el;
    const hasClickHandler = typeof element.onclick === "function";
    const isClickable = hasClickHandler || element.getAttribute("onclick") !== null || window.getComputedStyle(element).cursor === "pointer";
    if (isClickable) {
      category = "button";
      labelEN = "Clickable Area";
      labelKey = "picker_el_clickable";
      confidence = "medium";
      hintKey = "picker_hint_clickable";
    } else {
      category = "container";
      labelEN = "Container";
      labelKey = "picker_el_container";
      confidence = "low";
      hintKey = "picker_hint_generic_box";
    }
  } else if (["svg", "path", "img", "i"].includes(tag)) {
    category = "icon";
    labelEN = "Icon / Image";
    labelKey = "picker_el_icon";
    confidence = "low";
    hintKey = "picker_hint_icon";
  } else if (tag === "a") {
    category = "button";
    labelEN = "Link / Button";
    labelKey = "picker_el_link";
    confidence = "medium";
  } else if (tag === "span") {
    category = "text";
    labelEN = "Text Span";
    labelKey = "picker_el_text";
    confidence = "low";
    hintKey = "picker_hint_text";
  } else if (tag === "form") {
    category = "container";
    labelEN = "Form Container";
    labelKey = "picker_el_form";
    confidence = "low";
    hintKey = "picker_hint_form";
  }
  return { category, labelEN, labelKey, confidence, tag, hintKey, hintEN };
};
        const buildFingerprintIdentityFields = function buildFingerprintIdentityFields(fields) {
  const {
    tag,
    role,
    type,
    contentEditable: isContentEditable,
    includeText: isIncludeText,
    text,
    name,
    placeholder,
    ariaLabel,
    dataTestId,
    safeId,
    classTokens
  } = fields;
  return {
    tag,
    ...role ? { role } : {},
    ...type ? { type } : {},
    ...isContentEditable ? { contentEditable: true } : {},
    ...isIncludeText ? { text: text ?? null } : {},
    ...name ? { name } : {},
    ...placeholder ? { placeholder } : {},
    ...ariaLabel ? { ariaLabel } : {},
    ...dataTestId ? { dataTestId } : {},
    ...safeId ? { safeId } : {},
    ...classTokens && classTokens.length > 0 ? { classTokens } : {}
  };
};
        const generateLocatorBundle = function generateLocatorBundle(el, kind) {
  if (!el) return null;
  const tag = el.tagName.toLowerCase();
  const primaryAttribute = getPrimaryAttribute(el, kind);
  const candidates = buildCssCandidates(el, kind);
  const role = el.getAttribute("role");
  const type = el.getAttribute("type");
  const placeholder = el.getAttribute("placeholder");
  const ariaLabel = el.getAttribute("aria-label");
  const isContentEditable = isElementContentEditable(el);
  const safeId = getSafeId(el);
  const dataTestId = el.getAttribute("data-testid");
  const classTokens = getSafeClassTokens(el);
  const fingerprint = {
    ...buildFingerprintIdentityFields({
      tag,
      role,
      type,
      contentEditable: isContentEditable,
      includeText: kind === "button",
      text: kind === "button" ? getVisibleText(el) : null,
      name: primaryAttribute?.attribute === "name" ? primaryAttribute.value : void 0,
      placeholder,
      ariaLabel,
      dataTestId,
      safeId,
      classTokens
    }),
    localPath: buildLocalPath(el),
    hostChain: buildHostChain(el)
  };
  return {
    primarySelector: pickVerifiedPrimary(el, candidates),
    candidates,
    fingerprint
  };
};
    const DISCOVERY_INPUT_MIN_SCORE = 55;
    const DISCOVERY_BUTTON_MIN_SCORE = 50;
    const DISCOVERY_MIN_SCORE_GAP = 15;
    const DISCOVERY_PAIR_MIN_SCORE = 55;
    const DISCOVERY_PROBE_MAX_MUTATIONS = 120;
    const discoveryNormalizeText = function discoveryNormalizeText(value) {
  return String(value || "").replaceAll(/\s+/g, " ").trim().toLowerCase();
};
    const discoveryReadSignals = function discoveryReadSignals(el) {
  const tag = (el.tagName || "").toLowerCase();
  const role = discoveryNormalizeText(el.getAttribute("role"));
  const type = discoveryNormalizeText(el.getAttribute("type"));
  const aria = discoveryNormalizeText(el.getAttribute("aria-label"));
  const title = discoveryNormalizeText(el.getAttribute("title"));
  const testId = discoveryNormalizeText(
    el.getAttribute("data-testid") || el.getAttribute("data-test-id")
  );
  const name = discoveryNormalizeText(el.getAttribute("name"));
  const placeholder = discoveryNormalizeText(el.getAttribute("placeholder"));
  const id = discoveryNormalizeText(el.getAttribute("id"));
  const className = typeof el.className === "string" ? discoveryNormalizeText(el.className) : "";
  const text = tag === "button" || role === "button" ? discoveryNormalizeText(el.innerText || el.textContent || "").slice(0, 120) : "";
  const combined = [aria, title, testId, name, placeholder, id, className, text].join(" ");
  return { tag, role, type, aria, title, testId, name, placeholder, id, className, text, combined };
};
    const discoveryIsVisibleElement = function discoveryIsVisibleElement(el) {
  if (!el || !el.isConnected) return false;
  try {
    if (el.closest("[inert]")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
  } catch {
  }
  let rect;
  try {
    rect = el.getBoundingClientRect();
  } catch {
    return false;
  }
  if (rect.width < 8 || rect.height < 8) return false;
  if (rect.bottom < -24) return false;
  if (rect.top > (window.innerHeight || 0) + 120) return false;
  try {
    const style = window.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    if (style.pointerEvents === "none") return false;
    if (Number(style.opacity) === 0) return false;
  } catch {
  }
  return true;
};
    const discoveryIsEditableHost = function discoveryIsEditableHost(el) {
  if (!el || !isElementContentEditable(el)) return false;
  const parent = el.parentElement;
  return !parent || !isElementContentEditable(parent);
};
    const discoveryIsTextEntryControl = function discoveryIsTextEntryControl(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag === "textarea") return true;
  if (tag === "input") {
    const type = discoveryNormalizeText(el.getAttribute("type") || "text");
    return ["text", "search", "email", "url", "tel", "number", ""].includes(type);
  }
  return discoveryIsEditableHost(el);
};
    const discoveryIsBlockedControl = function discoveryIsBlockedControl(el) {
  if (!el || el.nodeType !== 1) return false;
  for (const attribute of [
    "data-start-dictation",
    "data-cancel-dictation",
    "data-submit-dictation"
  ]) {
    if (el.hasAttribute(attribute)) return true;
  }
  const signals = discoveryReadSignals(el);
  const blocked = /(^|\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio|attach|attachment|upload|file|dosya|ekle|camera|kamera|image|photo|görsel|gorsel|add-file|search|ara|mod[a-zçğıöşü]*|new-chat|newchat|new conversation|yeni sohbet|menu|menü|more options|sidebar|settings|ayarlar|stop|durdur|regenerate|yeniden oluştur|copy|kopyala|feedback|geri bildirim|thumb|rate|close|kapat|dismiss)(\s|-|_|$)/i;
  return blocked.test(signals.combined);
};
    const discoveryHasSendSignal = function discoveryHasSendSignal(el) {
  if (!el || el.nodeType !== 1) return false;
  const signals = discoveryReadSignals(el);
  return /\b(send|gönder|gonder|submit|env(í|i)ar|envoyer|senden|yanıtla|yanitla)\b|send-?message|sendmessage|send_message|composer-?send|send-button|sendbutton|submit_message|message_send|send_/i.test(
    signals.combined
  ) || el.hasAttribute("data-composer-submit");
};
    const discoveryHasComposerMarker = function discoveryHasComposerMarker(el) {
  if (!el) return false;
  try {
    return Boolean(
      el.matches(
        '[data-composer-body], [data-composer-input], [data-composer-layout], [data-composer-footer], [data-testid*="composer" i], [data-testid*="prompt" i], [class*="composer" i], form, [role="form"]'
      )
    );
  } catch {
    return false;
  }
};
    const discoveryLooksLikeSearchField = function discoveryLooksLikeSearchField(signals) {
  if (signals.type === "search" || signals.role === "searchbox") return true;
  const hasSearch = /\b(search|ara|find|filter|filtre)\b/i.test(signals.combined);
  if (!hasSearch) return false;
  return !/\b(ask|message|prompt|chat|sor|yaz|composer|send a message)\b/i.test(signals.combined);
};
    const discoveryInPageChrome = function discoveryInPageChrome(el) {
  try {
    return Boolean(el.closest('header, nav, [role="banner"], [role="navigation"]'));
  } catch {
    return false;
  }
};
    const discoveryIsDisabled = function discoveryIsDisabled(el) {
  if (el.disabled === true) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  const tag = (el.tagName || "").toLowerCase();
  if ((tag === "input" || tag === "textarea") && el.readOnly === true) {
    return true;
  }
  try {
    if (el.closest("[inert]")) return true;
  } catch {
  }
  return false;
};
    const discoveryResolveTextEntry = function discoveryResolveTextEntry(el) {
  if (!el || el.nodeType !== 1) return null;
  if (discoveryIsTextEntryControl(el)) return el;
  let roleBox = null;
  try {
    roleBox = el.closest('[role="textbox"], [role="searchbox"]');
  } catch {
    roleBox = null;
  }
  if (!roleBox) return null;
  try {
    const control = roleBox.querySelector('button, [role="button"], a');
    if (control && !control.contains(el)) return null;
  } catch {
  }
  try {
    return roleBox.querySelector('textarea, input, [contenteditable="true"]') || roleBox;
  } catch {
    return roleBox;
  }
};
    const discoveryCollectRoots = function discoveryCollectRoots() {
  const roots = [document];
  const maxRoots = 8;
  const walk = (root) => {
    if (roots.length >= maxRoots) return;
    let hosts = [];
    try {
      hosts = [...root.querySelectorAll("*")].slice(0, 2500);
    } catch {
      return;
    }
    for (const host of hosts) {
      if (roots.length >= maxRoots) return;
      const shadow = host.shadowRoot;
      if (shadow) {
        roots.push(shadow);
        walk(shadow);
      }
      const tag = (host.tagName || "").toLowerCase();
      if (tag === "iframe" || tag === "frame") {
        let inner = null;
        try {
          inner = host.contentDocument;
        } catch {
          inner = null;
        }
        if (inner) {
          roots.push(inner);
          walk(inner);
        }
      }
    }
  };
  walk(document);
  return roots;
};
    const discoveryCollectInputCandidates = function discoveryCollectInputCandidates(rootsHint) {
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const root of rootsHint ?? discoveryCollectRoots()) {
    let matches = [];
    try {
      matches = [
        ...root.querySelectorAll(
          'textarea, input, [contenteditable="true"], [role="textbox"], [role="searchbox"]'
        )
      ];
    } catch {
      continue;
    }
    for (const match of matches) {
      const resolved = discoveryResolveTextEntry(match);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      result.push(resolved);
    }
  }
  return result;
};
    const discoveryFindComposerContainer = function discoveryFindComposerContainer(input) {
  if (!input) return null;
  const markers = [
    "[data-composer-body]",
    "[data-composer-input]",
    "[data-composer-layout]",
    "[data-composer-footer]",
    '[data-testid*="composer" i]',
    '[data-testid*="prompt" i]',
    '[class*="composer" i]',
    "form",
    '[role="form"]'
  ];
  const containsControl = (root) => {
    try {
      return Boolean(
        root.querySelector('button, [role="button"], input[type="submit"], input[type="button"]')
      );
    } catch {
      return false;
    }
  };
  for (const marker of markers) {
    try {
      const container = input.closest(marker);
      if (container && container !== document.body && container !== document.documentElement) {
        if (containsControl(container)) return container;
      }
    } catch {
    }
  }
  let node = input.parentElement;
  for (let depth = 0; node && depth < 6; depth++) {
    if (node !== document.body && node !== document.documentElement && containsControl(node)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
};
    const discoveryRejectHiddenOrBlocked = function discoveryRejectHiddenOrBlocked(el, signals) {
  if (!discoveryIsVisibleElement(el)) return { score: 0, signals, rejected: "hidden" };
  if (discoveryIsDisabled(el)) {
    return { score: 0, signals: ["blocked_control"], rejected: "blocked_control" };
  }
  return null;
};
    const discoveryScoreInputCandidate = function discoveryScoreInputCandidate(el) {
  const signals = [];
  const blocked = discoveryRejectHiddenOrBlocked(el, signals);
  if (blocked) return blocked;
  const info = discoveryReadSignals(el);
  if (discoveryLooksLikeSearchField(info)) {
    return { score: 0, signals: ["search_fields"], rejected: "search_field" };
  }
  if (discoveryInPageChrome(el)) {
    return { score: 0, signals: ["page_chrome"], rejected: "hidden" };
  }
  if (!discoveryIsTextEntryControl(el)) {
    return { score: 0, signals, rejected: "not_found" };
  }
  let score = 0;
  if (info.tag === "textarea") {
    score += 32;
    signals.push("textarea");
  }
  if (discoveryIsEditableHost(el)) {
    score += 28;
    signals.push("contenteditable_host");
  }
  if (info.role === "textbox") {
    score += 24;
    signals.push("role_textbox");
  }
  if (info.tag === "input" && ["text", "search", ""].includes(info.type)) {
    score += 16;
    signals.push("text_input");
  }
  if (/\b(message|ask|prompt|type|yaz|sor|chat|composer|mesaj)\b/i.test(info.placeholder)) {
    score += 20;
    signals.push("placeholder_semantic");
  }
  if (/\b(message|ask|prompt|chat|composer|mesaj)\b/i.test(info.aria)) {
    score += 16;
    signals.push("aria_semantic");
  }
  if (/(composer|prompt|message|chat|input)/i.test(info.testId)) {
    score += 14;
    signals.push("testid_semantic");
  }
  if (/(composer|prompt|message|chat|input|editor)/i.test(info.id)) {
    score += 10;
    signals.push("id_semantic");
  }
  if (/(prosemirror|ql-editor|lexical|slate)/i.test(info.className)) {
    score += 12;
    signals.push("editor_family");
  }
  if (el.closest('[data-composer-body], [data-composer-input], [data-testid*="composer" i]')) {
    score += 12;
    signals.push("composer_marker");
  }
  let rect = null;
  try {
    rect = el.getBoundingClientRect();
  } catch {
    rect = null;
  }
  if (rect) {
    const viewportHeight = window.innerHeight || 800;
    if (rect.bottom > viewportHeight * 0.55) {
      score += 12;
      signals.push("bottom_band");
    }
    if (rect.width >= 240) {
      score += 6;
      signals.push("wide");
    }
  }
  if (isElementContentEditable(el) && !discoveryIsEditableHost(el)) {
    return { score: 0, signals: ["nested_editable"], rejected: "nested_editable" };
  }
  if (info.tag === "input" && ["password", "email", "number", "hidden", "file"].includes(info.type)) {
    return { score: 0, signals: ["unsupported_input_type"], rejected: "not_found" };
  }
  return { score: Math.min(100, score), signals, rejected: null };
};
    const discoveryScoreButtonCandidate = function discoveryScoreButtonCandidate(el, input, isWithinComposer) {
  const signals = [];
  const blocked = discoveryRejectHiddenOrBlocked(el, signals);
  if (blocked) return blocked;
  if (discoveryIsBlockedControl(el)) {
    return { score: 0, signals: ["blocked_control"], rejected: "blocked_control" };
  }
  const info = discoveryReadSignals(el);
  const isButtonLike = info.tag === "button" || info.role === "button" || info.tag === "input" && (info.type === "submit" || info.type === "button");
  if (!isButtonLike) return { score: 0, signals, rejected: "not_found" };
  if (discoveryInPageChrome(el)) {
    return { score: 0, signals: ["page_chrome"], rejected: "hidden" };
  }
  let score = 0;
  if (info.tag === "button") {
    score += 18;
    signals.push("button");
  }
  if (info.role === "button") {
    score += 14;
    signals.push("role_button");
  }
  if (info.type === "submit") {
    score += 24;
    signals.push("type_submit");
  }
  if (el.hasAttribute("data-composer-submit")) {
    score += 24;
    signals.push("composer_submit");
  }
  if (discoveryHasSendSignal(el)) {
    score += 30;
    signals.push("send_signal");
  }
  if (info.tag === "button" && !info.text && !info.aria && !info.title && !info.testId) {
    score += 8;
    signals.push("icon_only");
  }
  let form = null;
  try {
    form = el.closest('form, [role="form"]');
  } catch {
    form = null;
  }
  if (form) {
    score += 10;
    signals.push("in_form");
  }
  if (isWithinComposer) {
    score += 18;
    signals.push("in_composer");
  }
  if (input) {
    try {
      const a = input.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
      const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
      const distance = Math.max(dx, dy);
      if (distance <= 120) {
        score += 12;
        signals.push("near_composer");
      }
      if (Math.abs(b.bottom - a.bottom) <= 64) {
        score += 8;
        signals.push("same_band");
      }
    } catch {
    }
  }
  if (!isWithinComposer && !signals.includes("near_composer") && !discoveryHasSendSignal(el)) {
    return { score: 0, signals: ["unrelated_form"], rejected: "pair_mismatch" };
  }
  return { score: Math.min(100, score), signals, rejected: null };
};
    const discoveryBestCandidate = function discoveryBestCandidate(candidates, scoreOf) {
  const scored = candidates.map((candidate) => ({ candidate, ...scoreOf(candidate) }));
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0] || null;
  if (!best) {
    return {
      candidate: null,
      score: 0,
      scoreGap: 0,
      candidateCount: 0,
      signals: [],
      rejected: "not_found"
    };
  }
  const runnerUp = scored[1];
  const scoreGap = runnerUp ? best.score - runnerUp.score : best.score;
  return {
    candidate: best.candidate,
    score: best.score,
    scoreGap: Math.max(0, scoreGap),
    candidateCount: candidates.length,
    signals: best.signals,
    rejected: best.rejected
  };
};
    const discoveryCommonAncestor = function discoveryCommonAncestor(a, b) {
  if (!a || !b) return null;
  const ancestors = /* @__PURE__ */ new Set();
  let node = a;
  for (let depth = 0; node && depth < 32; depth++) {
    ancestors.add(node);
    node = node.parentElement;
  }
  node = b;
  for (let depth = 0; node && depth < 32; depth++) {
    if (ancestors.has(node)) return node;
    node = node.parentElement;
  }
  return null;
};
    const discoveryAncestorDistance = function discoveryAncestorDistance(a, b, ancestor) {
  const depthOf = (el) => {
    let depth = 0;
    let node = el;
    while (node && node !== ancestor && depth < 32) {
      node = node.parentElement;
      depth += 1;
    }
    return depth;
  };
  return Math.max(depthOf(a), depthOf(b));
};
    const discoveryIsActiveComposer = function discoveryIsActiveComposer(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el === document.body || el === document.documentElement) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag === "textarea" || tag === "input") {
    if (discoveryIsDisabled(el)) return false;
    if (el.readOnly === true) return false;
  }
  if (el.getAttribute("aria-hidden") === "true") return false;
  if (!discoveryIsTextEntryControl(el)) return false;
  if (!discoveryIsVisibleElement(el)) return false;
  if (!discoveryIsEditableHost(el) && tag !== "textarea" && tag !== "input") return false;
  return true;
};
    const discoveryCountOtherActiveComposers = function discoveryCountOtherActiveComposers(root, owner) {
  if (!root) return 0;
  const selector = 'textarea, input, [contenteditable="true"]';
  const seen = /* @__PURE__ */ new Set();
  const ownedByComposer = (el) => {
    if (!owner) return false;
    let node = el;
    for (let depth = 0; node && depth < 16; depth += 1) {
      if (node === owner) return true;
      const rootNode = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = rootNode && rootNode.nodeType === 11 && rootNode.host ? rootNode.host : null;
    }
    return false;
  };
  let count = 0;
  const consider = (el) => {
    if (seen.has(el)) return;
    seen.add(el);
    if (ownedByComposer(el)) return;
    if (discoveryIsActiveComposer(el)) count += 1;
  };
  const scan = (parent, depth) => {
    try {
      for (const el of parent.querySelectorAll(selector)) consider(el);
      if (depth >= 4) return;
      for (const host of parent.querySelectorAll("*")) {
        const shadow = host.shadowRoot;
        if (shadow) scan(shadow, depth + 1);
      }
    } catch {
    }
  };
  scan(root, 0);
  return count;
};
    const discoveryPairComposerScope = function discoveryPairComposerScope(composer, button) {
  if (!composer || !button || composer === button) return null;
  try {
    if (composer.contains(button) || button.contains(composer)) return null;
  } catch {
    return null;
  }
  let composerForm = null;
  let buttonForm = null;
  try {
    composerForm = composer.closest('form, [role="form"]');
    buttonForm = button.closest('form, [role="form"]');
  } catch {
    composerForm = null;
    buttonForm = null;
  }
  if (composerForm && buttonForm && composerForm !== buttonForm) return null;
  let scope = null;
  const shell = discoveryFindComposerContainer(composer);
  if (shell) {
    try {
      if (shell.contains(button)) scope = shell;
    } catch {
      scope = null;
    }
  }
  if (!scope) {
    const common = discoveryCommonAncestor(composer, button);
    if (!common || common === document.body || common === document.documentElement) return null;
    if (discoveryAncestorDistance(composer, button, common) > 3) return null;
    scope = common;
  }
  if (!scope || scope === document.body || scope === document.documentElement) return null;
  try {
    if (!scope.contains(button)) return null;
  } catch {
    return null;
  }
  if (discoveryCountOtherActiveComposers(scope, composer) > 0) return null;
  return scope;
};
    const discoveryPairEvidenceFor = function discoveryPairEvidenceFor(input, button, composerHint) {
  const signals = [];
  if (!input || !button) {
    return {
      score: 0,
      rejected: true,
      signals: ["missing_element"],
      commonAncestorDepth: 99,
      visualDistance: 9999,
      sameComposerContainer: false,
      sameForm: false
    };
  }
  let inputForm = null;
  let buttonForm = null;
  try {
    inputForm = input.closest('form, [role="form"]');
    buttonForm = button.closest('form, [role="form"]');
  } catch {
  }
  const isSameForm = Boolean(inputForm && buttonForm && inputForm === buttonForm);
  if (inputForm && buttonForm && inputForm !== buttonForm) {
    return {
      score: 0,
      rejected: true,
      signals: ["different_form"],
      commonAncestorDepth: 99,
      visualDistance: 9999,
      sameComposerContainer: false,
      sameForm: false
    };
  }
  const ancestor = discoveryCommonAncestor(input, button);
  const depth = ancestor ? discoveryAncestorDistance(input, button, ancestor) : 99;
  const inputComposer = composerHint !== void 0 ? composerHint : discoveryFindComposerContainer(input);
  const isSameComposerContainer = Boolean(
    inputComposer && (inputComposer === button || inputComposer.contains(button))
  );
  let visualDistance = 9999;
  try {
    const a = input.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
    const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
    visualDistance = Math.round(Math.max(dx, dy));
  } catch {
  }
  let score = 0;
  if (isSameForm) {
    score += 40;
    signals.push("same_form");
  }
  if (isSameComposerContainer) {
    score += 45;
    signals.push("same_composer");
  }
  if (depth <= 2) {
    score += 20;
    signals.push("near_ancestor");
  } else if (depth <= 5) {
    score += 10;
    signals.push("shared_ancestor");
  } else if (depth <= 8) {
    score += 8;
    signals.push("shared_ancestor");
  }
  if (discoveryHasComposerMarker(ancestor)) {
    score += 15;
    signals.push("composer_ancestor");
  }
  if (visualDistance <= 200) {
    score += 15;
    signals.push("visual_proximity");
  } else if (visualDistance <= 420) {
    score += 6;
    signals.push("visual_nearby");
  }
  const isRootLevel = !ancestor || ancestor === document.body || ancestor === document.documentElement;
  if (!isSameComposerContainer && !isSameForm && isRootLevel && visualDistance > 300) {
    return {
      score: 0,
      rejected: true,
      signals: [...signals, "unrelated_regions"],
      commonAncestorDepth: depth,
      visualDistance,
      sameComposerContainer: isSameComposerContainer,
      sameForm: isSameForm
    };
  }
  return {
    score: Math.min(100, score),
    rejected: false,
    signals,
    commonAncestorDepth: depth,
    visualDistance,
    sameComposerContainer: isSameComposerContainer,
    sameForm: isSameForm
  };
};
    const discoveryCollectButtonCandidates = function discoveryCollectButtonCandidates(input, shouldScopeToComposer, composerHint, rootsHint) {
  const composer = shouldScopeToComposer ? composerHint !== void 0 ? composerHint : discoveryFindComposerContainer(input) : null;
  const roots = composer ? [composer] : rootsHint ?? discoveryCollectRoots();
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const root of roots) {
    let matches = [];
    try {
      matches = [
        ...root.querySelectorAll(
          'button, [role="button"], input[type="submit"], input[type="button"], [data-composer-submit]'
        )
      ];
    } catch {
      continue;
    }
    for (const match of matches) {
      if (seen.has(match)) continue;
      seen.add(match);
      result.push(match);
    }
  }
  return result;
};
    const discoverySelectorSegment = function discoverySelectorSegment(el) {
  const tag = el.tagName.toLowerCase();
  const safeId = getSafeId(el);
  if (safeId) return "#" + cssEscape(safeId);
  const testId = el.getAttribute("data-testid");
  if (testId && testId.length < 256) {
    return tag + '[data-testid="' + escapeCssStringValue(testId) + '"]';
  }
  const nth = getNthChild(el);
  return nth ? tag + ":nth-child(" + nth + ")" : tag;
};
    const discoveryLocalPath = function discoveryLocalPath(el) {
  const path = [];
  let current = el;
  while (current && path.length < 8) {
    path.unshift(discoverySelectorSegment(current));
    current = current.parentElement;
  }
  return path;
};
    const discoveryHostChain = function discoveryHostChain(el) {
  const chain = [];
  let root = el.getRootNode();
  let depth = 0;
  while (root && "host" in root && root.host instanceof Element && depth < 8) {
    const host = root.host;
    chain.unshift({
      selector: discoverySelectorSegment(host),
      tag: host.tagName.toLowerCase(),
      safeId: getSafeId(host),
      dataTestId: host.getAttribute("data-testid"),
      classTokens: getSafeClassTokens(host),
      nthChild: getNthChild(host)
    });
    root = host.getRootNode();
    depth += 1;
  }
  return chain;
};
    const discoveryBuildBundle = function discoveryBuildBundle(el, kind) {
  if (!el) return null;
  const candidates = buildCssCandidates(el, kind);
  if (!candidates || candidates.length === 0) return null;
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role");
  const type = el.getAttribute("type");
  const placeholder = el.getAttribute("placeholder");
  const ariaLabel = el.getAttribute("aria-label");
  const dataTestId = el.getAttribute("data-testid");
  const safeId = getSafeId(el);
  const classTokens = getSafeClassTokens(el);
  const text = kind === "button" ? String(el.innerText || el.textContent || "").replaceAll(/\s+/g, " ").trim().slice(0, 256) : "";
  const fingerprint = { tag };
  if (role) fingerprint.role = role;
  if (type) fingerprint.type = type;
  if (kind === "input" && isElementContentEditable(el)) fingerprint.contentEditable = true;
  if (kind === "button" && text) fingerprint.text = text;
  if (placeholder) fingerprint.placeholder = placeholder;
  if (ariaLabel) fingerprint.ariaLabel = ariaLabel;
  if (dataTestId) fingerprint.dataTestId = dataTestId;
  if (safeId) fingerprint.safeId = safeId;
  if (classTokens.length > 0) fingerprint.classTokens = classTokens;
  fingerprint.localPath = discoveryLocalPath(el);
  fingerprint.hostChain = discoveryHostChain(el);
  return { selector: candidates[0], candidates, fingerprint };
};
    const discoveryComposerIsEmpty = function discoveryComposerIsEmpty(el) {
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag === "textarea" || tag === "input") {
    if (String(el.value || "").length > 0) return false;
  } else {
    const text = String(el.innerText || el.textContent || "");
    if (text.replaceAll(/[\n\r\u200b]/g, "").length > 0) return false;
  }
  try {
    if (el.querySelector("img, figure, picture, video, audio, a[href]")) return false;
    if (el.querySelector('[data-mention], [data-testid="mention"]')) return false;
    const nested = el.querySelector('[contenteditable="true"], textarea, input');
    if (nested && nested !== el) return false;
  } catch {
  }
  return true;
};
    const discoveryComposerIsProbeable = function discoveryComposerIsProbeable(el) {
  if (!el || !el.isConnected) return false;
  if (discoveryIsDisabled(el)) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag !== "textarea" && tag !== "input" && !isElementContentEditable(el)) return false;
  return true;
};
    const discoveryDeepActiveElement = function discoveryDeepActiveElement() {
  let active = document.activeElement;
  let depth = 0;
  while (active && depth < 8) {
    const shadow = active.shadowRoot;
    if (!shadow || !shadow.activeElement) break;
    active = shadow.activeElement;
    depth += 1;
  }
  return active;
};
    const discoverySnapshotRegion = function discoverySnapshotRegion(root) {
  if (!root) return [];
  const records = [];
  let nodes = [];
  try {
    nodes = [
      ...root.querySelectorAll(
        'button, [role="button"], input, [data-composer-submit], [aria-disabled], [disabled]'
      )
    ].slice(0, 120);
  } catch {
    return records;
  }
  for (const node of nodes) {
    records.push({
      tag: (node.tagName || "").toLowerCase(),
      role: node.getAttribute("role") || "",
      type: node.getAttribute("type") || "",
      testId: node.getAttribute("data-testid") || "",
      ariaLabel: node.getAttribute("aria-label") || "",
      title: node.getAttribute("title") || "",
      composerSubmit: node.hasAttribute("data-composer-submit"),
      disabled: discoveryIsDisabled(node),
      visible: discoveryIsVisibleElement(node),
      rect: (() => {
        try {
          const r = node.getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
        } catch {
          return [0, 0, 0, 0];
        }
      })()
    });
  }
  return records;
};
    const discoverySnapshotKey = function discoverySnapshotKey(record) {
  return [
    record.tag,
    record.role,
    record.type,
    record.testId,
    record.ariaLabel,
    record.title,
    record.composerSubmit ? "submit" : ""
  ].join("|");
};
    const discoveryDiffRegion = function discoveryDiffRegion(before, after) {
  const beforeMap = /* @__PURE__ */ new Map();
  for (const record of before) beforeMap.set(discoverySnapshotKey(record), record);
  const afterMap = /* @__PURE__ */ new Map();
  for (const record of after) afterMap.set(discoverySnapshotKey(record), record);
  let appearedControls = 0;
  let disappearedControls = 0;
  let enabledControls = 0;
  let disabledControls = 0;
  let attributeChanges = 0;
  for (const [key, record] of afterMap) {
    const previous = beforeMap.get(key);
    if (!previous) {
      appearedControls += 1;
      continue;
    }
    if (previous.disabled === true && record.disabled === false) enabledControls += 1;
    if (previous.disabled === false && record.disabled === true) disabledControls += 1;
    if (previous.visible !== record.visible) attributeChanges += 1;
    if (String(previous.composerSubmit) !== String(record.composerSubmit)) attributeChanges += 1;
  }
  for (const key of beforeMap.keys()) {
    if (!afterMap.has(key)) disappearedControls += 1;
  }
  return {
    appearedControls,
    disappearedControls,
    enabledControls,
    disabledControls,
    attributeChanges
  };
};
    const discoveryDiscoverComposerPair = function discoveryDiscoverComposerPair() {
  const href = String(typeof location !== "undefined" && location.href || "");
  const roots = discoveryCollectRoots();
  const inputs = discoveryCollectInputCandidates(roots);
  const inputBest = discoveryBestCandidate(inputs, discoveryScoreInputCandidate);
  const inputElement = inputBest.candidate;
  const composer = discoveryFindComposerContainer(inputElement);
  let buttons = discoveryCollectButtonCandidates(inputElement, true, composer, roots);
  if (buttons.length === 0 && inputElement) {
    buttons = discoveryCollectButtonCandidates(inputElement, false, null, roots);
  }
  let buttonBest = discoveryBestCandidate(
    buttons,
    (el) => discoveryScoreButtonCandidate(el, inputElement, Boolean(composer?.contains(el)))
  );
  let pair = discoveryPairEvidenceFor(
    inputElement,
    buttonBest.candidate,
    composer
  );
  if (pair.rejected && inputElement) {
    const scoped = discoveryCollectButtonCandidates(inputElement, true, composer, roots);
    if (scoped.length > 0) {
      const retry = discoveryBestCandidate(
        scoped,
        (el) => discoveryScoreButtonCandidate(el, inputElement, Boolean(composer?.contains(el)))
      );
      const retryPair = discoveryPairEvidenceFor(
        inputElement,
        retry.candidate,
        composer
      );
      if (!retryPair.rejected) {
        buttonBest = retry;
        pair = retryPair;
      }
    }
  }
  const inputBundle = inputBest.candidate ? discoveryBuildBundle(inputElement, "input") : null;
  const acceptedInput = inputBundle && inputBest.rejected === null && inputBest.score >= DISCOVERY_INPUT_MIN_SCORE && inputBest.scoreGap >= DISCOVERY_MIN_SCORE_GAP ? inputBundle : null;
  const buttonElement = buttonBest.candidate;
  const buttonBundle = buttonElement ? discoveryBuildBundle(buttonElement, "button") : null;
  const hasFunctionalButtonEvidence = Boolean(
    buttonElement && (discoveryHasSendSignal(buttonElement) || buttonElement.hasAttribute("data-composer-submit") || buttonBest.signals.includes("type_submit") || buttonBest.candidateCount === 1 && buttonBest.signals.includes("in_composer"))
  );
  const acceptedButton = acceptedInput && buttonBundle && hasFunctionalButtonEvidence && buttonBest.rejected === null && !pair.rejected && buttonBest.score >= DISCOVERY_BUTTON_MIN_SCORE && buttonBest.scoreGap >= DISCOVERY_MIN_SCORE_GAP && pair.score >= DISCOVERY_PAIR_MIN_SCORE ? buttonBundle : null;
  const result = {
    stage: "semantic",
    href,
    cancelled: false,
    input: acceptedInput,
    button: acceptedButton,
    inputEvidence: {
      selector: inputBundle ? inputBundle.selector : null,
      score: inputBest.score,
      scoreGap: inputBest.scoreGap,
      candidateCount: inputBest.candidateCount,
      signals: inputBest.signals,
      rejected: inputBest.rejected
    },
    buttonEvidence: {
      selector: buttonBundle ? buttonBundle.selector : null,
      score: buttonBest.score,
      scoreGap: buttonBest.scoreGap,
      candidateCount: buttonBest.candidateCount,
      signals: buttonBest.signals,
      rejected: pair.rejected ? "pair_mismatch" : buttonBest.rejected
    },
    pairEvidence: {
      score: pair.score,
      rejected: pair.rejected,
      signals: pair.signals,
      commonAncestorDepth: pair.commonAncestorDepth,
      visualDistance: pair.visualDistance,
      sameComposerContainer: pair.sameComposerContainer,
      sameForm: pair.sameForm
    },
    differential: null,
    behavioral: null
  };
  return {
    result,
    inputElement: acceptedInput ? inputElement : null,
    buttonElement: acceptedButton ? buttonElement : null
  };
};
    const discoveryLearnedEvidence = function discoveryLearnedEvidence(observation) {
  const independentSignals = (observation.composerFocused ? 1 : 0) + (observation.composerEdited ? 1 : 0) + (observation.sendControlClicked || observation.enterPressed ? 1 : 0) + (observation.composerCleared ? 1 : 0) + (observation.conversationChanged ? 1 : 0) + (observation.sendControlConfirmed ? 1 : 0);
  return {
    composerFocused: observation.composerFocused === true,
    composerEdited: observation.composerEdited === true,
    sendControlClicked: observation.sendControlClicked === true,
    enterPressed: observation.enterPressed === true,
    composerCleared: observation.composerCleared === true,
    conversationChanged: observation.conversationChanged === true,
    sendControlConfirmed: observation.sendControlConfirmed === true,
    independentSignals
  };
};
  const mainDoc = document;
  let step = 'input';
        const getEventContext = (event) => {
            var path = null;
            var rawTarget = null;
            if (event && typeof event.composedPath === 'function') {
                path = event.composedPath();
                for (var i = 0; i < path.length; i++) {
                    var c = path[i];
                    if (c && c.nodeType === 1) {
                        rawTarget = c;
                        break;
                    }
                }
            } else if (event && event.target) {
                var t = event.target;
                rawTarget = t.nodeType === 1 ? t : (t.parentElement || null);
                path = [];
            }
            return { rawTarget: rawTarget, path: path || [] };
        };

        const ancestorChain = (el) => {
            var a = [];
            var n = el;
            for (var d = 0; n && n.nodeType === 1 && d < 16; d++) {
                a.push(n);
                n = n.parentElement;
            }
            return a;
        };

        const isButtonLikeNode = (node) => {
            if (!node || node.nodeType !== 1) return false;
            try {
                var tag = (node.tagName || '').toLowerCase();
                if (tag === 'button' || tag === 'a') return true;
                if (tag === 'input') {
                    var t = (node.getAttribute && node.getAttribute('type')) || '';
                    if (t === 'submit' || t === 'button') return true;
                }
                if (node.getAttribute && node.getAttribute('role') === 'button') return true;
            } catch (e) { /* attribute read failed: not button-like */ }
            return false;
        };

        // A text-entry control is the element the automation can actually write
        // into: <input> of a text-like type, <textarea>, or a contenteditable
        // root. A bare [role="textbox"] wrapper is deliberately NOT one — the
        // runtime's value setters would write a JS property on a plain <div>
        // and the text would never reach the editor (see resolveTextEntryControl).
        //
        // "contenteditable root" means the editing host, not any descendant:
        // isContentEditable is inherited, so a <p> inside ChatGPT's
        // ProseMirror composer reports true. Resolving that paragraph stored the
        // selector "p", which the app's verifier cannot identify as the composer.
        const isEditableHost = (node) => {
            if (!isElementContentEditable(node)) return false;
            var parent = node.parentElement;
            return !parent || !isElementContentEditable(parent);
        };

        const isTextEntryControl = (node) => {
            if (!node || node.nodeType !== 1) return false;
            try {
                var tag = (node.tagName || '').toLowerCase();
                if (tag === 'textarea') return true;
                if (tag === 'input') {
                    var type = ((node.getAttribute && node.getAttribute('type')) || 'text').toLowerCase();
                    return ['text', 'search', 'email', 'url', 'tel', 'password', 'number', ''].indexOf(type) >= 0;
                }
                return isEditableHost(node);
            } catch (e) { return false; }
        };

        // Nearest self-or-ancestor text-entry control (inner-first). parentElement
        // does not cross shadow roots on purpose: the picker shares the same
        // root as the element it was handed.
        const findTextEntryControl = (node) => {
            var n = node;
            for (var d = 0; n && n.nodeType === 1 && d < 16; d++) {
                if (isTextEntryControl(n)) return n;
                n = n.parentElement;
            }
            return null;
        };

        // Some editors expose a non-editable [role="textbox"] container around
        // the real control (a wrapper div, a custom element, a hidden textarea).
        // Persisting the wrapper yields a locator that automation cannot type
        // into, so resolve down to the control that actually accepts text. A
        // click aimed at a button INSIDE the container stays a button.
        const resolveTextEntryControl = (node) => {
            if (!node || node.nodeType !== 1) return null;
            if (isTextEntryControl(node)) return node;
            var roleBox = null;
            try { roleBox = node.closest('[role="textbox"], [role="searchbox"]'); } catch (e) { roleBox = null; }
            if (!roleBox) return null;
            var control = null;
            try { control = node.closest('button, [role="button"], a'); } catch (e) { control = null; }
            if (control && roleBox.contains(control)) return null;
            var inner = null;
            try { inner = roleBox.querySelector('textarea, input, [contenteditable="true"]'); } catch (e) { inner = null; }
            return inner || roleBox;
        };

        // Clicking the padding of a composer bar (the rounded shell around a
        // 26px text line) is normal user behaviour, but that padding is a plain
        // container, not a text control. Resolve to the editable inside it when
        // the container really is that control's own shell — never when the
        // container is just a page section that happens to include a text box.
        const findNestedTextEntryControl = (node) => {
            if (!node || node.nodeType !== 1) return null;
            try {
                if (node === mainDoc.body || node === mainDoc.documentElement) return null;
                if (isButtonLikeNode(node)) return null;
                if (isTextEntryControl(node)) return node;

                // Hover calls this on every element transition; keep the scan
                // bounded so a page-sized container never triggers a full
                // subtree query.
                if (node.childElementCount > 40) return null;
                var nodeRect = node.getBoundingClientRect();
                if (!nodeRect || nodeRect.width <= 0 || nodeRect.height <= 0) return null;
                if (nodeRect.height > 400 || nodeRect.width > 1600) return null;

                var candidates = node.querySelectorAll('textarea, input, [contenteditable="true"], [role="textbox"]');
                var best = null;
                var bestArea = 0;
                var limit = Math.min(candidates.length, 12);
                for (var i = 0; i < limit; i++) {
                    var candidate = candidates[i];
                    if (!isTextEntryControl(candidate) || candidate.isConnected === false) continue;
                    var rect = candidate.getBoundingClientRect();
                    if (!rect || rect.width <= 0 || rect.height <= 0) continue;
                    // The control must sit inside the shell the user clicked.
                    if (rect.top < nodeRect.top - 4 || rect.bottom > nodeRect.bottom + 4) continue;
                    if (rect.left < nodeRect.left - 4 || rect.right > nodeRect.right + 4) continue;
                    var area = rect.width * rect.height;
                    if (area > bestArea) {
                        best = candidate;
                        bestArea = area;
                    }
                }
                if (!best) return null;
                // A page section is many times larger than the box inside it.
                if (bestArea * 4 < nodeRect.width * nodeRect.height) return null;
                return best;
            } catch (e) { return null; }
        };

        // Document-relative hit test that also descends into open shadow roots.
        // Used for two failures plain event targets cannot cover: a click whose
        // target was replaced by the site between mousedown and click, and a
        // scroll that moved the element under a stationary pointer.
        const deepElementFromPoint = (doc, clientX, clientY) => {
            try {
                if (!doc || typeof doc.elementFromPoint !== 'function') return null;
                var el = doc.elementFromPoint(clientX, clientY);
                for (var d = 0; el && el.shadowRoot && d < 8; d++) {
                    var inner = null;
                    try { inner = el.shadowRoot.elementFromPoint(clientX, clientY); } catch (e) { inner = null; }
                    if (!inner || inner === el) break;
                    el = inner;
                }
                return el || null;
            } catch (e) { return null; }
        };

        // Follow focus through open shadow roots: document.activeElement is the
        // host, not the editor that actually received focus.
        const deepActiveElement = (doc) => {
            try {
                var active = doc && doc.activeElement;
                for (var d = 0; active && active.shadowRoot && active.shadowRoot.activeElement && d < 8; d++) {
                    active = active.shadowRoot.activeElement;
                }
                return active || null;
            } catch (e) { return null; }
        };

        const normalizeTarget = (rawTarget, optPath) => {
            if (!rawTarget) return null;
            if (rawTarget.nodeType !== 1) return null;
            var target = rawTarget;

            if (step === 'submit' || step === 'typing') {
                // Clicking inside a text control must stay a text control. The
                // send-like climb below is meant for wrappers AROUND a button
                // (div.composer-send > button > svg); applied to an input that
                // happens to sit inside a clickable composer wrapper it
                // reported the wrapper as the send button and silently saved
                // the wrong locator.
                var entryControl = findTextEntryControl(rawTarget);
                if (entryControl) return entryControl;
                var nodes = optPath && optPath.length ? optPath : ancestorChain(rawTarget);
                var max = Math.min(nodes.length, 16);
                // Target-integrity: a send-like WRAPPER (e.g. div.composer-send)
                // must not shadow the real button inside it. Collect the
                // innermost send-like node and the innermost button-like node;
                // the interactable control wins so the persisted locator
                // describes the element automation can actually click.
                var sendLike = null;
                var btnLike = null;
                for (var j = 0; j < max; j++) {
                    var node = nodes[j];
                    if (!node || node.nodeType !== 1) continue;
                    if (!sendLike && inferSendLikeControl(node)) sendLike = node;
                    if (!btnLike && isButtonLikeNode(node)) btnLike = node;
                    if (sendLike && btnLike) break;
                }
                if (btnLike) return btnLike;
                if (sendLike) return sendLike;
                var sendBtn = rawTarget.closest('button, [role="button"], a');
                if (sendBtn) return sendBtn;
                return rawTarget;
            }

            // Step 'input': the innermost text-entry control wins, even when a
            // clickable ancestor (role="button" composer shell, card link) wraps
            // it. The old order promoted the button ancestor first and then
            // refused to upgrade to the textbox because it sat inside a
            // button — so clicking the composer of such a site did nothing but
            // flash red.
            var entry = findTextEntryControl(target);
            if (entry) return entry;

            // Role-only textbox container (no own editability): point at the
            // control inside it, otherwise keep the container as a fallback.
            var resolvedEntry = resolveTextEntryControl(target);
            if (resolvedEntry) return resolvedEntry;

            // Composer padding / shell: resolve down to the editable it wraps.
            var nestedEntry = findNestedTextEntryControl(target);
            if (nestedEntry) return nestedEntry;

            // No text control under the pointer: report the control the user
            // actually aimed at so the integrity gate can reject it visibly.
            var buttonAncestor = target.closest('button, [role="button"], a');
            if (buttonAncestor && target !== buttonAncestor) {
                target = buttonAncestor;
            }

            return target;
        };

  function normalizeTargetForKind(kind, element, path) {
      step = kind === 'input' ? 'input' : 'submit';
      return normalizeTarget(element, path);
  }

  return {
      generateLocatorBundle: generateLocatorBundle,
      getElementInfo: getElementInfo,
      normalizeTargetForKind: normalizeTargetForKind,
      isTextEntryControl: isTextEntryControl,
      findTextEntryControl: findTextEntryControl,
      isButtonLikeNode: isButtonLikeNode,
      inferSendLikeControl: inferSendLikeControl,
      deepActiveElement: deepActiveElement,
      discoverComposerPair: discoveryDiscoverComposerPair,
      // Manual guided picks use the same relation evidence the automatic
      // discovery does, so a button from another composer is refused before
      // anything is transferred to the app. The scope check is the strict one:
      // a shared form with two editors is not one composer.
      verifyComposerPair: discoveryPairEvidenceFor,
      verifyComposerScope: discoveryPairComposerScope,
      snapshotDiscoveryRegion: discoverySnapshotRegion,
      diffDiscoveryRegion: discoveryDiffRegion,
      isComposerEmpty: discoveryComposerIsEmpty,
      learnedEvidence: discoveryLearnedEvidence,
      findComposerContainer: discoveryFindComposerContainer,
      discoveryThresholds: {
          inputMinScore: DISCOVERY_INPUT_MIN_SCORE,
          buttonMinScore: DISCOVERY_BUTTON_MIN_SCORE,
          minScoreGap: DISCOVERY_MIN_SCORE_GAP,
          pairMinScore: DISCOVERY_PAIR_MIN_SCORE
      }
  };
})();
