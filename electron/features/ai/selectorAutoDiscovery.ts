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
  AutomationElementFingerprint,
  SelectorRepairCandidate,
  SelectorRepairState,
  SubmitMode
} from '@shared-core/types'

import { canonicalizeHostname, normalizeSubmitMode } from '../../../shared/selectorConfig.js'
import {
  discoveryRepairConfidence,
  type DiscoveryVerdict,
  evaluateDiscoveryResult,
  isDifferentialEvidenceUsable,
  type SelectorDiscoveryResult
} from '../../../shared/selectorDiscovery/index.js'
import { isPersistableSelector } from '../../../shared/selectorRepair/selectorValidation.js'
import { APP_CONFIG } from '../../app/constants.js'
import { getMainWindow } from '../../app/windowManager.js'
import { Logger } from '../../core/logger.js'
import { locatorSnapshotSignature, resolveConfigForHostname } from '../ai/aiConfigDomain.js'
import { sanitizeFingerprint } from '../ai/aiConfigFingerprint.js'
import { readAiConfigMap, saveAiConfigPatch } from '../ai/aiConfigHandlers.js'
import { readProbeCleanup, readProbeState, verifyPick } from '../ai/selectorPickEvidence.js'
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

/** Bound on remembered hosts; one process must not grow this map forever. */
const MAX_TRACKED_HOSTS = 200

const lastAttemptAt = new Map<string, number>()

/**
 * One discovery per view at a time. A cooldown alone is not in-flight
 * management: a second send could start a parallel probe before the first one
 * finishes. Concurrent callers share the running promise instead.
 */
const inFlightByView = new Map<string, Promise<AutoDiscoveryOutcome>>()

export type AutoDiscoveryStatus =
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

interface AutoDiscoveryOptions {
  force?: boolean
  /** The exact managed view the send targets; preferred over host lookup. */
  viewId?: string
  /** Effective submit mode of the platform config (validated here). */
  submitMode?: string
  /**
   * Locators the renderer considers genuinely missing (effective config).
   * Without it, only the stored config can be inspected.
   */
  missingFields?: Array<'input' | 'button'>
  /**
   * The effective composer locator the send will keep when only the button is
   * missing. Bounded identity only; validated in the managed view.
   */
  preservedInput?: {
    selector: string
    candidates?: string[]
    fingerprint?: AutomationElementFingerprint | null
  } | null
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

function locatorPrimary(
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
function locatorCovered(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): boolean {
  if (locatorPrimary(config, field)) return true
  const staged = config?.repair?.[field]
  return Boolean(staged && typeof staged.selector === 'string' && staged.selector)
}

/** The selector the runtime would actually use: primary, then staged candidate. */
function locatorKnownSelector(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button'
): string | null {
  const primary = locatorPrimary(config, field)
  if (primary) return primary
  const staged = config?.repair?.[field]
  if (staged && typeof staged.selector === 'string' && staged.selector) return staged.selector
  return locatorSelectors(config, field)[0] ?? null
}

/** True when a discovered selector resolves to the field already stored. */
function preservedMatchesDiscovery(
  config: AiSelectorConfig | null | undefined,
  field: 'input' | 'button',
  discoveredSelector: string
): boolean {
  const primary = locatorPrimary(config, field)
  if (primary && primary === discoveredSelector) return true
  const staged = config?.repair?.[field]
  if (staged && staged.selector === discoveredSelector) return true
  return locatorSelectors(config, field).includes(discoveredSelector)
}

function effectiveSubmitMode(config: AiSelectorConfig | null | undefined): SubmitMode {
  return normalizeSubmitMode(config?.submitMode) ?? 'mixed'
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

/** Validates the bounded composer identity the renderer sent for pairing. */
function preservedInputOf(raw: AutoDiscoveryOptions['preservedInput']): VerifiedField | null {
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
  return { selector, candidates, fingerprint: fingerprint as AutomationElementFingerprint }
}

async function verifyInView(
  viewId: string,
  field: 'input' | 'button',
  bundle: VerifiedField,
  composerInput: VerifiedField | null,
  options: { probe?: boolean } = {}
): Promise<{ ok: true; selector: string; candidates: string[] } | { ok: false; reason: string }> {
  const useProbe = field === 'button' && options.probe === true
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
          : {}),
        ...(useProbe ? { probe: true } : {})
      })
    )
  } catch {
    return { ok: false, reason: 'verification_threw' }
  }
  if (useProbe) {
    // The probe writes into the user's composer, so its cleanup is part of the
    // verification contract: evidence from a run that could not prove it left
    // the composer as it found it must never be stored.
    if (readProbeState(raw) !== 'ran') return { ok: false, reason: 'probe_not_run' }
    if (readProbeCleanup(raw) !== 'cleared') {
      return { ok: false, reason: 'probe_cleanup_failed' }
    }
  }
  const verified = verifyPick(raw, field, bundle)
  if (verified.ok && field === 'button' && composerInput) {
    const attempts = (raw as { attempts?: unknown }).attempts
    const matchedPair = Array.isArray(attempts)
      ? attempts.some((attempt) => {
          if (!attempt || typeof attempt !== 'object') return false
          const entry = attempt as { matchedSelector?: unknown; pairWithComposer?: unknown }
          return entry.matchedSelector === verified.selector && entry.pairWithComposer === true
        })
      : false
    if (!matchedPair) {
      // The button resolved, but not against the composer that will actually be
      // used. A different composer's button is never a valid pair.
      return { ok: false, reason: 'pair_mismatch' }
    }
  }
  return verified
}

/**
 * A first-discovery candidate starts with zero real successes: the probe and the
 * verifier proved the element exists, not that a send used it. `strategy`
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
  const submitMode = normalizeSubmitMode(options.submitMode) ?? effectiveSubmitMode(existing)
  const requestedMissing =
    Array.isArray(options.missingFields) && options.missingFields.length > 0
      ? new Set(options.missingFields.filter((field) => field === 'input' || field === 'button'))
      : null
  const inputIsTarget =
    !locatorCovered(existing, 'input') && (!requestedMissing || requestedMissing.has('input'))
  const buttonIsTarget =
    submitMode !== 'enter_key' &&
    !locatorCovered(existing, 'button') &&
    (!requestedMissing || requestedMissing.has('button'))
  if (!inputIsTarget && !buttonIsTarget) {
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

  let verdict = evaluateDiscoveryResult({ result, hasWorkingConfig: false })
  const inputOnlySufficient = submitMode === 'enter_key' && verdict === 'input_only'

  if (
    verdict === 'input_only' &&
    !inputOnlySufficient &&
    result.input &&
    isAutoDiscoveryHostAllowed(hostname) &&
    result.input.candidates.length > 0
  ) {
    // The static pass and the probe are two documents if the view navigated in
    // between. Never write into a document discovery did not inspect.
    if (getAiViewDocumentToken(viewId) !== documentToken) {
      return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
    }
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

  if (verdict !== 'detected' && !(submitMode === 'enter_key' && verdict === 'input_only')) {
    return { status: verdict, hostname, verdict }
  }

  if (getAiViewDocumentToken(viewId) !== documentToken) {
    return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
  }

  const inputBundle = bundleOf(result.input)
  const buttonBundle = bundleOf(result.button)
  const needsButton = submitMode !== 'enter_key'
  if (!inputBundle || (needsButton && !buttonBundle)) {
    return { status: 'rejected', hostname, reason: 'incomplete_pair', verdict }
  }

  const missingInput = inputIsTarget
  const missingButton = buttonIsTarget
  if (!missingInput && !missingButton) return { status: 'existing_ok', hostname }

  let stagedInput: {
    verified: { selector: string; candidates: string[] }
    bundle: VerifiedField
  } | null = null
  let stagedButton: {
    verified: { selector: string; candidates: string[] }
    bundle: VerifiedField
  } | null = null
  let preservedInput: VerifiedField | null = null

  if (missingInput) {
    const verified = await verifyInView(viewId, 'input', inputBundle, null)
    if (!verified.ok) {
      return { status: 'verification_failed', hostname, reason: verified.reason, verdict }
    }
    stagedInput = { verified, bundle: inputBundle }
  }
  if (missingButton && buttonBundle) {
    if (getAiViewDocumentToken(viewId) !== documentToken) {
      return { status: 'cancelled', hostname, reason: 'view_navigated', verdict }
    }
    // The renderer's effective composer is the element the send will actually
    // use when no input is being discovered. Verify it in this same document
    // before pairing the new button against it.
    if (options.preservedInput) {
      const requested = preservedInputOf(options.preservedInput)
      if (!requested) {
        return {
          status: 'verification_failed',
          hostname,
          reason: 'preserved_input_invalid',
          verdict
        }
      }
      const verified = await verifyInView(viewId, 'input', requested, null)
      if (!verified.ok) {
        return {
          status: 'verification_failed',
          hostname,
          reason: 'preserved_input_unverified',
          verdict
        }
      }
      preservedInput = {
        selector: verified.selector,
        candidates: verified.candidates,
        fingerprint: requested.fingerprint
      }
    }
    // Verify the button against the composer that will be stored: the
    // discovered one when this run stages it, the renderer's preserved default,
    // the existing/staged one, or finally the discovered bundle.
    const knownComposer = locatorKnownSelector(existing, 'input')
    const composerInput = stagedInput
      ? {
          selector: stagedInput.verified.selector,
          candidates: stagedInput.verified.candidates,
          fingerprint: stagedInput.bundle.fingerprint
        }
      : preservedInput
        ? {
            selector: preservedInput.selector,
            candidates: preservedInput.candidates,
            fingerprint: preservedInput.fingerprint
          }
        : knownComposer
          ? {
              selector: knownComposer,
              candidates: [
                knownComposer,
                ...(Array.isArray(existing?.inputCandidates) ? existing.inputCandidates : [])
              ],
              fingerprint:
                existing?.inputFingerprint ??
                existing?.repair?.input?.sourceFingerprint ??
                inputBundle.fingerprint
            }
          : inputBundle
    const verified = await verifyInView(viewId, 'button', buttonBundle, composerInput, {
      // A button that only exists while the composer has text was discovered by
      // the differential probe; after cleanup it is gone again. Verify it through
      // the same bounded probe contract the manual pick path already uses instead
      // of a read-only lookup that would always miss it.
      probe: result.stage === 'differential'
    })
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
    locatorCovered(latest, 'input') &&
    (submitMode === 'enter_key' || locatorCovered(latest, 'button'))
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
  // preserved or picked concurrently, the new side has to be the discovered
  // counterpart of it; otherwise nothing is written.
  if (stagedInput && submitMode !== 'enter_key') {
    const preservedButton = locatorKnownSelector(latest, 'button')
    if (
      preservedButton &&
      buttonBundle &&
      !preservedMatchesDiscovery(latest, 'button', buttonBundle.selector)
    ) {
      return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
    }
  }
  if (stagedButton) {
    const composerUsed =
      stagedInput?.verified.selector ??
      preservedInput?.selector ??
      locatorKnownSelector(existing, 'input') ??
      inputBundle.selector
    const latestInput = locatorKnownSelector(latest, 'input')
    if (latestInput && latestInput !== composerUsed) {
      return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
    }
    if (latestInput && !preservedMatchesDiscovery(latest, 'input', inputBundle.selector)) {
      return { status: 'cancelled', hostname, reason: 'config_changed', verdict }
    }
  }

  const viewUrl = getAiViewUrl(viewId) ?? ''
  const repair: SelectorRepairState = { ...(latest?.repair ?? existing?.repair ?? {}) }
  const repairIntent: NonNullable<AiSelectorConfig['repairIntent']> = {}
  const baseTimestamp =
    typeof (latest as AiSelectorConfig & { timestamp?: unknown })?.timestamp === 'number'
      ? ((latest as AiSelectorConfig & { timestamp: number }).timestamp as number)
      : 0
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

  const saved = await saveAiConfigPatch(hostname, patch, {
    expectedTimestamp: baseTimestamp,
    expectedSignature: locatorSnapshotSignature(latest ?? undefined),
    preserveAbsentLocators: true
  })
  if (!saved) {
    // The CAS guard refused the write because the config moved after the
    // snapshot. If a manual selection now covers the pair, that is the expected
    // outcome; anything else is a real save failure.
    const after = resolveConfigForHostname(await readAiConfigMap(), hostname) ?? null
    if (after && locatorCovered(after, 'input') && locatorCovered(after, 'button')) {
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
