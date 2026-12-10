import type { AiSelectorConfig, AutomationElementFingerprint } from '@shared-core/types'

import { isPersistableSelector } from '../../../shared/selectorRepair/selectorValidation.js'
import { executeAiViewScript } from '../ai-view/aiWebContentsViewManager.js'
import { generateVerifyLocatorScript } from '../automation/automationScripts/generators/verifyLocator.js'
import { sanitizeFingerprint } from './aiConfigFingerprint.js'
import {
  fingerprintFromVerification,
  hasMatchedPairWithComposer,
  verifyPick
} from './selectorPickEvidence.js'

export function locatorPrimary(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): string | null {
  const value = config?.[field]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function locatorSelectors(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): string[] {
  const list = field === 'input' ? config?.inputCandidates : config?.buttonCandidates
  return Array.isArray(list)
    ? list.filter((value): value is string => typeof value === 'string')
    : []
}

/** A field is covered by a primary selector or by a staged candidate. */
export function isLocatorCovered(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): boolean {
  if (locatorPrimary(config, field)) return true
  const staged = config?.repair?.[field]
  return Boolean(staged && typeof staged.selector === 'string' && staged.selector)
}

/** The selector the runtime would actually use: primary, then staged candidate. */
export function locatorKnownSelector(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): string | null {
  const primary = locatorPrimary(config, field)
  if (primary) return primary
  const staged = config?.repair?.[field]
  if (staged && typeof staged.selector === 'string' && staged.selector) return staged.selector
  return locatorSelectors(config, field)[0] ?? null
}

/**
 * A locator bundle before verification. `fingerprint` may legitimately be
 * absent for an inherited platform default; that is resolved by deriving an
 * identity from the unique live element, never by casting null.
 */
interface FieldBundle {
  selector: string
  candidates: string[]
  fingerprint: AutomationElementFingerprint | null
}

/** The verifier needs the exact bundle shape `verifyPick` already consumes. */
export interface VerifiedField {
  selector: string
  candidates: string[]
  fingerprint: AutomationElementFingerprint
}

export function bundleOf(value: FieldBundle | null): VerifiedField | null {
  if (!value) return null
  if (!value.selector || !Array.isArray(value.candidates) || !value.fingerprint) return null
  const candidates = value.candidates.filter(
    (candidate) => typeof candidate === 'string' && candidate
  )
  if (candidates.length === 0) return null
  return { selector: value.selector, candidates, fingerprint: value.fingerprint }
}

/** Validates one bounded locator the renderer sent for the pair check. */
export function preservedLocatorOf(
  raw:
    | {
        selector: string
        candidates?: string[]
        fingerprint?: AutomationElementFingerprint | null
      }
    | null
    | undefined
): FieldBundle | null {
  if (!raw || typeof raw !== 'object') return null
  const selector = typeof raw.selector === 'string' ? raw.selector.trim() : ''
  if (!selector || selector.length > 2000 || !isPersistableSelector(selector)) return null
  const fingerprint = sanitizeFingerprint(raw.fingerprint) ?? null
  if (raw.fingerprint !== undefined && raw.fingerprint !== null && !fingerprint) return null
  const candidates: string[] = [selector]
  if (Array.isArray(raw.candidates)) {
    for (const candidate of raw.candidates.slice(0, 12)) {
      if (typeof candidate !== 'string') continue
      const trimmed = candidate.trim()
      if (!trimmed || trimmed.length > 2000 || !isPersistableSelector(trimmed)) continue
      if (!candidates.includes(trimmed)) candidates.push(trimmed)
    }
  }
  return { selector, candidates, fingerprint }
}

/** The selector/candidates/fingerprint the stored config would use for a field. */
export function storedLocatorOf(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): FieldBundle | null {
  const selector = locatorKnownSelector(config, field)
  if (!selector) return null
  const candidates = [selector]
  for (const candidate of locatorSelectors(config, field)) {
    const trimmed = candidate.trim()
    if (!trimmed || candidates.includes(trimmed)) continue
    candidates.push(trimmed)
  }
  const primary = locatorPrimary(config, field)
  const storedFingerprint =
    (field === 'input' ? config?.inputFingerprint : config?.buttonFingerprint) ?? null
  const staged = config?.repair?.[field]
  const fingerprint =
    primary || !staged || staged.selector !== selector
      ? storedFingerprint
      : (staged.sourceFingerprint ?? storedFingerprint)
  return { selector, candidates, fingerprint }
}

export async function verifyInView(
  viewId: string,
  field: 'input' | 'button',
  bundle: FieldBundle,
  composerInput: VerifiedField | null
): Promise<({ ok: true } & VerifiedField) | { ok: false; reason: string }> {
  const verificationTarget = {
    field,
    selectors: bundle.candidates,
    ...(field === 'button' && composerInput
      ? {
          composerInput: {
            selectors: composerInput.candidates,
            fingerprint: composerInput.fingerprint
          }
        }
      : {})
  }
  let effectiveBundle = bundle
  let raw: unknown
  if (!bundle.fingerprint) {
    // An inherited platform default can arrive without a fingerprint. Its
    // selector is still usable, but the identity has to come from the unique
    // live element; a missing fingerprint is never cast into one. The first
    // read establishes the identity, the second run proves the same selector
    // still resolves to that identity before it is used for pairing.
    let derivedRaw: unknown
    try {
      derivedRaw = await executeAiViewScript(
        viewId,
        generateVerifyLocatorScript({ ...verificationTarget, fingerprint: null })
      )
    } catch {
      return { ok: false, reason: 'verification_threw' }
    }
    const derived = fingerprintFromVerification(derivedRaw, field, bundle.candidates)
    if (!derived) return { ok: false, reason: 'identity_insufficient' }
    effectiveBundle = { ...bundle, fingerprint: derived }
  }
  try {
    raw = await executeAiViewScript(
      viewId,
      generateVerifyLocatorScript({
        ...verificationTarget,
        fingerprint: effectiveBundle.fingerprint
      })
    )
  } catch {
    return { ok: false, reason: 'verification_threw' }
  }
  const verified = verifyPick(raw, field, effectiveBundle)
  if (!verified.ok) return verified
  if (!effectiveBundle.fingerprint) return { ok: false, reason: 'identity_insufficient' }
  if (field === 'button' && composerInput && !hasMatchedPairWithComposer(raw, verified.selector)) {
    // The button resolved, but not against the composer that will actually be
    // used. A different composer's button is never a valid pair.
    return { ok: false, reason: 'pair_mismatch' }
  }
  return {
    ok: true,
    selector: verified.selector,
    candidates: verified.candidates,
    fingerprint: effectiveBundle.fingerprint
  }
}
