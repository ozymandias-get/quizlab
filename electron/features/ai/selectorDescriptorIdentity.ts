/**
 * Descriptor identity rules for a pick: does the element the app resolved
 * agree with the element Chrome picked, and can a fingerprint be derived
 * from the resolved descriptor alone?
 *
 * This is the first of the two pick gates (see `selectorPickEvidence.ts` for
 * the second): pure functions of one element descriptor and one fingerprint.
 * No verifier answer shape is read here — that is the caller's module.
 */
import type { AutomationElementFingerprint } from '@shared-core/types'

import { type SelectorField } from '../../../shared/constants/selectorTransfer.js'
import {
  hasNonSendControlSignal,
  hasSendLikeSignal
} from '../../../shared/selectorRepair/identityPatterns.js'
import { buildFingerprintIdentityFields } from '../automation/lib/dom/pickerDomRuntime.js'
import { sanitizeFingerprint } from './aiConfigFingerprint.js'
import { isRecord } from './selectorIngestTransfer.js'

export interface VerificationDescriptor {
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

export function presentString(value: unknown): string | null {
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
export function compareDescriptorToFingerprint(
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
    const isDescriptorSend =
      descriptor.dataComposerSubmit === true ||
      hasSendLikeSignal([
        presentString(descriptor.ariaLabel),
        presentString(descriptor.title),
        presentString(descriptor.dataTestId),
        presentString(descriptor.name),
        ...stringListOf(descriptor.classTokens)
      ])
    const isDescriptorNonSend =
      descriptor.hasDictationAttr === true || hasNonSendControlSignal(descriptorSignals)
    if (isDescriptorNonSend && !isDescriptorSend) {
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
    const hasTextboxRoleOnBothSides =
      presentString(descriptor.role)?.toLowerCase() === 'textbox' &&
      presentString(fingerprint.role)?.toLowerCase() === 'textbox'
    const isEditableOnBothSides =
      fingerprint.contentEditable === true && descriptor.contentEditable === true
    const hasPromptLabelOnBothSides =
      (Boolean(presentString(descriptor.placeholder)) &&
        Boolean(presentString(fingerprint.placeholder))) ||
      (Boolean(presentString(descriptor.ariaLabel)) &&
        Boolean(presentString(fingerprint.ariaLabel)))
    if (
      (isEditableOnBothSides && (hasTextboxRoleOnBothSides || sharedClasses > 0)) ||
      (actualTag.toLowerCase() === 'textarea' &&
        (sharedClasses > 0 || hasTextboxRoleOnBothSides || hasPromptLabelOnBothSides))
    ) {
      distinctiveSemanticMatches += 1
    }
  }

  return strongMatches > 0 || distinctiveSemanticMatches > 0 ? 'match' : 'insufficient'
}

export function hasSameDescriptorIdentity(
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
export function buildFingerprintFromDescriptor(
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
  const isContentEditable = descriptor.contentEditable === true ? true : undefined

  if (field === 'button') {
    const isButtonLike =
      tag === 'button' ||
      role === 'button' ||
      (tag === 'input' && (type === 'submit' || type === 'button'))
    if (!isButtonLike) return null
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
    !isContentEditable &&
    !role &&
    !type &&
    classTokens.length === 0
  ) {
    return null
  }

  const text = presentString(descriptor.text)
  const sanitized = sanitizeFingerprint(
    buildFingerprintIdentityFields({
      tag,
      role,
      type,
      contentEditable: isContentEditable,
      includeText: field === 'button' && text !== null,
      text,
      name,
      placeholder,
      ariaLabel,
      dataTestId,
      safeId,
      classTokens
    })
  )
  return sanitized ?? null
}
