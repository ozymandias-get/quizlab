/**
 * Evidence rules for a pick: is the element the app resolved the element Chrome
 * picked, and is the pick safe to store?
 *
 * Two gates live here, and both are pure functions of the verifier's answer:
 * the descriptor comparison decides whether an attempt agrees with the stored
 * fingerprint, and `verifyPick` applies that comparison across every attempt
 * the runtime resolved. No state is read or written; the ingestion pipeline
 * owns the views, the writes and the logging.
 */
import type { AutomationElementFingerprint } from '@shared-core/types'

import { type SelectorField } from '../../../shared/constants/selectorTransfer.js'
import { sanitizeFingerprint } from './aiConfigFingerprint.js'
import { isRecord } from './selectorIngestTransfer.js'

const SEND_LIKE_PATTERN =
  /\b(send|gönder|gonder|submit|reply|yanıtla|yanitla)\b|send-?message|sendmessage|send_message|composer-?send|send-button|sendbutton|submit_message|message_send|send_/i
const NON_SEND_CONTROL_PATTERN =
  /(^|\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio|attach|attachment|upload|file|dosya|ekle|camera|kamera|image|photo|görsel|gorsel|add-file)(\s|-|_|$)/i

interface VerificationDescriptor {
  tag?: unknown
  role?: unknown
  type?: unknown
  id?: unknown
  dataTestId?: unknown
  ariaLabel?: unknown
  placeholder?: unknown
  title?: unknown
  name?: unknown
  dataComposerSubmit?: unknown
  hasDictationAttr?: unknown
  contentEditable?: unknown
  visible?: unknown
  disabled?: unknown
  readOnly?: unknown
  classTokens?: unknown
  text?: unknown
}

export interface VerificationResult {
  success?: unknown
  field?: unknown
  href?: unknown
  matchedSelector?: unknown
  strategy?: unknown
  descriptor?: VerificationDescriptor | null
  attempts?: unknown
  composerState?: unknown
  probe?: unknown
  cleanup?: unknown
  error?: unknown
  diagnostics?: Record<string, { ambiguous?: unknown } | undefined>
}

export interface VerificationAttempt {
  selector?: unknown
  matchedSelector?: unknown
  strategy?: unknown
  elementKey?: unknown
  descriptor?: VerificationDescriptor | null
  /** Composer-pair evidence reported by the verifier, when one was supplied. */
  pairWithComposer?: unknown
}

function normalizeComparisonText(value: unknown): string {
  return typeof value === 'string' ? value.replaceAll(/\s+/g, ' ').trim().toLowerCase() : ''
}

function presentString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

type IdentityVerdict = 'match' | 'mismatch' | 'insufficient'

function isDistinctiveSemanticValue(value: string, expectedTag: string): boolean {
  if (value.length < 2) return false
  if (value === expectedTag.toLowerCase()) return false
  return /[\p{L}\p{N}]/u.test(value)
}

function stringListOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function hasSendLikeSignal(values: Array<string | null | undefined>): boolean {
  return values.some((value) => typeof value === 'string' && SEND_LIKE_PATTERN.test(value))
}

function hasNonSendControlSignal(values: Array<string | null | undefined>): boolean {
  return values.some((value) => typeof value === 'string' && NON_SEND_CONTROL_PATTERN.test(value))
}

function isRealTextEntryDescriptor(descriptor: VerificationDescriptor, tag: string): boolean {
  const lowerTag = tag.toLowerCase()
  if (lowerTag === 'textarea') return true
  if (lowerTag === 'input') {
    const type = (presentString(descriptor.type) || 'text').toLowerCase()
    return ['text', 'search', 'email', 'url', 'tel', 'password', 'number', ''].includes(type)
  }
  return descriptor.contentEditable === true
}

function countSharedClassTokens(actual: unknown, expected: string[] | null | undefined): number {
  if (!Array.isArray(expected) || expected.length === 0) return 0
  const actualTokens = new Set(stringListOf(actual))
  let shared = 0
  for (const token of expected) {
    if (actualTokens.has(token)) shared += 1
  }
  return shared
}

/**
 * Compares the element the Electron view resolved with the element Chrome
 * picked.
 *
 * Three outcomes, because "the attribute is missing" is not the same answer as
 * "the attribute says this is another element":
 *
 *   - `mismatch`: a stable or structural attribute (`tag`, `role`, `type`,
 *     `dataTestId`, `id`, `name`, `contentEditable`) is present on both sides
 *     and differs. The element is definitely not the pick.
 *   - `insufficient`: nothing contradicts the pick, but only generic traits
 *     (`tag`, `role`, `type`, `contentEditable`, `classTokens`) agreed without
 *     any strong identity (`dataTestId`, `id`, `name`) or field-distinctive
 *     semantic match (`ariaLabel`, `placeholder` for input; `ariaLabel`, `text`,
 *     `title`, `dataComposerSubmit` or cross-locale send signal for button).
 *   - `match`: at least one strong identity or field-distinctive semantic field
 *     agrees and nothing stable/structural contradicts it.
 *
 * Localisable text (`text`, `aria-label`, `placeholder`) only ever *adds*
 * evidence. A site rendered in another language does not reject a pick whose
 * stable identity or structural/semantic role agrees, while voice, mic and
 * attachment controls are strictly prevented from masquerading as send buttons.
 */
function compareDescriptorToFingerprint(
  descriptor: VerificationDescriptor | null | undefined,
  fingerprint: AutomationElementFingerprint | null | undefined,
  field: SelectorField,
  matchedSelector?: string
): IdentityVerdict {
  if (!isRecord(descriptor) || !isRecord(fingerprint)) return 'insufficient'
  const actualTag = presentString(descriptor.tag)
  const expectedTag = presentString(fingerprint.tag)
  if (!actualTag || !expectedTag) return 'insufficient'
  if (actualTag.toLowerCase() !== expectedTag.toLowerCase()) return 'mismatch'

  let strongMatches = 0

  const strongFields: Array<{
    actual: unknown
    expected: string | null | undefined
  }> = [
    { actual: descriptor.dataTestId, expected: fingerprint.dataTestId },
    { actual: descriptor.id, expected: fingerprint.safeId },
    { actual: descriptor.name, expected: fingerprint.name }
  ]
  for (const entry of strongFields) {
    const expected = presentString(entry.expected)
    if (!expected) continue
    const actual = presentString(entry.actual)
    // Missing on the app's side is missing evidence, not a contradiction.
    if (!actual) continue
    if (actual !== expected) return 'mismatch'
    strongMatches += 1
  }

  const structuralFields: Array<{
    actual: unknown
    expected: string | null | undefined
  }> = [
    { actual: descriptor.role, expected: fingerprint.role },
    { actual: descriptor.type, expected: fingerprint.type }
  ]
  for (const entry of structuralFields) {
    const expected = presentString(entry.expected)
    if (!expected) continue
    const actual = presentString(entry.actual)
    if (!actual) continue
    if (actual.toLowerCase() !== expected.toLowerCase()) return 'mismatch'
  }

  if (fingerprint.contentEditable === true && descriptor.contentEditable !== true) {
    return 'mismatch'
  }

  const descriptorSignals = [
    presentString(descriptor.ariaLabel),
    presentString(descriptor.title),
    presentString(descriptor.dataTestId),
    presentString(descriptor.name),
    presentString(descriptor.text)
  ]
  const fingerprintSignals = [
    presentString(fingerprint.ariaLabel),
    presentString(fingerprint.dataTestId),
    presentString(fingerprint.name),
    presentString(fingerprint.text),
    ...stringListOf(fingerprint.classTokens)
  ]

  // Strict anti-confusion guard for send buttons: dictation, voice mode,
  // microphone, and attachment controls must never pass as a send button.
  if (field === 'button') {
    const descriptorIsSend =
      descriptor.dataComposerSubmit === true ||
      hasSendLikeSignal([
        presentString(descriptor.ariaLabel),
        presentString(descriptor.title),
        presentString(descriptor.dataTestId),
        presentString(descriptor.name),
        ...stringListOf(descriptor.classTokens)
      ])
    const descriptorIsNonSend =
      descriptor.hasDictationAttr === true || hasNonSendControlSignal(descriptorSignals)
    if (descriptorIsNonSend && !descriptorIsSend) {
      return 'insufficient'
    }
    if (
      descriptor.dataComposerSubmit === true &&
      (matchedSelector === '[data-composer-submit]' || hasSendLikeSignal(fingerprintSignals))
    ) {
      strongMatches += 1
    }
  }

  let distinctiveSemanticMatches = 0
  const semanticFields: Array<{ actual: unknown; expected: string | null | undefined }> =
    field === 'input'
      ? [
          { actual: descriptor.ariaLabel, expected: fingerprint.ariaLabel },
          { actual: descriptor.placeholder, expected: fingerprint.placeholder }
        ]
      : [
          { actual: descriptor.ariaLabel, expected: fingerprint.ariaLabel },
          { actual: descriptor.text, expected: fingerprint.text },
          { actual: descriptor.title, expected: fingerprint.ariaLabel }
        ]
  for (const entry of semanticFields) {
    const expected = normalizeComparisonText(entry.expected)
    if (!expected) continue
    const actual = normalizeComparisonText(entry.actual)
    if (!actual) continue
    if (actual === expected && isDistinctiveSemanticValue(actual, expectedTag)) {
      distinctiveSemanticMatches += 1
    }
  }

  // Cross-language send-button semantic agreement (e.g. Chrome TR "Mesaj gönder"
  // vs Electron EN "Send message").
  if (
    field === 'button' &&
    distinctiveSemanticMatches === 0 &&
    (descriptor.dataComposerSubmit === true || hasSendLikeSignal(descriptorSignals)) &&
    hasSendLikeSignal(fingerprintSignals)
  ) {
    distinctiveSemanticMatches += 1
  }

  // Cross-language editor agreement for localized composers without id/data-testid
  // (e.g. Gemini `div.ql-editor[contenteditable="true"][role="textbox"]` or ProseMirror).
  if (
    field === 'input' &&
    strongMatches === 0 &&
    distinctiveSemanticMatches === 0 &&
    isRealTextEntryDescriptor(descriptor, actualTag)
  ) {
    const sharedClasses = countSharedClassTokens(descriptor.classTokens, fingerprint.classTokens)
    const bothTextbox =
      presentString(descriptor.role)?.toLowerCase() === 'textbox' &&
      presentString(fingerprint.role)?.toLowerCase() === 'textbox'
    const bothEditable = fingerprint.contentEditable === true && descriptor.contentEditable === true
    const bothHavePromptLabel =
      (Boolean(presentString(descriptor.placeholder)) &&
        Boolean(presentString(fingerprint.placeholder))) ||
      (Boolean(presentString(descriptor.ariaLabel)) &&
        Boolean(presentString(fingerprint.ariaLabel)))
    if (
      (bothEditable && (bothTextbox || sharedClasses > 0)) ||
      (actualTag.toLowerCase() === 'textarea' &&
        (sharedClasses > 0 || bothTextbox || bothHavePromptLabel))
    ) {
      distinctiveSemanticMatches += 1
    }
  }

  return strongMatches > 0 || distinctiveSemanticMatches > 0 ? 'match' : 'insufficient'
}

function sameDescriptorIdentity(
  left: VerificationDescriptor,
  right: VerificationDescriptor
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * Builds a fingerprint from the descriptor the verifier actually resolved.
 *
 * This is only used for a preserved locator that arrived without one. The
 * element must still be a real text entry (input) or an explicit send-like
 * button, and the caller only derives after proving the selector resolved one
 * element. A bare tag is never enough: at least one identity or structural
 * trait has to be present, so an invented/blank fingerprint cannot pass the
 * normal comparison later.
 */
function buildFingerprintFromDescriptor(
  descriptor: VerificationDescriptor,
  field: SelectorField
): AutomationElementFingerprint | null {
  const tag = presentString(descriptor.tag)?.toLowerCase()
  if (!tag) return null
  if (
    descriptor.visible === false ||
    descriptor.disabled === true ||
    descriptor.readOnly === true
  ) {
    return null
  }
  if (field === 'input' && !isRealTextEntryDescriptor(descriptor, tag)) return null
  if (field === 'input' && tag === 'input') {
    const inputType = (presentString(descriptor.type) || 'text').toLowerCase()
    // A password field is editable but never an AI composer.
    if (inputType === 'password') return null
  }

  const role = presentString(descriptor.role)?.toLowerCase() || undefined
  const type = presentString(descriptor.type)?.toLowerCase() || undefined
  const dataTestId = presentString(descriptor.dataTestId) || undefined
  const safeId = presentString(descriptor.id) || undefined
  const name = presentString(descriptor.name) || undefined
  const placeholder = presentString(descriptor.placeholder) || undefined
  const ariaLabel = presentString(descriptor.ariaLabel) || undefined
  const title = presentString(descriptor.title) || undefined
  const classTokens = stringListOf(descriptor.classTokens).slice(0, 12)
  const contentEditable = descriptor.contentEditable === true ? true : undefined

  if (field === 'button') {
    const buttonLike =
      tag === 'button' ||
      role === 'button' ||
      (tag === 'input' && (type === 'submit' || type === 'button'))
    if (!buttonLike) return null
    const signals = [ariaLabel, title, dataTestId, name, ...classTokens]
    const isNonSend = descriptor.hasDictationAttr === true || hasNonSendControlSignal(signals)
    const isSend =
      descriptor.dataComposerSubmit === true || hasSendLikeSignal(signals) || type === 'submit'
    if (isNonSend && !isSend) return null
  }

  if (
    !dataTestId &&
    !safeId &&
    !name &&
    !placeholder &&
    !ariaLabel &&
    !title &&
    !contentEditable &&
    !role &&
    !type &&
    classTokens.length === 0
  ) {
    return null
  }

  const sanitized = sanitizeFingerprint({
    tag,
    ...(role ? { role } : {}),
    ...(type ? { type } : {}),
    ...(contentEditable ? { contentEditable } : {}),
    ...(field === 'button' && presentString(descriptor.text)
      ? { text: presentString(descriptor.text) }
      : {}),
    ...(name ? { name } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(ariaLabel ? { ariaLabel } : {}),
    ...(dataTestId ? { dataTestId } : {}),
    ...(safeId ? { safeId } : {}),
    ...(classTokens.length > 0 ? { classTokens } : {})
  })
  return sanitized ?? null
}

/**
 * Derives a verifiable identity for a locator that carried no fingerprint.
 *
 * The verifier answer is accepted only when every attempt resolved to the same
 * single live element through one of the submitted candidates and a trusted
 * strategy. Two distinct elements, an unknown fallback match, a missing
 * descriptor or an invalid field all yield null so the caller fails closed
 * instead of inventing an identity.
 */
export function fingerprintFromVerification(
  raw: unknown,
  field: SelectorField,
  candidates: string[]
): AutomationElementFingerprint | null {
  if (!isRecord(raw)) return null
  const result = raw as VerificationResult
  if (result.field !== field) return null
  if (typeof result.error === 'string' && result.error) return null
  if (result.diagnostics?.[field]?.ambiguous === true) return null
  const attempts = verificationAttempts(result)
  if (attempts.length === 0) return null

  const submitted = new Set(
    candidates
      .filter((candidate) => typeof candidate === 'string')
      .map((candidate) => candidate.trim())
  )
  const descriptors = new Map<string, VerificationDescriptor>()
  for (const attempt of attempts) {
    if (typeof attempt.matchedSelector !== 'string') return null
    const matched = attempt.matchedSelector.trim()
    if (!submitted.has(matched)) return null
    if (
      attempt.strategy !== 'direct' &&
      attempt.strategy !== 'candidate' &&
      attempt.strategy !== 'recursive'
    ) {
      return null
    }
    if (!isRecord(attempt.descriptor)) return null
    const key =
      typeof attempt.elementKey === 'number'
        ? `element:${attempt.elementKey}`
        : `selector:${matched}`
    const previous = descriptors.get(key)
    if (previous && !sameDescriptorIdentity(previous, attempt.descriptor)) return null
    if (!previous) descriptors.set(key, attempt.descriptor)
  }
  if (descriptors.size !== 1) return null
  const descriptor = descriptors.values().next().value
  if (!descriptor) return null
  return buildFingerprintFromDescriptor(descriptor, field)
}

/** True when the verifier reported the matched attempt as a composer pair. */
export function matchedPairWithComposer(raw: unknown, matchedSelector: string): boolean {
  if (!isRecord(raw)) return false
  return verificationAttempts(raw as VerificationResult).some(
    (attempt) => attempt.matchedSelector === matchedSelector && attempt.pairWithComposer === true
  )
}

/**
 * The address a verifier reports it ran on.
 *
 * The verifier is generated source, so the field is read defensively; an older
 * verifier simply has no `href` and the live view check above remains.
 */
export function readResultHref(raw: unknown): string | null {
  if (!isRecord(raw)) return null
  const href = raw.href
  return typeof href === 'string' && href ? href : null
}

/** Mirrors `__SELECTOR_PRIORITY` in `selectorEngine.ts` so stored order matches runtime lookup. */
export function selectorPriority(selector: string): number {
  const s = selector.trim()
  if (!s) return 0
  if (/^#[a-zA-Z][\w-]*$/.test(s)) return 100
  if (/\[(?:data-testid|data-test-id)\s*=/.test(s)) return 90
  if (/\[aria-label\s*=/.test(s)) return 75
  if (/\[role\s*=/.test(s)) return 65
  if (/\[name\s*=/.test(s)) return 60
  if (/\[placeholder\s*=/.test(s)) return 50
  if (/\[type\s*=/.test(s)) return 45
  if (/\[contenteditable/.test(s)) return 40
  if (/^\w+\.[\w.-]+/.test(s) || /^\w+\[class\*=/.test(s)) return 25
  if (/:nth-child\(/.test(s)) return 10
  return 0
}

/**
 * The candidates the verifier resolved, newest shape first.
 *
 * A verifier that ran before `attempts` existed reported one resolved element.
 * Both shapes carry the same three fields per candidate, so the decision below
 * does not need two code paths.
 */
export function verificationAttempts(result: VerificationResult): VerificationAttempt[] {
  if (Array.isArray(result.attempts)) {
    return result.attempts.filter((attempt): attempt is VerificationAttempt => isRecord(attempt))
  }
  if (result.success === true && typeof result.matchedSelector === 'string') {
    return [
      {
        matchedSelector: result.matchedSelector,
        strategy: result.strategy,
        descriptor: result.descriptor
      }
    ]
  }
  return []
}

function isEmptyComposerButtonFailure(raw: unknown, field: SelectorField): boolean {
  if (field !== 'button' || !isRecord(raw)) return false
  const state = raw.composerState
  return state === 'empty_probe_no_button' || state === 'empty_unknown_input'
}

/**
 * Verdicts worth a composer probe.
 *
 * `ambiguous` is deliberately excluded: the app already found two elements that
 * could be the pick, and typing into the composer could produce the same
 * ambiguity after mutating the user's composer — a worse trade than refusing.
 * `view_navigated`, `verification_threw` and `field_mismatch` are terminal.
 */
export const PROBE_ELIGIBLE = new Set([
  'not_found',
  'button_not_rendered_empty_composer',
  'identity_mismatch',
  'identity_insufficient'
])

/** Whether the probe script ran, and why it may not have. */
export function readProbeState(
  raw: unknown
): 'ran' | 'non_empty' | 'no_input' | 'not_run' | 'unknown' {
  if (!isRecord(raw)) return 'unknown'
  if (raw.probe === 'ran') return 'ran'
  if (raw.composerState === 'non_empty') return 'non_empty'
  if (raw.composerState === 'no_input') return 'no_input'
  if (raw.probe === 'not_run') return 'not_run'
  return 'unknown'
}

/**
 * How the probe left the composer.
 *
 * `cleared` is the only outcome that proves the probe removed exactly what it
 * wrote. `element_replaced`, `left_external_edit`, `content_changed` and
 * `failed` all mean the app cannot prove the state it left behind.
 */
export function readProbeCleanup(raw: unknown): string | null {
  if (!isRecord(raw)) return null
  return typeof raw.cleanup === 'string' && raw.cleanup ? raw.cleanup : null
}

/**
 * Runs the generated verifier and decides whether the pick is trustworthy.
 *
 * Every candidate the verifier resolved is considered, in the order the pick
 * submitted them. The runtime orders candidates by its own priority, so the
 * first resolved candidate can be a twin of the intended element (ChatGPT's
 * send and voice buttons share the composer classes). The pick is accepted only
 * when some attempt agrees with the fingerprint; that attempt's selector is
 * stored as the primary, because it is the one the app can actually resolve.
 * A selector outside the submitted candidates means the runtime fell back to
 * fingerprint/semantic recovery, which is not evidence for a stored primary.
 */
export function verifyPick(
  raw: unknown,
  field: SelectorField,
  bundle: {
    selector?: string
    candidates: string[]
    fingerprint?: AutomationElementFingerprint | null
  }
): { ok: true; selector: string; candidates: string[] } | { ok: false; reason: string } {
  if (!isRecord(raw)) return { ok: false, reason: 'no_result' }
  const result = raw as VerificationResult
  // The field has to be right before any verdict is trusted: a stale or failed
  // script answer must not be read as an eligible "nothing found" result.
  if (result.field !== field) return { ok: false, reason: 'field_mismatch' }
  // A script that reported an error did not evaluate the DOM; probing from that
  // answer would guess at the page state.
  if (typeof result.error === 'string' && result.error) {
    return { ok: false, reason: 'verification_error' }
  }
  // Ambiguity is terminal even when the attempt list came back empty: the
  // runtime already saw more than one possible target.
  if (result.diagnostics?.[field]?.ambiguous === true) {
    return { ok: false, reason: 'ambiguous' }
  }
  const attempts = verificationAttempts(result)
  if (attempts.length === 0) {
    return {
      ok: false,
      reason: isEmptyComposerButtonFailure(raw, field)
        ? 'button_not_rendered_empty_composer'
        : 'not_found'
    }
  }
  // A resolved element without a fingerprint carries no identity evidence. It
  // is a controlled refusal, not a property access on null; the discovery
  // caller may try to derive a real identity from this same answer first.
  if (!isRecord(bundle.fingerprint) || !presentString(bundle.fingerprint.tag)) {
    return { ok: false, reason: 'identity_insufficient' }
  }

  const candidates = bundle.candidates.map((candidate) => candidate.trim())
  /** Candidates that resolved to a *different* element in the app's DOM. */
  const conflicting = new Set<string>()
  const verifiedSelectors: string[] = []
  /** Distinct elements the matching attempts resolved to. */
  const verifiedElements = new Set<string>()
  let sawMismatch = false
  let sawUnknownMatch = false
  let sawUnstable = false
  let sawInsufficient = false

  for (const attempt of attempts) {
    if (typeof attempt.matchedSelector !== 'string') continue
    const matched = attempt.matchedSelector.trim()
    if (!candidates.includes(matched)) {
      sawUnknownMatch = true
      continue
    }
    if (
      attempt.strategy !== 'direct' &&
      attempt.strategy !== 'candidate' &&
      attempt.strategy !== 'recursive'
    ) {
      sawUnstable = true
      continue
    }
    // The verifier names the candidate it actually resolved; `matchedSelector`
    // can differ when the runtime fell back to another candidate.
    const sourceSelector =
      typeof attempt.selector === 'string' && candidates.includes(attempt.selector.trim())
        ? attempt.selector.trim()
        : matched
    const verdict = compareDescriptorToFingerprint(
      attempt.descriptor,
      bundle.fingerprint,
      field,
      matched
    )
    if (verdict === 'mismatch') {
      sawMismatch = true
      conflicting.add(sourceSelector)
      conflicting.add(matched)
      continue
    }
    if (verdict === 'insufficient') {
      sawInsufficient = true
      continue
    }
    if (!verifiedSelectors.includes(matched)) {
      verifiedSelectors.push(matched)
    }
    if (typeof attempt.elementKey === 'number') {
      verifiedElements.add(String(attempt.elementKey))
    } else {
      verifiedElements.add(matched)
    }
  }

  if (verifiedElements.size > 1) {
    return { ok: false, reason: 'ambiguous' }
  }

  const safeCandidates = verifiedSelectors
    .filter((candidate) => !conflicting.has(candidate))
    .sort((left, right) => {
      const diff = selectorPriority(right) - selectorPriority(left)
      if (diff !== 0) return diff
      return left < right ? -1 : left > right ? 1 : 0
    })

  if (safeCandidates.length === 0) {
    if (sawMismatch) return { ok: false, reason: 'identity_mismatch' }
    if (sawInsufficient) return { ok: false, reason: 'identity_insufficient' }
    if (sawUnknownMatch) return { ok: false, reason: 'unknown_match' }
    if (sawUnstable) return { ok: false, reason: 'unstable_strategy' }
    return { ok: false, reason: 'no_match' }
  }

  return { ok: true, selector: safeCandidates[0], candidates: safeCandidates }
}
