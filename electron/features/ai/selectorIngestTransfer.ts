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

export function normalizeUrlHost(value: string): string | null {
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

/**
 * Bounds the automatic-discovery evidence a pair may carry.
 *
 * A malformed block is dropped rather than refusing the whole payload: the
 * manual transfer shape is unchanged, and the app's acceptance rules only get
 * *stricter* when a valid block is present.
 */
function parseDiscoveryMetadata(raw: unknown): SelectorDiscoveryMetadata | null {
  if (!isRecord(raw)) return null
  const stage = typeof raw.stage === 'string' && DISCOVERY_STAGES.has(raw.stage) ? raw.stage : null
  const confidence =
    typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? raw.confidence : null
  const pairScore =
    typeof raw.pairScore === 'number' && Number.isFinite(raw.pairScore) ? raw.pairScore : null
  const inputGap =
    typeof raw.inputGap === 'number' && Number.isFinite(raw.inputGap) ? raw.inputGap : null
  const buttonGap =
    typeof raw.buttonGap === 'number' && Number.isFinite(raw.buttonGap) ? raw.buttonGap : null
  if (
    stage === null ||
    confidence === null ||
    pairScore === null ||
    inputGap === null ||
    buttonGap === null
  ) {
    return null
  }
  return {
    stage: stage as SelectorDiscoveryMetadata['stage'],
    confidence: Math.min(100, Math.max(0, confidence)),
    pairScore: Math.min(100, Math.max(0, pairScore)),
    inputGap: Math.max(0, inputGap),
    buttonGap: Math.max(0, buttonGap),
    ...(typeof raw.probeCleanedUp === 'boolean' ? { probeCleanedUp: raw.probeCleanedUp } : {})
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
    const discovery = parseDiscoveryMetadata(raw.discovery)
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
