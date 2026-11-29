/**
 * Automatic Magic Selector discovery inside the app's own managed AI view.
 *
 * This is the Electron half of the "no user pick required" path. It exists so a
 * site can be set up without the Chrome extension, while still using the same
 * rules as the extension:
 *
 *   1. a working stored pair always wins — discovery never overwrites it;
 *   2. only a *missing* locator is a discovery target, so a broken config is
 *      preserved and reported instead of being replaced by a guess;
 *   3. the semantic + pair pass runs first, the bounded differential probe only
 *      when the input is strong and the button is absent;
 *   4. every discovered bundle is re-verified through the existing
 *      `generateVerifyLocatorScript` + `verifyPick` contract in the same
 *      document before anything is written;
 *   5. a navigation or document replacement between discovery and verification
 *      cancels the write.
 *
 * No new store is introduced: a successful result is saved with the existing
 * `saveAiConfigPatch` merge path, which keeps the other field and the repair
 * state intact.
 */
import type { AiSelectorConfig, AutomationElementFingerprint } from '@shared-core/types'

import { canonicalizeHostname } from '../../../shared/selectorConfig.js'
import {
  type DiscoveryVerdict,
  evaluateDiscoveryResult,
  isDifferentialEvidenceUsable,
  type SelectorDiscoveryResult
} from '../../../shared/selectorDiscovery/index.js'
import { APP_CONFIG } from '../../app/constants.js'
import { getMainWindow } from '../../app/windowManager.js'
import { Logger } from '../../core/logger.js'
import { resolveConfigForHostname } from '../ai/aiConfigDomain.js'
import { readAiConfigMap, saveAiConfigPatch } from '../ai/aiConfigHandlers.js'
import { verifyPick } from '../ai/selectorPickEvidence.js'
import { listManagedAiViewIds } from '../ai-view/aiViewState.js'
import {
  executeAiViewScript,
  getAiViewDocumentToken,
  getAiViewUrl
} from '../ai-view/aiWebContentsViewManager.js'
import { generateDiscoverComposerScript } from '../automation/automationScripts/generators/discoverComposer.js'
import { generateVerifyLocatorScript } from '../automation/automationScripts/generators/verifyLocator.js'

/** A hostname shaped like the existing selector transfer already accepts. */
const HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

/** Cooldown between two automatic attempts for the same host. */
const DISCOVERY_ATTEMPT_COOLDOWN_MS = 30_000

const lastAttemptAt = new Map<string, number>()

export type AutoDiscoveryStatus =
  | 'existing_ok'
  | 'detected'
  | 'input_only'
  | 'needs_manual'
  | 'ambiguous'
  | 'rejected'
  | 'cancelled'
  | 'site_not_open'
  | 'invalid_host'
  | 'verification_failed'
  | 'save_failed'
  | 'cooldown'

export interface AutoDiscoveryOutcome {
  status: AutoDiscoveryStatus
  hostname?: string
  /** Which locator(s) were written. */
  savedFields?: Array<'input' | 'button'>
  /** Bounded reason labels; never page text. */
  reason?: string
  verdict?: DiscoveryVerdict
}

function normalizeHost(hostname: unknown): string | null {
  if (typeof hostname !== 'string') return null
  const trimmed = hostname.trim().toLowerCase()
  if (!trimmed || trimmed.length > 253) return null
  return HOST_PATTERN.test(trimmed) ? trimmed : null
}

function asDiscoveryResult(raw: unknown): SelectorDiscoveryResult | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<SelectorDiscoveryResult>
  if (typeof value.href !== 'string') return null
  return {
    stage:
      value.stage === 'pair' ||
      value.stage === 'differential' ||
      value.stage === 'behavioral' ||
      value.stage === 'manual'
        ? value.stage
        : 'semantic',
    input: value.input ?? null,
    button: value.button ?? null,
    inputEvidence: value.inputEvidence ?? null,
    buttonEvidence: value.buttonEvidence ?? null,
    pairEvidence: value.pairEvidence ?? null,
    differential: value.differential ?? null,
    behavioral: value.behavioral ?? null,
    cancelled: value.cancelled === true,
    href: value.href
  }
}

export function isAutoDiscoveryHostAllowed(hostname: string): boolean {
  // The differential probe only ever writes a single dot and removes it again.
  // Hosts where a composer is also a search/command surface (and a keystroke can
  // trigger navigation) are excluded from the write, not from static detection.
  const excluded = ['mail.google.com', 'outlook.live.com', 'outlook.office.com']
  return !excluded.includes(hostname.toLowerCase())
}

function findViewForHost(hostname: string): string | null {
  for (const viewId of listManagedAiViewIds()) {
    const url = getAiViewUrl(viewId)
    if (!url) continue
    try {
      if (new URL(url).hostname.toLowerCase() === hostname) return viewId
    } catch {
      // Ignore malformed live URLs.
    }
  }
  return null
}

function hasBothLocators(config: AiSelectorConfig | null | undefined): boolean {
  return Boolean(config && config.input && config.button)
}

/** The verifier needs the exact bundle shape `verifyPick` already consumes. */
interface VerifiedField {
  selector: string
  candidates: string[]
  fingerprint: AutomationElementFingerprint
}

function bundleOf(
  value: {
    selector: string
    candidates: string[]
    fingerprint: AutomationElementFingerprint
  } | null
): VerifiedField | null {
  if (!value) return null
  if (!value.selector || !Array.isArray(value.candidates) || !value.fingerprint) return null
  const candidates = value.candidates.filter(
    (candidate) => typeof candidate === 'string' && candidate
  )
  if (candidates.length === 0) return null
  return { selector: value.selector, candidates, fingerprint: value.fingerprint }
}

async function verifyInView(
  viewId: string,
  field: 'input' | 'button',
  bundle: VerifiedField,
  composerInput: VerifiedField | null
): Promise<{ ok: true; selector: string; candidates: string[] } | { ok: false; reason: string }> {
  let raw: unknown
  try {
    raw = await executeAiViewScript(
      viewId,
      generateVerifyLocatorScript({
        field,
        selectors: bundle.candidates,
        fingerprint: bundle.fingerprint,
        ...(field === 'button' && composerInput
          ? {
              composerInput: {
                selectors: composerInput.candidates,
                fingerprint: composerInput.fingerprint
              }
            }
          : {})
      })
    )
  } catch {
    return { ok: false, reason: 'verification_threw' }
  }
  return verifyPick(raw, field, bundle)
}

function notifyConfigChanged(hostname: string): void {
  try {
    const window = getMainWindow()
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send(APP_CONFIG.IPC_CHANNELS.AI_CONFIG_CHANGED, hostname)
  } catch {
    // Renderer is gone; the next query reads the store.
  }
}

/**
 * Runs one automatic discovery for a hostname that has an open managed view.
 *
 * The caller is the first send attempt / the explicit "detect" action. Failures
 * never throw: they are mapped to a status the caller can show as "manual pick
 * needed" while the previous config stays exactly as it was.
 */
export async function discoverSelectorsForHost(
  rawHostname: unknown,
  options: { force?: boolean } = {}
): Promise<AutoDiscoveryOutcome> {
  const hostname = normalizeHost(rawHostname)
  if (!hostname) return { status: 'invalid_host' }

  const now = Date.now()
  if (!options.force) {
    const previous = lastAttemptAt.get(hostname)
    if (previous && now - previous < DISCOVERY_ATTEMPT_COOLDOWN_MS) {
      return { status: 'cooldown', hostname }
    }
  }
  lastAttemptAt.set(hostname, now)

  const configMap = await readAiConfigMap()
  const existing = resolveConfigForHostname(configMap, hostname) ?? null
  if (hasBothLocators(existing)) return { status: 'existing_ok', hostname }

  const viewId = findViewForHost(hostname)
  if (!viewId) return { status: 'site_not_open', hostname }
  const documentToken = getAiViewDocumentToken(viewId)

  let result: SelectorDiscoveryResult | null
  try {
    result = asDiscoveryResult(
      await executeAiViewScript(viewId, generateDiscoverComposerScript({ mode: 'static' }))
    )
  } catch (error) {
    Logger.warn('[SelectorDiscovery] static discovery failed', error)
    return { status: 'rejected', hostname, reason: 'static_failed' }
  }
  if (!result) return { status: 'rejected', hostname, reason: 'invalid_result' }

  let verdict = evaluateDiscoveryResult({ result, hasWorkingConfig: false })

  if (
    verdict === 'input_only' &&
    result.input &&
    isAutoDiscoveryHostAllowed(hostname) &&
    result.input.candidates.length > 0
  ) {
    try {
      const probed = asDiscoveryResult(
        await executeAiViewScript(
          viewId,
          generateDiscoverComposerScript({
            mode: 'differential',
            composerSelectors: result.input.candidates,
            composerFingerprint: result.input.fingerprint
          })
        )
      )
      if (probed && !probed.cancelled && isDifferentialEvidenceUsable(probed.differential)) {
        result = probed
        verdict = evaluateDiscoveryResult({ result, hasWorkingConfig: false })
      }
    } catch (error) {
      Logger.warn('[SelectorDiscovery] differential probe failed', error)
    }
  }

  if (verdict !== 'detected') return { status: verdict, hostname, verdict }

  const inputBundle = bundleOf(result.input)
  const buttonBundle = bundleOf(result.button)
  if (!inputBundle || !buttonBundle) {
    return { status: 'rejected', hostname, reason: 'incomplete_pair', verdict }
  }

  // The discovery script and the verifier are two executions: a navigation in
  // between would let the verifier describe a different document.
  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
  }

  const missingInput = !existing?.input
  const missingButton = !existing?.button
  if (!missingInput && !missingButton) return { status: 'existing_ok', hostname }

  let savedInput: VerifiedField | null = null
  let savedButton: VerifiedField | null = null

  if (missingInput) {
    const verified = await verifyInView(viewId, 'input', inputBundle, null)
    if (!verified.ok) {
      return { status: 'verification_failed', hostname, reason: verified.reason, verdict }
    }
    savedInput = {
      selector: verified.selector,
      candidates: verified.candidates,
      fingerprint: inputBundle.fingerprint
    }
  }
  if (missingButton) {
    if (getAiViewDocumentToken(viewId) !== documentToken) {
      return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
    }
    // Verify the button against the composer that will be stored: the
    // discovered one when this run replaces it, the existing one otherwise.
    const composerInput =
      savedInput ??
      (existing?.input
        ? {
            selector: existing.input,
            candidates: [
              existing.input,
              ...(Array.isArray(existing.inputCandidates) ? existing.inputCandidates : [])
            ],
            fingerprint: existing.inputFingerprint ?? inputBundle.fingerprint
          }
        : inputBundle)
    const verified = await verifyInView(viewId, 'button', buttonBundle, composerInput)
    if (!verified.ok) {
      return { status: 'verification_failed', hostname, reason: verified.reason, verdict }
    }
    savedButton = {
      selector: verified.selector,
      candidates: verified.candidates,
      fingerprint: buttonBundle.fingerprint
    }
  }

  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
  }

  const viewUrl = getAiViewUrl(viewId) ?? ''
  const patch: AiSelectorConfig = {
    version: 2,
    ...(savedInput
      ? {
          input: savedInput.selector,
          inputCandidates: savedInput.candidates,
          inputFingerprint: savedInput.fingerprint
        }
      : {}),
    ...(savedButton
      ? {
          button: savedButton.selector,
          buttonCandidates: savedButton.candidates,
          buttonFingerprint: savedButton.fingerprint
        }
      : {}),
    sourceUrl: viewUrl,
    sourceHostname: hostname,
    canonicalHostname: canonicalizeHostname(hostname) || hostname
  }

  const fields: Array<'input' | 'button'> = []
  if (savedInput) fields.push('input')
  if (savedButton) fields.push('button')

  const saved = await saveAiConfigPatch(hostname, patch, {
    pickedField: fields.length === 2 ? 'pair' : fields[0] === 'input' ? 'input' : 'button'
  })
  if (!saved) return { status: 'save_failed', hostname, verdict }

  notifyConfigChanged(hostname)
  Logger.info(
    `[SelectorDiscovery] ${hostname} auto-detected ${fields.join('+')} (score ${result.inputEvidence?.score ?? 0})`
  )
  return { status: 'detected', hostname, savedFields: fields, verdict }
}

/** Test seam: the cooldown is per process and must not leak between tests. */
export function __resetSelectorDiscoveryStateForTests(): void {
  lastAttemptAt.clear()
}
