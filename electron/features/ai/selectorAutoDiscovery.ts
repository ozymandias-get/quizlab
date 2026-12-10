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
 *   3. discovery is read-only: the semantic + pair pass never writes a probe
 *      character into a third-party composer. A button that only appears while
 *      the composer has text therefore falls back to the manual Magic Selector;
 *   4. every discovered bundle is re-verified through the existing
 *      `generateVerifyLocatorScript` + `verifyPick` contract in the same
 *      document before anything is written;
 *   5. a navigation or document replacement between discovery and verification
 *      cancels the write;
 *   6. the result is written as a *staged* self-healing candidate, never as the
 *      primary selector. The existing promotion policy still requires three real
 *      successful sends before it becomes the persisted primary.
 *
 * No new store is introduced: a successful result goes through the existing
 * `saveAiConfigPatch` merge path, which keeps the other field and the repair
 * state intact. A manual pick that lands while discovery is running wins, and
 * the stale automatic result is dropped.
 */
import type {
  AiSelectorConfig,
  SelectorRepairCandidate,
  SelectorRepairState
} from '@shared-core/types'

import { canonicalizeHostname, normalizeSubmitMode } from '../../../shared/selectorConfig.js'
import {
  discoveryRepairConfidence,
  type DiscoveryVerdict,
  evaluateDiscoveryResult,
  type SelectorDiscoveryRequestOptions,
  type SelectorDiscoveryResult
} from '../../../shared/selectorDiscovery/index.js'
import { APP_CONFIG } from '../../app/constants.js'
import { getMainWindow } from '../../app/windowManager.js'
import { Logger } from '../../core/logger.js'
import { locatorSnapshotSignature, resolveConfigForHostname } from '../ai/aiConfigDomain.js'
import { readAiConfigMap, saveAiConfigPatch } from '../ai/aiConfigHandlers.js'
import { listManagedAiViewIds } from '../ai-view/aiViewState.js'
import {
  executeAiViewScript,
  getAiViewDocumentToken,
  getAiViewUrl
} from '../ai-view/aiWebContentsViewManager.js'
import { generateDiscoverComposerScript } from '../automation/automationScripts/generators/discoverComposer.js'
import {
  bundleOf,
  isLocatorCovered,
  locatorKnownSelector,
  locatorPrimary,
  preservedLocatorOf,
  storedLocatorOf,
  type VerifiedField,
  verifyInView
} from './selectorDiscoveryLocators.js'

/** A hostname shaped like the existing selector transfer already accepts. */
const HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

/** Cooldown between two automatic attempts for the same host. */
const DISCOVERY_ATTEMPT_COOLDOWN_MS = 30_000

/** Bound on remembered hosts; one process must not grow this map forever. */
const MAX_TRACKED_HOSTS = 200

const lastAttemptAt = new Map<string, number>()

/**
 * One discovery per view at a time. A cooldown alone is not in-flight
 * management: a second send could start a parallel discovery before the first one
 * finishes. Concurrent callers share the running promise instead.
 */
const inFlightByView = new Map<string, Promise<AutoDiscoveryOutcome>>()

type AutoDiscoveryStatus =
  | 'existing_ok'
  | 'detected'
  | 'input_only'
  | 'needs_manual'
  | 'ambiguous'
  | 'rejected'
  | 'cancelled'
  | 'site_not_open'
  | 'view_mismatch'
  | 'invalid_host'
  | 'verification_failed'
  | 'save_failed'
  | 'cooldown'
  | 'in_flight'

interface AutoDiscoveryOptions extends SelectorDiscoveryRequestOptions {
  /** Bypass the per-host discovery cooldown. */
  force?: boolean
}

export interface AutoDiscoveryOutcome {
  status: AutoDiscoveryStatus
  hostname?: string
  /** Which locator(s) were staged as candidates. */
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

/**
 * A first-discovery candidate starts with zero real successes: discovery and
 * the verifier proved the element exists, not that a send used it. `strategy`
 * matches what the runtime reports for a staged selector, so the first real use
 * advances the same identity instead of restarting it.
 */
function buildStagedCandidate(
  bundle: VerifiedField,
  restored: { selector: string; candidates: string[] },
  score: number,
  now: number,
  baseSelector: string | null
): SelectorRepairCandidate {
  const confidence = discoveryRepairConfidence(score)
  return {
    selector: restored.selector,
    strategy: 'candidate',
    confidenceScore: confidence.confidenceScore,
    // Verification and the strict discovery gates established the identity, but
    // promotion still needs three real successes. A lower-scored candidate stays
    // usable while staged and simply cannot auto-promote without manual review.
    confidenceLevel: confidence.confidenceLevel,
    firstSeenAt: now,
    lastSeenAt: now,
    successCount: 0,
    consecutiveSuccessCount: 0,
    origin: 'discovery',
    candidates: restored.candidates,
    baseSelector,
    sourceFingerprint: bundle.fingerprint
  }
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

function rememberAttempt(hostname: string, now: number): void {
  if (!lastAttemptAt.has(hostname) && lastAttemptAt.size >= MAX_TRACKED_HOSTS) {
    const oldest = lastAttemptAt.keys().next().value
    if (typeof oldest === 'string') lastAttemptAt.delete(oldest)
  }
  lastAttemptAt.set(hostname, now)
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
  options: AutoDiscoveryOptions = {}
): Promise<AutoDiscoveryOutcome> {
  const hostname = normalizeHost(rawHostname)
  if (!hostname) return { status: 'invalid_host' }

  // Prefer the view the send actually targets. Hostname lookup is only the
  // fallback for callers that cannot name a view; with several managed views on
  // the same host it would otherwise inspect a document the send never uses.
  let viewId: string | null = null
  if (typeof options.viewId === 'string' && options.viewId.trim()) {
    const candidateViewId = options.viewId.trim()
    const url = getAiViewUrl(candidateViewId)
    if (!url) return { status: 'site_not_open', hostname, reason: 'view_missing' }
    let viewHost: string | null = null
    try {
      viewHost = new URL(url).hostname.toLowerCase()
    } catch {
      viewHost = null
    }
    if (!viewHost || viewHost !== hostname) {
      return { status: 'view_mismatch', hostname, reason: 'hostname_view_mismatch' }
    }
    if (!getAiViewDocumentToken(candidateViewId)) {
      return { status: 'site_not_open', hostname, reason: 'view_missing' }
    }
    viewId = candidateViewId
  } else {
    viewId = findViewForHost(hostname)
  }
  if (!viewId) return { status: 'site_not_open', hostname }

  const runKey = `${hostname}::${viewId}`
  const running = inFlightByView.get(runKey)
  if (running) return running

  const run = runDiscovery(hostname, viewId, options)
  inFlightByView.set(runKey, run)
  try {
    return await run
  } catch (error) {
    Logger.warn('[SelectorDiscovery] discovery failed', error)
    return { status: 'rejected', hostname, reason: 'discovery_failed' }
  } finally {
    if (inFlightByView.get(runKey) === run) inFlightByView.delete(runKey)
  }
}

type PreservedLocator = NonNullable<SelectorDiscoveryRequestOptions['preservedInput']>

/**
 * Verifies the locator that stays untouched when only the other field is
 * discovered. The stored primary/staged locator wins over the preserved one;
 * the preserved locator is still validated before use so an invalid renderer
 * payload cannot silently fall back to a different element.
 */
async function verifyCounterpartLocator(params: {
  viewId: string
  field: 'input' | 'button'
  config: AiSelectorConfig | null
  preserved: PreservedLocator | null | undefined
  composerInput: VerifiedField | null
}): Promise<{ ok: true; verified: VerifiedField } | { ok: false; reason: string }> {
  let requested = storedLocatorOf(params.config, params.field)
  if (params.preserved) {
    const parsed = preservedLocatorOf(params.preserved)
    if (!parsed) {
      return { ok: false, reason: `preserved_${params.field}_invalid` }
    }
    requested = requested ?? parsed
  }
  if (!requested) {
    return { ok: false, reason: `preserved_${params.field}_missing` }
  }
  const verified = await verifyInView(params.viewId, params.field, requested, params.composerInput)
  return verified.ok ? { ok: true, verified } : verified
}

async function runDiscovery(
  hostname: string,
  viewId: string,
  options: AutoDiscoveryOptions
): Promise<AutoDiscoveryOutcome> {
  const now = Date.now()
  if (!options.force) {
    const previous = lastAttemptAt.get(hostname)
    if (previous && now - previous < DISCOVERY_ATTEMPT_COOLDOWN_MS) {
      return { status: 'cooldown', hostname }
    }
  }
  rememberAttempt(hostname, now)

  const configMap = await readAiConfigMap()
  const existing = resolveConfigForHostname(configMap, hostname) ?? null
  // The renderer knows the platform default (the base config), which is not in
  // this process. Use that effective mode when it is a valid value, otherwise
  // fall back to the stored config.
  const submitMode =
    normalizeSubmitMode(options.submitMode) ?? normalizeSubmitMode(existing?.submitMode) ?? 'mixed'
  const requestedMissing =
    Array.isArray(options.missingFields) && options.missingFields.length > 0
      ? new Set(options.missingFields.filter((field) => field === 'input' || field === 'button'))
      : null
  const isInputTarget =
    !isLocatorCovered(existing, 'input') && (!requestedMissing || requestedMissing.has('input'))
  const isButtonTarget =
    submitMode !== 'enter_key' &&
    !isLocatorCovered(existing, 'button') &&
    (!requestedMissing || requestedMissing.has('button'))
  if (!isInputTarget && !isButtonTarget) {
    return { status: 'existing_ok', hostname }
  }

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

  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated' }
  }

  const verdict = evaluateDiscoveryResult({ result, hasWorkingConfig: false })
  const isInputOnlySufficient = submitMode === 'enter_key' && verdict === 'input_only'

  // No automatic active probe. A button that only exists while the composer
  // holds text cannot be discovered safely on a third-party page: a pre-existing
  // page observer can read or act on the temporary character. Static discovery
  // and the user's real draft remain the only automatic inputs; otherwise the
  // existing manual Magic Selector is the fallback.
  if (verdict !== 'detected' && !isInputOnlySufficient) {
    return { status: verdict, hostname, verdict }
  }

  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
  }

  const inputBundle = bundleOf(result.input)
  const buttonBundle = bundleOf(result.button)
  const isButtonNeeded = submitMode !== 'enter_key'
  if (!inputBundle || (isButtonNeeded && !buttonBundle)) {
    return { status: 'rejected', hostname, reason: 'incomplete_pair', verdict }
  }

  let stagedInput: {
    verified: VerifiedField
    bundle: VerifiedField
  } | null = null
  let stagedButton: {
    verified: VerifiedField
    bundle: VerifiedField
  } | null = null
  let preservedInput: VerifiedField | null = null
  let preservedButton: VerifiedField | null = null

  if (isInputTarget) {
    const verified = await verifyInView(viewId, 'input', inputBundle, null)
    if (!verified.ok) {
      return { status: 'verification_failed', hostname, reason: verified.reason, verdict }
    }
    stagedInput = { verified, bundle: inputBundle }

    // The button side is already covered, so it will not be written. The new
    // composer is still only valid when the button that will actually be used
    // belongs to it. The stored primary/staged button is what the runtime uses;
    // an inherited default is only the fallback when nothing is stored.
    if (submitMode !== 'enter_key' && !isButtonTarget) {
      const counterpart = await verifyCounterpartLocator({
        viewId,
        field: 'button',
        config: existing,
        preserved: options.preservedButton,
        composerInput: verified
      })
      if (!counterpart.ok) {
        return {
          status: 'verification_failed',
          hostname,
          reason: counterpart.reason,
          verdict
        }
      }
      preservedButton = counterpart.verified
    }
  }
  if (isButtonTarget && buttonBundle) {
    if (getAiViewDocumentToken(viewId) !== documentToken) {
      return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
    }
    if (stagedInput) {
      preservedInput = stagedInput.verified
    } else {
      // The runtime uses a stored primary or staged composer over an inherited
      // platform default. Verify that exact locator, not a different one.
      const counterpart = await verifyCounterpartLocator({
        viewId,
        field: 'input',
        config: existing,
        preserved: options.preservedInput,
        composerInput: null
      })
      if (!counterpart.ok) {
        return {
          status: 'verification_failed',
          hostname,
          reason: counterpart.reason,
          verdict
        }
      }
      preservedInput = counterpart.verified
    }

    const verified = await verifyInView(viewId, 'button', buttonBundle, preservedInput)
    if (!verified.ok) {
      return { status: 'verification_failed', hostname, reason: verified.reason, verdict }
    }
    stagedButton = { verified, bundle: buttonBundle }
  }

  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
  }

  // Compare-and-swap: the config is re-read immediately before the write. A
  // manual pick that landed while discovery ran must win, and the automatic
  // result must not overwrite it with the snapshot this run started from.
  const latest = resolveConfigForHostname(await readAiConfigMap(), hostname) ?? null
  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
  }
  const latestSubmitMode = normalizeSubmitMode(latest?.submitMode)
  if (latestSubmitMode && latestSubmitMode !== submitMode) {
    // The user changed the submit mode while discovery ran; the button/pair
    // decision was made for the old mode.
    return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
  }

  if (
    latest &&
    isLocatorCovered(latest, 'input') &&
    (submitMode === 'enter_key' || isLocatorCovered(latest, 'button'))
  ) {
    return { status: 'existing_ok', hostname, verdict }
  }

  // A field that appeared during discovery was picked by the user: never
  // replace it, and drop the automatic result for that field.
  if (stagedInput && locatorPrimary(latest, 'input')) {
    stagedInput = null
  }
  if (stagedButton && locatorPrimary(latest, 'button')) {
    stagedButton = null
  }
  // A staged candidate may already exist (another discovery or a repair). Do
  // not reset its counters: keep the same selector, refuse a different one.
  if (stagedInput) {
    const existingCandidate = latest?.repair?.input
    if (existingCandidate) {
      if (existingCandidate.selector === stagedInput.verified.selector) {
        stagedInput = null
      } else {
        return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
      }
    }
  }
  if (stagedButton) {
    const existingCandidate = latest?.repair?.button
    if (existingCandidate) {
      if (existingCandidate.selector === stagedButton.verified.selector) {
        stagedButton = null
      } else {
        return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
      }
    }
  }
  if (!stagedInput && !stagedButton) {
    return { status: 'existing_ok', hostname, verdict }
  }

  // The two locators must still form the same composer pair. When one side was
  // preserved or picked concurrently, the stored side has to be the exact
  // locator the verifier paired with, not merely any discovered counterpart.
  if (stagedInput && submitMode !== 'enter_key') {
    const pairedButton = preservedButton?.selector ?? buttonBundle?.selector ?? null
    const latestButton = locatorKnownSelector(latest, 'button')
    if (pairedButton && latestButton && latestButton !== pairedButton) {
      return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
    }
  }
  if (stagedButton) {
    const composerUsed =
      stagedInput?.verified.selector ?? preservedInput?.selector ?? inputBundle.selector
    const latestInput = locatorKnownSelector(latest, 'input')
    if (latestInput && latestInput !== composerUsed) {
      return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
    }
  }

  const viewUrl = getAiViewUrl(viewId) ?? ''
  const repair: SelectorRepairState = { ...(latest?.repair ?? existing?.repair ?? {}) }
  const repairIntent: NonNullable<AiSelectorConfig['repairIntent']> = {}
  const baseTimestamp = typeof latest?.timestamp === 'number' ? latest.timestamp : 0
  if (baseTimestamp > 0) repairIntent.baseTimestamp = baseTimestamp

  const inputScore = result.inputEvidence?.score ?? 0
  const buttonScore = result.buttonEvidence?.score ?? 0
  if (stagedInput) {
    repair.input = buildStagedCandidate(
      stagedInput.bundle,
      stagedInput.verified,
      inputScore,
      now,
      locatorPrimary(existing, 'input')
    )
    repairIntent.input = 'update'
  }
  if (stagedButton) {
    repair.button = buildStagedCandidate(
      stagedButton.bundle,
      stagedButton.verified,
      buttonScore,
      now,
      locatorPrimary(existing, 'button')
    )
    repairIntent.button = 'update'
  }

  const patch: AiSelectorConfig = {
    version: 2,
    // Preserve an explicit user submitMode. A first auto-discovery config has no
    // stored mode, so the effective platform mode is recorded; otherwise the
    // finalized config would default to mixed and start requiring a button on an
    // enter-only platform.
    ...(normalizeSubmitMode(existing?.submitMode) ? {} : { submitMode }),
    repair,
    ...(repairIntent.input || repairIntent.button ? { repairIntent } : {}),
    sourceUrl: viewUrl,
    sourceHostname: hostname,
    canonicalHostname: canonicalizeHostname(hostname) || hostname,
    // Store the identity the verifier matched so the staged selector can be
    // recognised by the runtime even before a primary exists.
    ...(stagedInput ? { inputFingerprint: stagedInput.bundle.fingerprint } : {}),
    ...(stagedButton ? { buttonFingerprint: stagedButton.bundle.fingerprint } : {})
  }

  const hasBeenSaved = await saveAiConfigPatch(hostname, patch, {
    expectedTimestamp: baseTimestamp,
    expectedSignature: locatorSnapshotSignature(latest ?? undefined),
    preserveAbsentLocators: true
  })
  if (!hasBeenSaved) {
    // The CAS guard refused the write because the config moved after the
    // snapshot. If a manual selection now covers the pair, that is the expected
    // outcome; anything else is a real save failure.
    const after = resolveConfigForHostname(await readAiConfigMap(), hostname) ?? null
    if (after && isLocatorCovered(after, 'input') && isLocatorCovered(after, 'button')) {
      return { status: 'existing_ok', hostname, verdict }
    }
    return { status: 'save_failed', hostname, verdict }
  }

  const fields: Array<'input' | 'button'> = []
  if (stagedInput) fields.push('input')
  if (stagedButton) fields.push('button')

  notifyConfigChanged(hostname)
  Logger.info(
    `[SelectorDiscovery] ${hostname} staged ${fields.join('+')} as candidates (score ${inputScore}/${buttonScore})`
  )
  return { status: 'detected', hostname, savedFields: fields, verdict }
}

/** Test seam: the cooldown and in-flight maps are per process. */
export function __resetSelectorDiscoveryStateForTests(): void {
  lastAttemptAt.clear()
  inFlightByView.clear()
}
