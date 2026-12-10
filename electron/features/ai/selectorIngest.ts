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
import { buildRepairCandidateId } from '../../../shared/selectorRepair/index.js'
import { MAX_CANDIDATE_COUNT } from './aiConfigConstants.js'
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

type StagedOrigin = 'manual' | 'discovery'

/** The bounded alternative selectors that share this bundle's fingerprint. */
function candidateSelectors(bundle: SelectorLocatorBundle): string[] {
  const selectors: string[] = []
  for (const candidate of [bundle.selector, ...bundle.candidates]) {
    const normalized = candidate.trim()
    if (!normalized || selectors.includes(normalized)) continue
    selectors.push(normalized)
    if (selectors.length >= MAX_CANDIDATE_COUNT) break
  }
  return selectors
}

/** Identity of a staged candidate under the canonical repair policy. */
function stagedCandidateId(candidate: {
  selector: string | null
  strategy: SelectorRepairCandidate['strategy']
  sourceFingerprint?: AutomationElementFingerprint | null
}): string {
  return buildRepairCandidateId({
    selector: candidate.selector,
    strategy: candidate.strategy,
    fingerprint: candidate.sourceFingerprint
  })
}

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
  baseSelector: string | null,
  origin: StagedOrigin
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
    origin,
    candidates: candidateSelectors(bundle),
    baseSelector,
    sourceFingerprint: bundle.fingerprint
  }
}

function locatorPrimary(config: AiSelectorConfig | undefined, field: SelectorField): string | null {
  const value = config?.[field]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/**
 * Whether this field of a transfer came from the automatic discovery half.
 *
 * A mixed pair keeps the manual half's trust: only the automatically supplied
 * field carries discovery confidence or automatic origin.
 */
function isAutomaticField(
  discovery: SelectorDiscoveryMetadata | undefined,
  field: SelectorField
): boolean {
  if (!discovery) return false
  const origin = discovery.origin ?? 'auto_pair'
  return (
    origin === 'auto_pair' ||
    (origin === 'auto_input' && field === 'input') ||
    (origin === 'auto_button' && field === 'button')
  )
}

/** The score a transfer claims for one field. */
function automaticConfidence(
  discovery: SelectorDiscoveryMetadata | undefined,
  field: SelectorField
): { confidenceScore: number; confidenceLevel: 'high' | 'medium' | 'low' } {
  if (!isAutomaticField(discovery, field) || !discovery) return MANUAL_STAGED_CONFIDENCE
  const score =
    field === 'button' ? (discovery.buttonConfidence ?? discovery.confidence) : discovery.confidence
  return discoveryRepairConfidence(score)
}

function stagedOrigin(
  discovery: SelectorDiscoveryMetadata | undefined,
  field: SelectorField
): StagedOrigin {
  return isAutomaticField(discovery, field) ? 'discovery' : 'manual'
}

/**
 * The automatic-discovery gates the previous in-app verification enforced,
 * kept without a live DOM. The extension measured the evidence; the app only
 * decides whether that evidence is strong enough to stage.
 */
function isAutomaticEvidenceAccepted(discovery: SelectorDiscoveryMetadata | undefined): boolean {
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
  repair: SelectorRepairState,
  repairIntent: NonNullable<AiSelectorConfig['repairIntent']>,
  existing: AiSelectorConfig | undefined,
  field: SelectorField,
  bundle: SelectorLocatorBundle,
  confidence: { confidenceScore: number; confidenceLevel: 'high' | 'medium' | 'low' },
  origin: StagedOrigin,
  now: number,
  staged: SelectorField[]
): void {
  const existingCandidate = existing?.repair?.[field]
  // A CSS string alone is not identity. The same selector can point at a
  // different element after a site change, so the canonical repair identity
  // (selector + strategy + fingerprint subset) has to agree before counters are
  // carried over.
  const nextId = stagedCandidateId({
    selector: bundle.selector,
    strategy: 'candidate',
    sourceFingerprint: bundle.fingerprint
  })
  const hasSameIdentity = Boolean(
    existingCandidate && stagedCandidateId(existingCandidate) === nextId
  )

  if (hasSameIdentity && existingCandidate) {
    // Same element identity: keep the earned streak, but refresh the bounded
    // alternatives and the manual/automatic trust marker.
    const shouldKeepExistingConfidence =
      existingCandidate.confidenceScore >= confidence.confidenceScore
    // An automatic discovery must not downgrade a candidate the user picked
    // manually; the manual trust marker survives a later automatic transfer.
    const nextOrigin =
      existingCandidate.origin === 'manual' && origin === 'discovery' ? 'manual' : origin
    repair[field] = {
      ...existingCandidate,
      confidenceScore: shouldKeepExistingConfidence
        ? existingCandidate.confidenceScore
        : confidence.confidenceScore,
      confidenceLevel: shouldKeepExistingConfidence
        ? existingCandidate.confidenceLevel
        : confidence.confidenceLevel,
      origin: nextOrigin,
      candidates: candidateSelectors(bundle),
      sourceFingerprint: bundle.fingerprint
    }
    return
  }

  repair[field] = buildStagedCandidate(
    bundle,
    confidence,
    now,
    locatorPrimary(existing, field),
    origin
  )
  repairIntent[field] = 'update'
  staged.push(field)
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
    if (discovery && !isAutomaticEvidenceAccepted(discovery)) {
      return { status: 'invalid_payload', reason: 'discovery_confidence_insufficient' }
    }
    if (discovery) {
      const origin = discovery.origin ?? 'auto_pair'
      const isInputAutomatic = origin !== 'auto_button'
      const isButtonAutomatic = origin !== 'auto_input'
      if (payload.field === 'pair') {
        if (
          (isInputAutomatic && !hasDistinctiveDiscoveryIdentity(payload.input.fingerprint)) ||
          (isButtonAutomatic && !hasDistinctiveDiscoveryIdentity(payload.button.fingerprint))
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
        repair,
        repairIntent,
        existing,
        'input',
        payload.input,
        automaticConfidence(discovery, 'input'),
        stagedOrigin(discovery, 'input'),
        now,
        staged
      )
      applyField(
        repair,
        repairIntent,
        existing,
        'button',
        payload.button,
        automaticConfidence(discovery, 'button'),
        stagedOrigin(discovery, 'button'),
        now,
        staged
      )
    } else {
      applyField(
        repair,
        repairIntent,
        existing,
        payload.field,
        payload,
        automaticConfidence(discovery, payload.field),
        stagedOrigin(discovery, payload.field),
        now,
        staged
      )
    }

    if (repair.input || repair.button) patch.repair = repair
    if (repairIntent.input || repairIntent.button) {
      if (snapshot.timestamp > 0) repairIntent.baseTimestamp = snapshot.timestamp
      patch.repairIntent = repairIntent
    }

    // Never report success for an aborted request, even when the state it
    // carried happened to be a no-op.
    if (isCancelled()) return cancelled

    // A repeated transfer with exactly the same locator state is not a config
    // change. Skipping the write keeps its timestamp stable for any concurrent
    // CAS snapshot while still reporting the transfer as saved.
    const mergedForComparison: AiSelectorConfig = {
      ...(existing ?? {}),
      ...patch,
      ...(repair.input || repair.button ? { repair } : {})
    }
    const isLocatorUnchanged =
      Boolean(existing) &&
      locatorSnapshotSignature(mergedForComparison) === snapshot.signature &&
      storedSource === (existing?.sourceUrl ?? null)
    if (isLocatorUnchanged) {
      return { status: 'saved', hostname, field: payload.field, staged }
    }

    const hasBeenSaved = await deps.savePatch(storedHost, patch, {
      expectedTimestamp: snapshot.timestamp,
      expectedSignature: snapshot.signature,
      preserveAbsentLocators: true
    })
    if (!hasBeenSaved) return { status: 'save_failed' }

    deps.broadcastConfigChanged(storedHost)
    return { status: 'saved', hostname, field: payload.field, staged }
  }
}
