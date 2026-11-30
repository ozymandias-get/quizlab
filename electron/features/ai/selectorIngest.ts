/**
 * Turns a Chrome pick into staged, unverified selector candidates — or refuses
 * it.
 *
 * The Chrome extension has already resolved the element against the real page
 * DOM: uniqueness, identity, alternative locators and the composer relation are
 * checked there. This module is the app-side half of that transfer and does
 * every check that does not need a live Electron document:
 *
 *   1. the payload is a bounded, well-shaped selector transfer;
 *   2. the host belongs to a site the app knows, and the field is one the
 *      selector schema supports;
 *   3. the fingerprint, discovery metadata and site id agree with that site;
 *   4. the incoming locators are merged into the existing config as staged
 *      candidates under the same CAS guard the automatic discovery uses.
 *
 * Nothing is written as a primary. The first real AI Sender use resolves the
 * staged selector in the app's own DOM, and the existing three-success policy
 * promotes it only after real sends proved it. A working primary is never
 * replaced by a transfer, and a site that is not open in QuizLab is not opened
 * here either.
 */
import type {
  AiSelectorConfig,
  AutomationElementFingerprint,
  SelectorRepairCandidate,
  SelectorRepairState
} from '@shared-core/types'

import {
  type SelectorDiscoveryMetadata,
  type SelectorField,
  type SelectorLocatorBundle,
  type SelectorTransferField
} from '../../../shared/constants/selectorTransfer.js'
import { canonicalizeHostname, normalizeSubmitMode } from '../../../shared/selectorConfig.js'
import {
  DISCOVERY_BUTTON_MIN_SCORE,
  DISCOVERY_INPUT_MIN_SCORE,
  DISCOVERY_MIN_SCORE_GAP,
  DISCOVERY_PAIR_MIN_SCORE,
  discoveryRepairConfidence
} from '../../../shared/selectorDiscovery/index.js'
import { type AiConfigMap, locatorSnapshotSignature } from './aiConfigDomain.js'
import {
  parseSelectorTransferPayload,
  storedSourceUrl,
  urlPathOf
} from './selectorIngestTransfer.js'
import { findSelectorSiteMatch, type SelectorSiteTarget } from './selectorTargets.js'

/**
 * Re-exported so this module keeps its full public surface: consumers import
 * the parser and the priority from here, and the implementation lives in the
 * sibling modules this file is assembled from.
 */
export { selectorPriority } from './selectorPickEvidence.js'
export { parseSelectorTransferPayload }

/** Per-ingestion cancellation state supplied by the HTTP request. */
export interface SelectorIngestOptions {
  signal?: AbortSignal
}

/** Everything the ingestion needs from the process, injectable for tests. */
export interface SelectorIngestDeps {
  loadSites: () => Promise<SelectorSiteTarget[]>
  /** Every stored config, keyed by hostname. */
  readConfigs: () => Promise<Record<string, AiSelectorConfig>>
  /**
   * Merges a staged-candidate patch.
   *
   * No `pickedField` is passed: that branch belongs to a manual primary pick
   * and would clear the very `repair` block this transfer just wrote. The
   * repair-intent path merges the candidate atomically and keeps the other
   * locator's state.
   */
  savePatch: (
    hostname: string,
    patch: AiSelectorConfig,
    options?: {
      expectedTimestamp?: number
      expectedSignature?: string
      preserveAbsentLocators?: boolean
    }
  ) => Promise<boolean>
  broadcastConfigChanged: (hostname: string) => void
}

/** The result of one ingestion, mapped to HTTP by the bridge. */
export type SelectorIngestResult =
  | { status: 'saved'; hostname: string; field: SelectorTransferField; staged: SelectorField[] }
  | { status: 'invalid_payload'; reason: string }
  | { status: 'unknown_site' }
  | { status: 'ambiguous_site' }
  | { status: 'cancelled' }
  | { status: 'save_failed' }

/**
 * True when a fingerprint carries identity beyond its tag. An automatic pair
 * built from two bare `<div>`/`<button>` tags cannot be told apart from twins and
 * must go through the staged/manual path instead.
 */
function hasDistinctiveDiscoveryIdentity(fingerprint: AutomationElementFingerprint): boolean {
  return Boolean(
    fingerprint.contentEditable === true ||
    fingerprint.ariaLabel ||
    fingerprint.dataTestId ||
    fingerprint.safeId ||
    fingerprint.name ||
    fingerprint.placeholder ||
    (typeof fingerprint.text === 'string' && fingerprint.text.trim().length > 0) ||
    (Array.isArray(fingerprint.localPath) && fingerprint.localPath.length > 1)
  )
}

/** Confidence of a manual Chrome pick. It is usable immediately but not proven. */
const MANUAL_STAGED_CONFIDENCE = { confidenceScore: 95, confidenceLevel: 'high' as const }

/**
 * A first-discovery candidate starts at zero real successes: the Chrome
 * extension verified the element exists in its own DOM, but the app has not
 * resolved it yet. Its strategy matches what the runtime reports for a staged
 * selector, so real sends advance the same identity.
 */
function buildStagedCandidate(
  bundle: SelectorLocatorBundle,
  confidence: { confidenceScore: number; confidenceLevel: 'high' | 'medium' | 'low' },
  now: number,
  baseSelector: string | null
): SelectorRepairCandidate {
  return {
    selector: bundle.selector,
    strategy: 'candidate',
    confidenceScore: confidence.confidenceScore,
    confidenceLevel: confidence.confidenceLevel,
    firstSeenAt: now,
    lastSeenAt: now,
    successCount: 0,
    consecutiveSuccessCount: 0,
    baseSelector,
    sourceFingerprint: bundle.fingerprint
  }
}

function locatorPrimary(config: AiSelectorConfig | undefined, field: SelectorField): string | null {
  const value = config?.[field]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function locatorFingerprint(
  config: AiSelectorConfig | undefined,
  field: SelectorField
): AutomationElementFingerprint | null {
  const value = field === 'input' ? config?.inputFingerprint : config?.buttonFingerprint
  return value ?? null
}

/** The score an automatic transfer claims for one field. */
function automaticConfidence(
  discovery: SelectorDiscoveryMetadata | undefined,
  field: SelectorField
): { confidenceScore: number; confidenceLevel: 'high' | 'medium' | 'low' } {
  if (!discovery) return MANUAL_STAGED_CONFIDENCE
  const origin = discovery.origin ?? 'auto_pair'
  // A mixed transfer keeps the manual half's trust: only the automatically
  // supplied field carries the measured discovery confidence.
  const fieldIsAutomatic =
    origin === 'auto_pair' ||
    (origin === 'auto_input' && field === 'input') ||
    (origin === 'auto_button' && field === 'button')
  if (!fieldIsAutomatic) return MANUAL_STAGED_CONFIDENCE
  const score =
    field === 'button' ? (discovery.buttonConfidence ?? discovery.confidence) : discovery.confidence
  return discoveryRepairConfidence(score)
}

/**
 * The automatic-discovery gates the previous in-app verification enforced,
 * kept without a live DOM. The extension measured the evidence; the app only
 * decides whether that evidence is strong enough to stage.
 */
function automaticEvidenceAccepted(discovery: SelectorDiscoveryMetadata | undefined): boolean {
  if (!discovery) return true
  const origin = discovery.origin ?? 'auto_pair'
  if (origin === 'auto_input') {
    return (
      discovery.confidence >= DISCOVERY_INPUT_MIN_SCORE &&
      discovery.inputGap >= DISCOVERY_MIN_SCORE_GAP
    )
  }
  if (origin === 'auto_button') {
    return (
      (discovery.buttonConfidence ?? 0) >= DISCOVERY_BUTTON_MIN_SCORE &&
      discovery.buttonGap >= DISCOVERY_MIN_SCORE_GAP
    )
  }
  if (discovery.stage === 'behavioral') {
    // Behavioral evidence is a different evidence class: the pair is confirmed
    // by a real interaction. The input and pair relation still have to be strong.
    return (
      discovery.confidence >= DISCOVERY_INPUT_MIN_SCORE &&
      discovery.inputGap >= DISCOVERY_MIN_SCORE_GAP &&
      discovery.pairScore >= DISCOVERY_PAIR_MIN_SCORE
    )
  }
  return (
    discovery.confidence >= DISCOVERY_INPUT_MIN_SCORE &&
    (discovery.buttonConfidence ?? 0) >= DISCOVERY_BUTTON_MIN_SCORE &&
    discovery.pairScore >= DISCOVERY_PAIR_MIN_SCORE &&
    discovery.inputGap >= DISCOVERY_MIN_SCORE_GAP &&
    discovery.buttonGap >= DISCOVERY_MIN_SCORE_GAP
  )
}

interface ExistingSnapshot {
  config: AiSelectorConfig | undefined
  /** The map key the patch must be merged into. */
  storageHostname: string
  timestamp: number
  signature: string
}

/**
 * Reads the config the runtime will actually use for `hostname`.
 *
 * A pick on a subdomain inherits the canonical config when no exact key exists.
 * Writing a new subdomain record that only holds a staged candidate would
 * shadow that working primary, so the patch is merged into the key the runtime
 * already resolves.
 */
async function readExisting(
  readConfigs: () => Promise<Record<string, AiSelectorConfig>>,
  hostname: string
): Promise<ExistingSnapshot> {
  const configMap = (await readConfigs()) as AiConfigMap
  const exact = configMap[hostname]
  const canonicalHostname = canonicalizeHostname(hostname)
  const canonical = !exact && canonicalHostname ? configMap[canonicalHostname] : undefined
  const config = exact ?? canonical ?? undefined
  const storageHostname = exact ? hostname : canonical ? (canonicalHostname as string) : hostname
  const timestamp =
    typeof (config as (AiSelectorConfig & { timestamp?: number }) | undefined)?.timestamp ===
    'number'
      ? ((config as AiSelectorConfig & { timestamp: number }).timestamp as number)
      : 0
  return { config, storageHostname, timestamp, signature: locatorSnapshotSignature(config) }
}

/**
 * One field of a transfer, as it should be merged into the stored config.
 *
 * The existing staged candidate is kept when it already names the same
 * selector, so an earlier transfer's real successes are not reset. Any other
 * candidate is replaced by the explicit new pick.
 */
function applyField(
  patch: AiSelectorConfig,
  repair: SelectorRepairState,
  repairIntent: NonNullable<AiSelectorConfig['repairIntent']>,
  existing: AiSelectorConfig | undefined,
  field: SelectorField,
  bundle: SelectorLocatorBundle,
  confidence: { confidenceScore: number; confidenceLevel: 'high' | 'medium' | 'low' },
  now: number,
  staged: SelectorField[]
): void {
  const existingCandidate = existing?.repair?.[field]
  if (existingCandidate?.selector === bundle.selector) {
    // The same pick is already staged. Keep its counters and identity.
    repair[field] = existingCandidate
    if (!locatorPrimary(existing, field) && !locatorFingerprint(existing, field)) {
      if (field === 'input') patch.inputFingerprint = bundle.fingerprint
      else patch.buttonFingerprint = bundle.fingerprint
    }
    return
  }

  repair[field] = buildStagedCandidate(bundle, confidence, now, locatorPrimary(existing, field))
  repairIntent[field] = 'update'
  staged.push(field)

  // Only a field without a working primary gets the transfer's fingerprint.
  // Replacing the fingerprint of a healthy primary would weaken the identity
  // the runtime already uses to resolve it.
  if (!locatorPrimary(existing, field)) {
    if (field === 'input') patch.inputFingerprint = bundle.fingerprint
    else patch.buttonFingerprint = bundle.fingerprint
  }
}

export function createSelectorIngest(deps: SelectorIngestDeps) {
  return async function ingest(
    raw: unknown,
    options: SelectorIngestOptions = {}
  ): Promise<SelectorIngestResult> {
    const signal = options.signal
    const isCancelled = () => signal?.aborted === true
    const cancelled = { status: 'cancelled' as const }
    if (isCancelled()) return cancelled

    const parsed = parseSelectorTransferPayload(raw)
    if ('reason' in parsed) return { status: 'invalid_payload', reason: parsed.reason }
    const payload = parsed.payload

    const sites = await deps.loadSites()
    if (isCancelled()) return cancelled

    const sourcePath = urlPathOf(payload.sourceUrl)
    const sourceMatch = findSelectorSiteMatch(payload.hostname, sites, sourcePath)
    if (!sourceMatch) return { status: 'unknown_site' }
    if (sourceMatch.ambiguous) return { status: 'ambiguous_site' }
    const site = sourceMatch.site
    // The extension names the site it resolved. A different answer means the
    // two catalogues disagree (a registry change between pick and transfer), and
    // the hostname must not be allowed to silently pick another site.
    if (payload.siteId && payload.siteId !== site.siteId) {
      return { status: 'invalid_payload', reason: 'site_id_mismatch' }
    }
    if (payload.field === 'pair') {
      if (!site.fields.includes('input') || !site.fields.includes('button')) {
        return { status: 'invalid_payload', reason: 'unsupported_field' }
      }
    } else if (!site.fields.includes(payload.field)) {
      return { status: 'invalid_payload', reason: 'unsupported_field' }
    }

    const hostname = payload.hostname
    const discovery = payload.field === 'pair' ? payload.discovery : undefined
    if (discovery?.probeCleanedUp === false) {
      return { status: 'invalid_payload', reason: 'discovery_probe_cleanup_failed' }
    }
    if (discovery && !automaticEvidenceAccepted(discovery)) {
      return { status: 'invalid_payload', reason: 'discovery_confidence_insufficient' }
    }
    if (discovery) {
      const origin = discovery.origin ?? 'auto_pair'
      const inputIsAutomatic = origin !== 'auto_button'
      const buttonIsAutomatic = origin !== 'auto_input'
      if (payload.field === 'pair') {
        if (
          (inputIsAutomatic && !hasDistinctiveDiscoveryIdentity(payload.input.fingerprint)) ||
          (buttonIsAutomatic && !hasDistinctiveDiscoveryIdentity(payload.button.fingerprint))
        ) {
          return { status: 'invalid_payload', reason: 'discovery_identity_insufficient' }
        }
      }
    }

    const snapshot = await readExisting(deps.readConfigs, hostname)
    if (isCancelled()) return cancelled

    const existing = snapshot.config
    const storedHost = snapshot.storageHostname
    const now = Date.now()
    const repair: SelectorRepairState = { ...(existing?.repair ?? {}) }
    const repairIntent: NonNullable<AiSelectorConfig['repairIntent']> = {}
    const staged: SelectorField[] = []
    const storedSource = storedSourceUrl(payload.sourceUrl)
    const patch: AiSelectorConfig = {
      version: 2,
      sourceUrl: storedSource,
      sourceHostname: storedHost,
      canonicalHostname: canonicalizeHostname(storedHost) || storedHost
    }

    // A site with no stored submit mode inherits the platform's mode. Writing
    // the effective value here keeps an enter-only site from being turned into a
    // mixed one by the first transfer.
    if (!normalizeSubmitMode(existing?.submitMode)) {
      const submitMode = normalizeSubmitMode(site.submitMode)
      if (submitMode) patch.submitMode = submitMode
    }

    if (payload.field === 'pair') {
      applyField(
        patch,
        repair,
        repairIntent,
        existing,
        'input',
        payload.input,
        automaticConfidence(discovery, 'input'),
        now,
        staged
      )
      applyField(
        patch,
        repair,
        repairIntent,
        existing,
        'button',
        payload.button,
        automaticConfidence(discovery, 'button'),
        now,
        staged
      )
    } else {
      applyField(
        patch,
        repair,
        repairIntent,
        existing,
        payload.field,
        payload,
        automaticConfidence(discovery, payload.field),
        now,
        staged
      )
    }

    if (repair.input || repair.button) patch.repair = repair
    if (repairIntent.input || repairIntent.button) {
      if (snapshot.timestamp > 0) repairIntent.baseTimestamp = snapshot.timestamp
      patch.repairIntent = repairIntent
    }

    // Never start a write for an aborted request. A write that already returned
    // true is reported as saved below, because the commit happened.
    if (isCancelled()) return cancelled
    const saved = await deps.savePatch(storedHost, patch, {
      expectedTimestamp: snapshot.timestamp,
      expectedSignature: snapshot.signature,
      preserveAbsentLocators: true
    })
    if (!saved) return { status: 'save_failed' }

    deps.broadcastConfigChanged(storedHost)
    return { status: 'saved', hostname, field: payload.field, staged }
  }
}
