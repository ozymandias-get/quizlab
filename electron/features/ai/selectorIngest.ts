/**
 * Turns a Chrome pick into a stored locator — or refuses it.
 *
 * The order is deliberate and every step is a gate:
 *
 *   1. the payload is a bounded, well-shaped selector transfer;
 *   2. the host belongs to a site the app knows, and the field is one the
 *      selector schema supports;
 *   3. the site is open in a managed Electron view, so the selector can be
 *      checked against the DOM the automation will actually run on;
 *   4. the existing lookup pipeline resolves the selector to a unique element
 *      that agrees with the fingerprint, in the primary candidate;
 *   5. only then is the patch merged into the one config store.
 *
 * Nothing is written before step 5, so a failed verification leaves the
 * working selector untouched. The patch clears the staged self-healing state,
 * which is what keeps an old repair candidate from reclaiming the locator the
 * user just picked; `lastRepair` history is kept, exactly like the in-app pick.
 */
import type {
  AiSelectorConfig,
  AutomationElementFingerprint,
  SelectorRepairCandidate,
  SelectorRepairState
} from '@shared-core/types'

import {
  type SelectorField,
  type SelectorLocatorBundle,
  type SelectorTransferField
} from '../../../shared/constants/selectorTransfer.js'
import { canonicalizeHostname } from '../../../shared/selectorConfig.js'
import {
  DISCOVERY_BUTTON_MIN_SCORE,
  DISCOVERY_INPUT_MIN_SCORE,
  DISCOVERY_MIN_SCORE_GAP,
  DISCOVERY_PAIR_MIN_SCORE,
  discoveryRepairConfidence
} from '../../../shared/selectorDiscovery/index.js'
import { generateVerifyLocatorScript } from '../automation/automationScripts/generators/verifyLocator.js'
import {
  type AiConfigMap,
  locatorHealthPatch,
  locatorSnapshotSignature,
  resolveConfigForHostname
} from './aiConfigDomain.js'
import { withBudget } from './asyncBudget.js'
import {
  isRecord,
  normalizeUrlHost,
  parseSelectorTransferPayload,
  storedSourceUrl,
  urlPathOf
} from './selectorIngestTransfer.js'
import {
  matchedPairWithComposer,
  PROBE_ELIGIBLE,
  readProbeCleanup,
  readProbeState,
  readResultHref,
  verificationAttempts,
  type VerificationResult,
  verifyPick
} from './selectorPickEvidence.js'
import { findSelectorSiteMatch, type SelectorSiteTarget } from './selectorTargets.js'

/**
 * Total time the selector verification scripts may take for one pick.
 *
 * Load (10s) + readiness (10s) + sign-in hint (0.75s) + this budget stays under
 * the extension's 30s fetch timeout. The budget covers both fields of a pair
 * and the empty-composer probe; it never extends a successfully committed save.
 */
export const SELECTOR_VERIFICATION_SCRIPT_BUDGET_MS = 8_000

/**
 * Re-exported so this module keeps its full public surface: consumers import
 * the parser and the priority from here, and the implementation lives in the
 * sibling modules this file is assembled from.
 */
export { selectorPriority } from './selectorPickEvidence.js'
export { parseSelectorTransferPayload }

/** What a live managed view is, for the verification. */
export interface SelectorLiveView {
  viewId: string
  url: string
  /** Opaque token tied to the view generation and document revision. */
  documentToken?: string
  /**
   * `true` for a view opened only for this verification. Such a view must not
   * receive the active probe that writes a temporary character: concurrent
   * background checks share it and nobody is watching the composer.
   */
  background?: boolean
  /**
   * Set by an existing-view readiness check. `false` means the view never
   * reached a usable composer within its bounded budget and must not be used.
   */
  ready?: boolean
  /** An auth redirect on an existing view that happened after it was selected. */
  loginRequired?: boolean
}

/** The answer of the cold-path view opener. */
export type SelectorViewOpenResult =
  | { status: 'opened'; view: SelectorLiveView }
  | { status: 'login_required' }
  | { status: 'site_load_failed'; reason: string }
  | { status: 'cancelled' }

/** Per-ingestion cancellation state supplied by the HTTP request. */
export interface SelectorIngestOptions {
  signal?: AbortSignal
}

/** Everything the ingestion needs from the process, injectable for tests. */
export interface SelectorIngestDeps {
  loadSites: () => Promise<SelectorSiteTarget[]>
  /** Every stored config, keyed by hostname. */
  readConfigs: () => Promise<Record<string, AiSelectorConfig>>
  savePatch: (
    hostname: string,
    patch: AiSelectorConfig,
    field?: SelectorTransferField,
    options?: { expectedTimestamp?: number; expectedSignature?: string }
  ) => Promise<boolean>
  /** The managed view whose page belongs to this site, or null. */
  findViewForSite: (
    site: SelectorSiteTarget,
    sites?: readonly SelectorSiteTarget[]
  ) => Promise<SelectorLiveView | null>
  /**
   * Opens a temporary hidden view when the site is not already open.
   *
   * The caller owns the returned view and releases it when the ingestion is
   * done. Omitted by callers that only support the old "site must be open"
   * contract; the bridge supplies it so a Chrome pick works with no manual step.
   */
  openViewForSite?: (
    site: SelectorSiteTarget,
    sites?: readonly SelectorSiteTarget[]
  ) => Promise<SelectorViewOpenResult>
  executeScript: (viewId: string, script: string, signal?: AbortSignal) => Promise<unknown>
  /** The view's address after the script ran, or null when it is gone. */
  getViewUrl: (viewId: string) => Promise<string | null>
  /** The view's document lifecycle token, or null when the view is gone. */
  getViewDocumentToken?: (viewId: string) => Promise<string | null>
  broadcastConfigChanged: (hostname: string) => void
  /**
   * Records why a pick was not accepted.
   *
   * Deliberately limited to identifiers needed to debug the decision. The raw
   * fingerprint can carry page text (button labels, placeholders) and the raw
   * verifier result carries the matched element's text, so neither is logged.
   */
  logVerificationFailure?: (details: SelectorPickFailure) => void
}

/** The bounded, non-content summary of a refused pick. */
export interface SelectorPickFailure {
  hostname: string
  field: SelectorField
  reason: string
  tag: string
  /** Which identity attributes the pick carried, never their values. */
  identity: {
    role: boolean
    type: boolean
    dataTestId: boolean
    id: boolean
    name: boolean
    ariaLabel: boolean
    placeholder: boolean
    text: boolean
    contentEditable: boolean
  }
  verifier: {
    matched: boolean
    matchedInCandidates: boolean
    strategy: string | null
    attempts: number
    ambiguous: boolean
    /** `ran` when the empty-composer probe executed, `skipped` when it could not. */
    probe: string | null
    /** How the probe left the composer (`cleared`, `left_external_edit`, ...). */
    cleanup: string | null
    /** Structural shape of the first resolved candidate; no text or labels. */
    descriptor?: {
      tag: string | null
      type: string | null
      role: string | null
      contentEditable: boolean
      dataTestId: boolean
      id: boolean
      name: boolean
      tagAgrees: boolean
    }
  }
}

/** The result of one ingestion, mapped to HTTP by the bridge. */
export type SelectorIngestResult =
  | { status: 'saved'; hostname: string; field: SelectorTransferField }
  | { status: 'invalid_payload'; reason: string }
  | { status: 'unknown_site' }
  | { status: 'ambiguous_site' }
  | { status: 'site_not_open' }
  | { status: 'login_required' }
  | { status: 'site_load_failed'; reason: string }
  | { status: 'cancelled' }
  | { status: 'verification_failed'; reason: string; failedField?: SelectorField }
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

/** True when an already stored primary is one of the discovered locators. */
function storedMatchesDiscovery(
  storedPrimary: string | null | undefined,
  bundle: SelectorLocatorBundle
): boolean {
  if (typeof storedPrimary !== 'string' || !storedPrimary) return false
  return storedPrimary === bundle.selector || bundle.candidates.includes(storedPrimary)
}

/**
 * A first-discovery candidate starts at zero real successes: verification only
 * proved the element exists. Its strategy matches what the runtime reports for a
 * staged selector so real sends advance the same identity.
 */
function buildDiscoveredCandidate(
  restored: { selector: string; candidates: string[] },
  fingerprint: AutomationElementFingerprint,
  score: number,
  now: number,
  baseSelector: string | null
): SelectorRepairCandidate {
  const confidence = discoveryRepairConfidence(score)
  return {
    selector: restored.selector,
    strategy: 'candidate',
    confidenceScore: confidence.confidenceScore,
    confidenceLevel: confidence.confidenceLevel,
    firstSeenAt: now,
    lastSeenAt: now,
    successCount: 0,
    consecutiveSuccessCount: 0,
    baseSelector,
    sourceFingerprint: fingerprint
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

    let view = await deps.findViewForSite(site, sites)
    if (isCancelled()) return cancelled
    if (!view && deps.openViewForSite) {
      const opened = await deps.openViewForSite(site, sites)
      if (opened.status !== 'opened') return opened
      view = opened.view
    }
    if (!view) return { status: 'site_not_open' }
    if (isCancelled()) return cancelled
    if (view.loginRequired) return { status: 'login_required' }
    if (view.ready === false) return { status: 'site_load_failed', reason: 'view_not_ready' }

    const backgroundVerification = view.background === true
    const viewHost = normalizeUrlHost(view.url)
    if (!viewHost) return { status: 'verification_failed', reason: 'invalid_view_url' }
    const viewMatch = findSelectorSiteMatch(viewHost, sites, urlPathOf(view.url))
    if (!viewMatch || viewMatch.ambiguous || viewMatch.site.siteId !== site.siteId) {
      return { status: 'verification_failed', reason: 'view_site_mismatch' }
    }

    const isSameDocument = async (): Promise<boolean> => {
      const afterUrl = await deps.getViewUrl(view.viewId).catch(() => null)
      if (!afterUrl || afterUrl !== view.url) return false
      if (view.documentToken && deps.getViewDocumentToken) {
        const afterToken = await deps.getViewDocumentToken(view.viewId).catch(() => null)
        if (!afterToken || afterToken !== view.documentToken) return false
      }
      return true
    }

    const storedHost = viewHost
    const expectedSourceUrl = storedSourceUrl(view.url)
    const verificationDeadline = Date.now() + SELECTOR_VERIFICATION_SCRIPT_BUDGET_MS
    const remainingVerificationMs = (): number => Math.max(0, verificationDeadline - Date.now())

    const verifyOneField = async (
      field: SelectorField,
      bundle: SelectorLocatorBundle,
      composerInput?: {
        selectors: string[]
        fingerprint: AutomationElementFingerprint | null
        /** `true` when the pair flow already verified these selectors in this document. */
        verified?: boolean
      } | null,
      requirePair = false,
      allowActiveProbe = true
    ): Promise<
      { ok: true; selector: string; candidates: string[] } | { ok: false; reason: string }
    > => {
      if (isCancelled()) return { ok: false, reason: 'cancelled' }
      const runScript = (script: string) => {
        const remaining = remainingVerificationMs()
        if (remaining <= 0) {
          return Promise.resolve({ status: 'timeout' as const })
        }
        return withBudget(deps.executeScript(view.viewId, script, signal), remaining, signal)
      }

      const checkHref = (raw: unknown): { ok: false; reason: string } | null => {
        const resultHref = readResultHref(raw)
        if (
          resultHref &&
          (!expectedSourceUrl || storedSourceUrl(resultHref) !== expectedSourceUrl)
        ) {
          return { ok: false, reason: 'view_navigated' }
        }
        return null
      }

      const initial = await runScript(
        generateVerifyLocatorScript({
          field,
          selectors: bundle.candidates,
          fingerprint: bundle.fingerprint,
          ...(composerInput ? { composerInput } : {})
        })
      )
      if (initial.status === 'aborted') return { ok: false, reason: 'cancelled' }
      if (initial.status === 'timeout') return { ok: false, reason: 'verification_timeout' }
      if (initial.status !== 'ok') return { ok: false, reason: 'verification_threw' }
      const rawResult: unknown = initial.value
      if (isCancelled()) return { ok: false, reason: 'cancelled' }

      const verified = verifyPick(rawResult, field, bundle)
      if (
        verified.ok &&
        requirePair &&
        field === 'button' &&
        !matchedPairWithComposer(rawResult, verified.selector)
      ) {
        // Automatic Chrome discovery can supply a button from another composer
        // on a page with more than one editor. The Electron DOM has to prove the
        // relation; a missing relation is never accepted as a pair.
        deps.logVerificationFailure?.(
          summarizePickFailure(payload.hostname, field, bundle, 'pair_mismatch', rawResult)
        )
        return { ok: false, reason: 'pair_mismatch' }
      }

      // A send button can be absent from the app's view even though Chrome
      // rendered it, because the app's composer is still empty (ChatGPT shows
      // voice mode there). A failed verification — including one where a
      // candidate resolved to a *twin* — gets one probe run on an empty
      // composer. Candidates from the two DOM states are never merged; the
      // probe's attempts go through the same `verifyPick` rules on their own.
      const probeEligible =
        !verified.ok &&
        field === 'button' &&
        Boolean(composerInput) &&
        PROBE_ELIGIBLE.has(verified.reason)
      if (probeEligible && !allowActiveProbe) {
        // Automatic Chrome discovery and behavioral learning are held to the
        // same read-only policy as Electron automatic discovery: a page observer
        // that was registered before the probe can read or act on the temporary
        // character. A manual pick keeps the existing probe path.
        deps.logVerificationFailure?.(
          summarizePickFailure(
            payload.hostname,
            field,
            bundle,
            'read_only_verification_failed',
            rawResult,
            'policy_skipped'
          )
        )
        // Surface the verifier's actual reason rather than claiming the button
        // was missing because of an empty composer. A read-only skip does not
        // prove that condition.
        return {
          ok: false,
          reason: verified.ok ? 'verification_failed' : verified.reason
        }
      }

      let probed = false
      if (probeEligible && allowActiveProbe && composerInput) {
        // The probe writes into the page, so the document it writes to must be
        // the one that was just verified. A navigation or reload between the two
        // runs would otherwise let the probe type into a fresh page.
        probed = true

        // A single-button pick has no verified input from this document: the
        // composer comes from the stored config. Probing it would write into an
        // editor that was not verified here, so the input is verified first with
        // the same acceptance rules. Without a verified composer there is no
        // safe place to type, and no probe.
        let probeComposer = composerInput
        if (!composerInput.verified) {
          if (!composerInput.fingerprint) return verified
          const inputBudget = await runScript(
            generateVerifyLocatorScript({
              field: 'input',
              selectors: composerInput.selectors,
              fingerprint: composerInput.fingerprint
            })
          )
          if (inputBudget.status === 'aborted') return { ok: false, reason: 'cancelled' }
          if (inputBudget.status === 'timeout') {
            return { ok: false, reason: 'verification_timeout' }
          }
          if (inputBudget.status !== 'ok') return verified
          if (isCancelled()) return { ok: false, reason: 'cancelled' }
          const inputPick = verifyPick(inputBudget.value, 'input', {
            selector: composerInput.selectors[0] ?? '',
            candidates: composerInput.selectors,
            fingerprint: composerInput.fingerprint
          })
          if (!inputPick.ok) return verified
          probeComposer = {
            selectors: inputPick.candidates,
            fingerprint: composerInput.fingerprint,
            verified: true
          }
        }

        probed = true
        // Last check before the only write: the stored-composer verification
        // above is asynchronous, so the document can change while it runs.
        if (!(await isSameDocument())) {
          return { ok: false, reason: 'view_navigated' }
        }
        const probeBudget = await runScript(
          generateVerifyLocatorScript({
            field,
            selectors: bundle.candidates,
            fingerprint: bundle.fingerprint,
            composerInput: probeComposer,
            probe: true
          })
        )
        if (probeBudget.status === 'aborted') return { ok: false, reason: 'cancelled' }
        if (probeBudget.status === 'timeout') {
          return { ok: false, reason: 'verification_timeout' }
        }
        if (isCancelled()) return { ok: false, reason: 'cancelled' }
        const probeRaw: unknown = probeBudget.status === 'ok' ? probeBudget.value : null
        if (probeRaw) {
          const probeState = readProbeState(probeRaw)
          const cleanup = readProbeCleanup(probeRaw)
          if (probeState === 'ran') {
            // Fail closed: a probe that ran but did not report a confirmed clear
            // may have left its character in the user's composer. The pick could
            // still be valid, but saving after an unconfirmed write would hide
            // that from the user.
            if (cleanup !== 'cleared') {
              deps.logVerificationFailure?.(
                summarizePickFailure(
                  payload.hostname,
                  field,
                  bundle,
                  'probe_cleanup_failed',
                  probeRaw,
                  probeState
                )
              )
              return { ok: false, reason: 'probe_cleanup_failed' }
            }
            const probedPick = verifyPick(probeRaw, field, bundle)
            if (probedPick.ok) {
              if (requirePair && !matchedPairWithComposer(probeRaw, probedPick.selector)) {
                return { ok: false, reason: 'pair_mismatch' }
              }
              const navigation = checkHref(probeRaw)
              if (navigation) return navigation
              return probedPick
            }
            const reason =
              probedPick.reason === 'not_found'
                ? 'button_not_rendered_empty_composer'
                : probedPick.reason
            deps.logVerificationFailure?.(
              summarizePickFailure(payload.hostname, field, bundle, reason, probeRaw, probeState)
            )
            return { ok: false, reason }
          }
          // The composer was not empty, or no composer was found: nothing was
          // written, so the original read-only verdict still stands.
        }
      }

      if (!verified.ok) {
        deps.logVerificationFailure?.(
          summarizePickFailure(
            payload.hostname,
            field,
            bundle,
            verified.reason,
            rawResult,
            probed ? 'skipped' : 'not_requested'
          )
        )
        return verified
      }
      return checkHref(rawResult) ?? verified
    }

    if (payload.field === 'pair') {
      let automaticSnapshot: { timestamp: number; signature: string } | null = null
      // Automatic discovery is held to a stricter bar than a manual pick: only
      // a high-confidence, unambiguous pair may be written, the differential
      // probe must have cleaned up, and a site that already has both locators is
      // never overwritten. Manual picks keep their existing rules untouched.
      if (payload.discovery) {
        const discovery = payload.discovery
        const origin = discovery.origin ?? 'auto_pair'
        const inputIsAutomatic = origin !== 'auto_button'
        const buttonIsAutomatic = origin !== 'auto_input'
        const inputScore = discovery.confidence
        const buttonScore = discovery.buttonConfidence ?? discovery.confidence
        const behavioralStage = discovery.stage === 'behavioral'
        const automaticFieldsStrong =
          origin === 'auto_input'
            ? inputScore >= DISCOVERY_INPUT_MIN_SCORE &&
              discovery.inputGap >= DISCOVERY_MIN_SCORE_GAP
            : origin === 'auto_button'
              ? buttonScore >= DISCOVERY_BUTTON_MIN_SCORE &&
                discovery.buttonGap >= DISCOVERY_MIN_SCORE_GAP
              : behavioralStage
                ? // Behavioral evidence is a different evidence class: the pair is
                  // confirmed by the real interaction and the app still verifies
                  // both locators in its own DOM. The input and pair relation
                  // still have to be strong.
                  inputScore >= DISCOVERY_INPUT_MIN_SCORE &&
                  discovery.inputGap >= DISCOVERY_MIN_SCORE_GAP &&
                  discovery.pairScore >= DISCOVERY_PAIR_MIN_SCORE
                : inputScore >= DISCOVERY_INPUT_MIN_SCORE &&
                  buttonScore >= DISCOVERY_BUTTON_MIN_SCORE &&
                  discovery.pairScore >= DISCOVERY_PAIR_MIN_SCORE &&
                  discovery.inputGap >= DISCOVERY_MIN_SCORE_GAP &&
                  discovery.buttonGap >= DISCOVERY_MIN_SCORE_GAP
        if (!automaticFieldsStrong) {
          return { status: 'verification_failed', reason: 'discovery_confidence_insufficient' }
        }
        if (discovery.probeCleanedUp === false) {
          return { status: 'verification_failed', reason: 'discovery_probe_cleanup_failed' }
        }
        if (
          (inputIsAutomatic && !hasDistinctiveDiscoveryIdentity(payload.input.fingerprint)) ||
          (buttonIsAutomatic && !hasDistinctiveDiscoveryIdentity(payload.button.fingerprint))
        ) {
          return { status: 'verification_failed', reason: 'discovery_identity_insufficient' }
        }
        const discoveryConfigs = await deps.readConfigs()
        const discoveryExisting =
          resolveConfigForHostname(discoveryConfigs, storedHost) ?? undefined
        // Snapshot the state the *verification* is based on. The final write is
        // CAS-guarded against this, not against a newer read that would let old
        // evidence be merged into a config changed in the meantime.
        automaticSnapshot = {
          timestamp:
            typeof (discoveryExisting as (AiSelectorConfig & { timestamp?: number }) | undefined)
              ?.timestamp === 'number'
              ? ((discoveryExisting as AiSelectorConfig & { timestamp: number })
                  .timestamp as number)
              : 0,
          signature: locatorSnapshotSignature(discoveryExisting)
        }
        if (discoveryExisting?.input && discoveryExisting?.button) {
          return { status: 'verification_failed', reason: 'existing_selector_kept' }
        }
        // A preserved primary must be the automatic field's own element: a
        // button paired with a different composer is not the same pair.
        if (
          inputIsAutomatic &&
          discoveryExisting?.input &&
          !storedMatchesDiscovery(discoveryExisting.input, payload.input)
        ) {
          return { status: 'verification_failed', reason: 'existing_selector_kept' }
        }
        if (
          buttonIsAutomatic &&
          discoveryExisting?.button &&
          !storedMatchesDiscovery(discoveryExisting.button, payload.button)
        ) {
          return { status: 'verification_failed', reason: 'existing_selector_kept' }
        }
      }

      // Any payload carrying discovery metadata is automatic, including a
      // mixed manual/automatic pair. Its verification must stay read-only, so a
      // Chrome discovery or behavioral learning result can never trigger the
      // temporary-character probe that Electron automatic discovery no longer
      // uses.
      const automaticDiscovery = Boolean(payload.discovery)
      // A background/shared verification view is never probed: the probe writes
      // a character into the composer, and another concurrent pick or an unseen
      // page observer must not be able to read or act on it. A send control that
      // only renders when the composer has text therefore fails the pair closed;
      // staging the unverified Chrome locator would let the runtime click it
      // before any in-app DOM/pair proof exists.
      const allowActiveProbe = !automaticDiscovery && !backgroundVerification

      const verifiedInput = await verifyOneField(
        'input',
        payload.input,
        undefined,
        false,
        allowActiveProbe
      )
      if (!verifiedInput.ok) {
        return verifiedInput.reason === 'cancelled'
          ? cancelled
          : {
              status: 'verification_failed',
              reason: verifiedInput.reason,
              failedField: 'input'
            }
      }
      if (isCancelled()) return cancelled

      if (!(await isSameDocument())) {
        return { status: 'verification_failed', reason: 'view_navigated', failedField: 'input' }
      }

      const verifiedButton = await verifyOneField(
        'button',
        payload.button,
        {
          selectors: verifiedInput.candidates,
          fingerprint: payload.input.fingerprint,
          verified: true
        },
        automaticDiscovery,
        allowActiveProbe
      )
      if (!verifiedButton.ok) {
        return verifiedButton.reason === 'cancelled'
          ? cancelled
          : {
              status: 'verification_failed',
              reason: verifiedButton.reason,
              failedField: 'button'
            }
      }
      if (isCancelled()) return cancelled

      if (!(await isSameDocument())) {
        return { status: 'verification_failed', reason: 'view_navigated' }
      }

      const configMap = deps.readConfigs ? ((await deps.readConfigs()) as AiConfigMap) : undefined
      if (isCancelled()) return cancelled
      const existing = configMap
        ? (resolveConfigForHostname(configMap, storedHost) ?? undefined)
        : undefined

      if (!(await isSameDocument())) {
        return { status: 'verification_failed', reason: 'view_navigated' }
      }

      if (payload.discovery && automaticSnapshot) {
        const postTimestamp =
          typeof (existing as (AiSelectorConfig & { timestamp?: number }) | undefined)
            ?.timestamp === 'number'
            ? ((existing as AiSelectorConfig & { timestamp: number }).timestamp as number)
            : 0
        const changedDuringVerification =
          postTimestamp !== automaticSnapshot.timestamp ||
          locatorSnapshotSignature(existing) !== automaticSnapshot.signature
        if (changedDuringVerification) {
          if (existing?.input && existing?.button) {
            return { status: 'verification_failed', reason: 'existing_selector_kept' }
          }
          // The verification evidence describes the old config/composer. It may
          // not be combined with a config that changed while it ran.
          return { status: 'verification_failed', reason: 'config_changed' }
        }
      }

      let patch: AiSelectorConfig
      let expectedTimestamp: number | undefined
      let expectedSignature: string | undefined

      if (payload.discovery) {
        const origin = payload.discovery.origin ?? 'auto_pair'
        const inputIsAutomatic = origin !== 'auto_button'
        const buttonIsAutomatic = origin !== 'auto_input'
        const preservedInput = existing?.input ?? null
        const preservedButton = existing?.button ?? null
        const stageInput = inputIsAutomatic && !preservedInput
        const stageButton = buttonIsAutomatic && !preservedButton
        // The manually supplied half of a mixed transfer keeps manual trust and
        // replaces the stored primary directly.
        const primaryInput = !inputIsAutomatic
        const primaryButton = !buttonIsAutomatic
        if (!stageInput && !stageButton && !primaryInput && !primaryButton) {
          return { status: 'verification_failed', reason: 'existing_selector_kept' }
        }

        const now = Date.now()
        const repair: SelectorRepairState = { ...(existing?.repair ?? {}) }
        const repairIntent: NonNullable<AiSelectorConfig['repairIntent']> = {}
        if (stageInput) {
          const existingCandidate = existing?.repair?.input
          if (existingCandidate) {
            if (existingCandidate.selector !== verifiedInput.selector) {
              return { status: 'verification_failed', reason: 'existing_selector_kept' }
            }
            // Same staged selector: preserve its success counters.
          } else {
            repair.input = buildDiscoveredCandidate(
              verifiedInput,
              payload.input.fingerprint,
              payload.discovery.confidence,
              now,
              preservedInput
            )
            repairIntent.input = 'update'
          }
        } else if (primaryInput) {
          delete repair.input
        }
        if (stageButton) {
          const existingCandidate = existing?.repair?.button
          if (existingCandidate) {
            if (existingCandidate.selector !== verifiedButton.selector) {
              return { status: 'verification_failed', reason: 'existing_selector_kept' }
            }
          } else {
            repair.button = buildDiscoveredCandidate(
              verifiedButton,
              payload.button.fingerprint,
              payload.discovery.buttonConfidence ?? payload.discovery.confidence,
              now,
              preservedButton
            )
            repairIntent.button = 'update'
          }
        } else if (primaryButton) {
          delete repair.button
        }

        expectedTimestamp = automaticSnapshot?.timestamp ?? 0
        expectedSignature = automaticSnapshot?.signature
        if (expectedTimestamp > 0) repairIntent.baseTimestamp = expectedTimestamp

        patch = {
          version: 2,
          ...(primaryInput
            ? {
                input: verifiedInput.selector,
                inputCandidates: verifiedInput.candidates,
                inputFingerprint: payload.input.fingerprint
              }
            : {}),
          ...(primaryButton
            ? {
                button: verifiedButton.selector,
                buttonCandidates: verifiedButton.candidates,
                buttonFingerprint: payload.button.fingerprint
              }
            : {}),
          // Identity for a staged selector, so the runtime can recognise it
          // before any primary exists.
          ...(stageInput ? { inputFingerprint: payload.input.fingerprint } : {}),
          ...(stageButton ? { buttonFingerprint: payload.button.fingerprint } : {}),
          repair: repair.input || repair.button ? repair : null,
          ...(repairIntent.input || repairIntent.button ? { repairIntent } : {}),
          sourceUrl: storedSourceUrl(view.url),
          sourceHostname: storedHost,
          canonicalHostname: canonicalizeHostname(storedHost) || storedHost
        }
      } else {
        patch = {
          version: 2,
          input: verifiedInput.selector,
          inputCandidates: verifiedInput.candidates,
          inputFingerprint: payload.input.fingerprint,
          button: verifiedButton.selector,
          buttonCandidates: verifiedButton.candidates,
          buttonFingerprint: payload.button.fingerprint,
          sourceUrl: storedSourceUrl(view.url),
          sourceHostname: storedHost,
          canonicalHostname: canonicalizeHostname(storedHost) || storedHost,
          ...locatorHealthPatch(existing, 'pair')
        }
      }

      // Never start a write for an aborted request. A write that already
      // returned true is reported as saved below, because the commit happened.
      if (isCancelled()) return cancelled
      const saved = await deps.savePatch(
        storedHost,
        patch,
        'pair',
        expectedTimestamp !== undefined
          ? {
              expectedTimestamp,
              ...(expectedSignature !== undefined ? { expectedSignature } : {})
            }
          : undefined
      )
      if (!saved) return { status: 'save_failed' }

      deps.broadcastConfigChanged(storedHost)
      return { status: 'saved', hostname: storedHost, field: 'pair' }
    }

    const configMapBefore = deps.readConfigs
      ? ((await deps.readConfigs()) as AiConfigMap)
      : undefined
    if (isCancelled()) return cancelled
    const existingBefore = configMapBefore
      ? (resolveConfigForHostname(configMapBefore, storedHost) ?? undefined)
      : undefined

    const existingComposerInput =
      payload.field === 'button' && existingBefore
        ? {
            selectors: [
              ...(typeof existingBefore.input === 'string' && existingBefore.input
                ? [existingBefore.input]
                : []),
              ...(Array.isArray(existingBefore.inputCandidates)
                ? existingBefore.inputCandidates
                : [])
            ],
            fingerprint: existingBefore.inputFingerprint ?? null
          }
        : null

    const verified = await verifyOneField(
      payload.field,
      payload,
      existingComposerInput,
      false,
      !backgroundVerification
    )
    if (!verified.ok) {
      return verified.reason === 'cancelled'
        ? cancelled
        : { status: 'verification_failed', reason: verified.reason }
    }
    if (isCancelled()) return cancelled

    if (!(await isSameDocument())) {
      return { status: 'verification_failed', reason: 'view_navigated' }
    }

    const configMap = deps.readConfigs ? ((await deps.readConfigs()) as AiConfigMap) : undefined
    if (isCancelled()) return cancelled
    const existing = configMap
      ? (resolveConfigForHostname(configMap, storedHost) ?? undefined)
      : undefined

    if (!(await isSameDocument())) {
      return { status: 'verification_failed', reason: 'view_navigated' }
    }

    // Only the field this pick describes is replaced. The other field's staged
    // repair state, health evidence and candidates stay exactly as they were;
    // otherwise picking the input would silently cure a broken button.
    const fieldPatch: AiSelectorConfig =
      payload.field === 'input'
        ? {
            input: verified.selector,
            inputCandidates: verified.candidates,
            inputFingerprint: payload.fingerprint
          }
        : {
            button: verified.selector,
            buttonCandidates: verified.candidates,
            buttonFingerprint: payload.fingerprint
          }

    const patch: AiSelectorConfig = {
      ...fieldPatch,
      version: 2,
      sourceUrl: storedSourceUrl(view.url),
      sourceHostname: storedHost,
      canonicalHostname: canonicalizeHostname(storedHost) || storedHost,
      ...locatorHealthPatch(existing, payload.field)
    }

    // Checked immediately before the only write. If the request is cancelled
    // while `savePatch` is committing, the saved result below wins: a committed
    // write is never reported as cancelled.
    if (isCancelled()) return cancelled
    const saved = await deps.savePatch(storedHost, patch, payload.field)
    if (!saved) return { status: 'save_failed' }

    deps.broadcastConfigChanged(storedHost)
    return { status: 'saved', hostname: storedHost, field: payload.field }
  }
}

/** A failure summary with no page content, prompt text or raw descriptor. */
function summarizePickFailure(
  hostname: string,
  field: SelectorField,
  bundle: SelectorLocatorBundle,
  reason: string,
  raw: unknown,
  probeState?: string
): SelectorPickFailure {
  const result = isRecord(raw) ? (raw as VerificationResult) : {}
  const has = (value: unknown): value is string => typeof value === 'string' && value.length > 0
  const attempts = verificationAttempts(result)
  // Only structural attributes: never text, aria-label, placeholder or class
  // tokens, which can carry page or prompt content.
  const descriptor = attempts[0]?.descriptor
  const fingerprintTag = has(bundle.fingerprint.tag) ? bundle.fingerprint.tag : ''
  const descriptorTag = isRecord(descriptor) && has(descriptor.tag) ? descriptor.tag : ''
  return {
    hostname,
    field,
    reason,
    tag: bundle.fingerprint.tag,
    identity: {
      role: has(bundle.fingerprint.role),
      type: has(bundle.fingerprint.type),
      dataTestId: has(bundle.fingerprint.dataTestId),
      id: has(bundle.fingerprint.safeId),
      name: has(bundle.fingerprint.name),
      ariaLabel: has(bundle.fingerprint.ariaLabel),
      placeholder: has(bundle.fingerprint.placeholder),
      text: has(bundle.fingerprint.text),
      contentEditable: bundle.fingerprint.contentEditable === true
    },
    verifier: {
      matched: typeof result.matchedSelector === 'string' && result.matchedSelector.length > 0,
      matchedInCandidates:
        typeof result.matchedSelector === 'string' &&
        bundle.candidates.includes(result.matchedSelector.trim()),
      strategy: typeof result.strategy === 'string' ? result.strategy : null,
      attempts: attempts.length,
      ambiguous: result.diagnostics?.[field]?.ambiguous === true,
      probe: probeState ?? null,
      cleanup: readProbeCleanup(raw),
      ...(descriptor
        ? {
            descriptor: {
              tag: has(descriptorTag) ? descriptorTag : null,
              type: isRecord(descriptor) && has(descriptor.type) ? String(descriptor.type) : null,
              role: isRecord(descriptor) && has(descriptor.role) ? String(descriptor.role) : null,
              contentEditable: isRecord(descriptor) && descriptor.contentEditable === true,
              dataTestId: isRecord(descriptor) && has(descriptor.dataTestId),
              id: isRecord(descriptor) && has(descriptor.id),
              name: isRecord(descriptor) && has(descriptor.name),
              tagAgrees: Boolean(
                fingerprintTag && descriptorTag && fingerprintTag === descriptorTag
              )
            }
          }
        : {})
    }
  }
}
