/**
 * Parsing and bounding of the transfer payload Chrome hands over for a pick.
 *
 * Nothing here touches the app's state: the payload is refused or it becomes a
 * value the verifier can use, and every refusal is a string reason the caller
 * maps to a status. The bounds and the persistability gate are the same ones
 * the config sanitizer applies, so a parsed payload is already a candidate for
 * storage rather than a cast of wire data.
 */
import {
  isSelectorRequestId,
  isSelectorTransferField,
  SELECTOR_TRANSFER_VERSION,
  type SelectorDiscoveryMetadata,
  type SelectorField,
  type SelectorLocatorBundle,
  type SelectorTransferPayload
} from '../../../shared/constants/selectorTransfer.js'
import {
  DISCOVERY_BEHAVIOR_MIN_SIGNALS,
  DISCOVERY_PAIR_MIN_SCORE
} from '../../../shared/selectorDiscovery/policy.js'
import { isPersistableSelector } from '../../../shared/selectorRepair/selectorValidation.js'
import { sanitizeFingerprint } from './aiConfigFingerprint.js'
import { normalizeHostname } from './aiConfigSanitize.js'

/** The largest fingerprint the transfer accepts; the sanitizer bounds it again. */
const MAX_FINGERPRINT_TAG_LENGTH = 32
const MAX_CANDIDATES = 12
const MAX_URL_LENGTH = 2048
const MAX_SITE_ID_LENGTH = 120

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeUrlHost(value: string): string | null {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:') return null
    return parsed.hostname.toLowerCase() || null
  } catch {
    return null
  }
}

function parseLocatorBundle(
  raw: unknown,
  field: SelectorField,
  prefix = ''
): { bundle: SelectorLocatorBundle } | { reason: string } {
  if (!isRecord(raw)) return { reason: `${prefix}not_an_object` }

  const rawSelector = raw.selector
  if (typeof rawSelector !== 'string' || !isPersistableSelector(rawSelector)) {
    return { reason: `${prefix}invalid_selector` }
  }
  const selector = rawSelector.trim()

  if (!Array.isArray(raw.candidates) || raw.candidates.length === 0) {
    return { reason: `${prefix}missing_candidates` }
  }
  if (raw.candidates.length > MAX_CANDIDATES) return { reason: `${prefix}too_many_candidates` }
  const candidates: string[] = []
  for (const candidate of raw.candidates) {
    if (!isPersistableSelector(candidate)) return { reason: `${prefix}invalid_candidate` }
    const normalized = candidate.trim()
    if (!candidates.includes(normalized)) candidates.push(normalized)
  }
  if (!candidates.includes(selector)) return { reason: `${prefix}primary_not_in_candidates` }

  const fingerprint = raw.fingerprint
  if (!isRecord(fingerprint)) return { reason: `${prefix}missing_fingerprint` }
  if (typeof fingerprint.tag !== 'string' || !fingerprint.tag.trim()) {
    return { reason: `${prefix}missing_fingerprint_tag` }
  }
  if (fingerprint.tag.length > MAX_FINGERPRINT_TAG_LENGTH) {
    return { reason: `${prefix}fingerprint_tag_too_long` }
  }
  // The same field-by-field sanitizer the config store applies: unknown keys are
  // dropped, values are length-bounded and a fingerprint that does not describe
  // an element at all is refused. Validating here means the verifier and the
  // stored fingerprint are the same object, not a cast of the wire value.
  const sanitizedFingerprint = sanitizeFingerprint(fingerprint)
  if (!sanitizedFingerprint) return { reason: `${prefix}invalid_fingerprint` }
  if (field === 'input' && sanitizedFingerprint.text !== undefined) {
    delete sanitizedFingerprint.text
  }

  return {
    bundle: {
      selector,
      candidates,
      fingerprint: sanitizedFingerprint
    }
  }
}

const DISCOVERY_STAGES = new Set(['semantic', 'pair', 'differential', 'behavioral'])

/** A numeric evidence field must be finite and inside the score range. */
function isDiscoveryScore(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function parseBehavioralMetadata(
  raw: unknown
): SelectorDiscoveryMetadata['behavioral'] | undefined | null {
  if (!isRecord(raw)) return null
  const booleanField = (key: string): boolean | null => {
    const value = raw[key]
    return typeof value === 'boolean' ? value : null
  }
  const fields = [
    'composerFocused',
    'composerEdited',
    'sendControlClicked',
    'enterPressed',
    'composerCleared',
    'conversationChanged',
    'sendControlConfirmed'
  ] as const
  const parsed: Record<string, boolean> = {}
  for (const field of fields) {
    const parsedValue = booleanField(field)
    if (parsedValue === null) return null
    parsed[field] = parsedValue
  }
  const independentSignals = raw.independentSignals
  if (!isDiscoveryScore(independentSignals, 0, 100)) return null
  const expectedSignals =
    (parsed.composerFocused ? 1 : 0) +
    (parsed.composerEdited ? 1 : 0) +
    (parsed.sendControlClicked || parsed.enterPressed ? 1 : 0) +
    (parsed.composerCleared ? 1 : 0) +
    (parsed.conversationChanged ? 1 : 0) +
    (parsed.sendControlConfirmed ? 1 : 0)
  // The metadata must not inflate its own confidence: the reported count has to
  // match the boolean evidence exactly.
  if (Math.floor(independentSignals) !== expectedSignals) return null
  return {
    composerFocused: parsed.composerFocused,
    composerEdited: parsed.composerEdited,
    sendControlClicked: parsed.sendControlClicked,
    enterPressed: parsed.enterPressed,
    composerCleared: parsed.composerCleared,
    conversationChanged: parsed.conversationChanged,
    sendControlConfirmed: parsed.sendControlConfirmed,
    independentSignals: Math.floor(independentSignals)
  }
}

/**
 * Bounds the automatic-discovery evidence a pair may carry.
 *
 * A *present but malformed* block is refused, never dropped: dropping it would
 * make an automatic transfer look like a manual pick and bypass the stricter
 * automatic gates. The absence of the block keeps the historical manual payload
 * compatible.
 */
function parseDiscoveryMetadata(
  raw: unknown
): { metadata: SelectorDiscoveryMetadata } | { reason: string } {
  if (!isRecord(raw)) return { reason: 'invalid_discovery_metadata' }
  const stage = typeof raw.stage === 'string' && DISCOVERY_STAGES.has(raw.stage) ? raw.stage : null
  if (stage === null) return { reason: 'invalid_discovery_stage' }
  const origins = new Set(['auto_pair', 'auto_input', 'auto_button'])
  const origin =
    raw.origin === undefined
      ? 'auto_pair'
      : typeof raw.origin === 'string' && origins.has(raw.origin)
        ? (raw.origin as SelectorDiscoveryMetadata['origin'])
        : null
  if (origin === null) return { reason: 'invalid_discovery_origin' }
  if (!isDiscoveryScore(raw.confidence, 0, 100)) return { reason: 'invalid_discovery_confidence' }
  if (raw.buttonConfidence !== undefined && !isDiscoveryScore(raw.buttonConfidence, 0, 100)) {
    return { reason: 'invalid_discovery_button_confidence' }
  }
  if (!isDiscoveryScore(raw.pairScore, 0, 100)) return { reason: 'invalid_discovery_pair_score' }
  if (!isDiscoveryScore(raw.inputGap, 0, 100)) return { reason: 'invalid_discovery_input_gap' }
  if (!isDiscoveryScore(raw.buttonGap, 0, 100)) return { reason: 'invalid_discovery_button_gap' }
  if (raw.probeCleanedUp !== undefined && typeof raw.probeCleanedUp !== 'boolean') {
    return { reason: 'invalid_discovery_cleanup' }
  }
  // A differential claim is only trustworthy when the probe proved it restored
  // the composer. Semantic/pair claims predate the probe and need no flag.
  if (stage === 'differential' && raw.probeCleanedUp !== true) {
    return { reason: 'discovery_cleanup_missing' }
  }

  let behavioral: SelectorDiscoveryMetadata['behavioral']
  if (stage === 'behavioral') {
    const parsed = parseBehavioralMetadata(raw.behavioral)
    if (parsed === null || parsed === undefined) return { reason: 'invalid_discovery_behavioral' }
    if (!parsed.sendControlClicked && !parsed.enterPressed) {
      return { reason: 'discovery_behavioral_no_send' }
    }
    // A real send empties the composer *and* adds the user's message. One of the
    // two is not enough: a multiline editor can clear on Enter, and unrelated
    // conversation UI can change on its own.
    if (!parsed.composerCleared || !parsed.conversationChanged) {
      return { reason: 'discovery_behavioral_no_outcome' }
    }
    if (!parsed.sendControlConfirmed) {
      return { reason: 'discovery_behavioral_unconfirmed' }
    }
    if (parsed.independentSignals < DISCOVERY_BEHAVIOR_MIN_SIGNALS) {
      return { reason: 'discovery_behavioral_weak' }
    }
    // Enter-only evidence may not invent an unmeasured button identity. A static
    // discovery score must exist; a real click may instead carry the fallback.
    if (
      parsed.enterPressed &&
      !parsed.sendControlClicked &&
      (typeof raw.buttonConfidence !== 'number' || raw.buttonConfidence <= 0)
    ) {
      return { reason: 'discovery_behavioral_weak_button' }
    }
    if (Math.round(raw.pairScore) < DISCOVERY_PAIR_MIN_SCORE) {
      return { reason: 'discovery_behavioral_weak_pair' }
    }
    behavioral = parsed
  } else if (raw.behavioral !== undefined) {
    // Behavioral evidence on a non-behavioral stage is not a shape this protocol
    // produces; refusing it keeps the stage label meaningful.
    return { reason: 'invalid_discovery_behavioral_stage' }
  }

  return {
    metadata: {
      stage: stage as SelectorDiscoveryMetadata['stage'],
      confidence: Math.round(raw.confidence),
      ...(typeof raw.buttonConfidence === 'number'
        ? { buttonConfidence: Math.round(raw.buttonConfidence) }
        : {}),
      pairScore: Math.round(raw.pairScore),
      inputGap: Math.round(raw.inputGap),
      buttonGap: Math.round(raw.buttonGap),
      origin,
      ...(typeof raw.probeCleanedUp === 'boolean' ? { probeCleanedUp: raw.probeCleanedUp } : {}),
      ...(behavioral ? { behavioral } : {})
    }
  }
}

/** The path of an https URL, or undefined when it has none. */
export function urlPathOf(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  try {
    const parsed = new URL(value)
    return parsed.pathname || '/'
  } catch {
    return undefined
  }
}

/**
 * The address stored with a pick, without query string or fragment.
 *
 * A pick only needs to record where it came from; a chat URL's query or hash
 * can carry conversation identifiers that have no place in a selector record.
 */
export function storedSourceUrl(value: string): string | null {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:') return null
    return `${parsed.origin}${parsed.pathname || '/'}`
  } catch {
    return null
  }
}

/**
 * Parses and bounds one transfer payload (single field or guided pair).
 *
 * Every string is length-bounded and every selector passes the same
 * persistability gate the sanitizer applies, so a payload that reaches the
 * verifier is already a candidate for storage.
 */
export function parseSelectorTransferPayload(
  raw: unknown
): { payload: SelectorTransferPayload } | { reason: string } {
  if (!isRecord(raw)) return { reason: 'not_an_object' }
  if (raw.version !== SELECTOR_TRANSFER_VERSION) return { reason: 'unsupported_version' }
  if (!isSelectorRequestId(raw.requestId)) return { reason: 'invalid_request_id' }
  if (!isSelectorTransferField(raw.field)) return { reason: 'invalid_field' }

  const hostname = normalizeHostname(raw.hostname)
  if (!hostname) return { reason: 'invalid_hostname' }

  let siteId: string | undefined
  if (raw.siteId !== undefined) {
    if (
      typeof raw.siteId !== 'string' ||
      !raw.siteId.trim() ||
      raw.siteId.trim().length > MAX_SITE_ID_LENGTH
    ) {
      return { reason: 'invalid_site_id' }
    }
    siteId = raw.siteId.trim()
  }

  if (typeof raw.sourceUrl !== 'string' || raw.sourceUrl.length > MAX_URL_LENGTH) {
    return { reason: 'invalid_url' }
  }
  const sourceHost = normalizeUrlHost(raw.sourceUrl)
  if (!sourceHost) return { reason: 'invalid_url' }
  if (sourceHost !== hostname) return { reason: 'hostname_url_mismatch' }

  if (raw.field === 'pair') {
    const inputParsed = parseLocatorBundle(raw.input, 'input', 'input_')
    if ('reason' in inputParsed) return inputParsed
    const buttonParsed = parseLocatorBundle(raw.button, 'button', 'button_')
    if ('reason' in buttonParsed) return buttonParsed
    let discovery: SelectorDiscoveryMetadata | undefined
    if (raw.discovery !== undefined) {
      const parsedDiscovery = parseDiscoveryMetadata(raw.discovery)
      if ('reason' in parsedDiscovery) return { reason: parsedDiscovery.reason }
      discovery = parsedDiscovery.metadata
    }
    return {
      payload: {
        version: SELECTOR_TRANSFER_VERSION,
        requestId: raw.requestId,
        hostname,
        ...(siteId ? { siteId } : {}),
        field: 'pair',
        input: inputParsed.bundle,
        button: buttonParsed.bundle,
        sourceUrl: raw.sourceUrl.trim(),
        ...(discovery ? { discovery } : {})
      }
    }
  }

  // Discovery metadata describes a joint pair only. A single-field payload that
  // carries it is not a shape the protocol produces; accepting it would let an
  // automatic transfer be treated as a manual pick.
  if (raw.discovery !== undefined) return { reason: 'discovery_requires_pair' }

  const parsedBundle = parseLocatorBundle(raw, raw.field)
  if ('reason' in parsedBundle) return parsedBundle

  return {
    payload: {
      version: SELECTOR_TRANSFER_VERSION,
      requestId: raw.requestId,
      hostname,
      ...(siteId ? { siteId } : {}),
      field: raw.field,
      ...parsedBundle.bundle,
      sourceUrl: raw.sourceUrl.trim()
    }
  }
}
