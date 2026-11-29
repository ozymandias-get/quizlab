/**
 * Automatic composer discovery inside the page that renders it.
 *
 * Two modes:
 *
 *   - `static` reads the DOM and returns the semantic + pair verdict. It never
 *     writes to the page. Automatic discovery only uses this mode.
 *   - `differential` runs only on an already verified, still-empty composer. It
 *     writes one temporary character, observes a bounded region with a
 *     MutationObserver, re-runs the same discovery, and removes exactly the
 *     character it wrote. A failed cleanup is reported as such and the caller
 *     must refuse the automatic result. Automatic discovery does not invoke it:
 *     a pre-existing page observer can read or act on the character, so this
 *     mode is retained for controlled fixtures/diagnostics, not third-party
 *     sites.
 *
 * Hard rules encoded here (and asserted in the tests):
 *   - never submit, never press Enter, never click the send control;
 *   - never clear a draft, never overwrite an external edit, never steal focus;
 *   - stop on navigation, abort, detachment or any user interaction;
 *   - never observe outside the composer region.
 */
import type { AutomationConfig, AutomationElementFingerprint } from '@shared-core/types'

import { buildInjectedDiscoveryHelpers } from '../../lib/injectedPickerDom.js'
import { serializeAutomationConfig } from '../../scripts/config.js'
import { composerProbeWriteHelpers } from '../lib/composerProbeRuntime.js'
import { createScriptPreamble } from '../preamble.js'

interface DiscoverComposerInput {
  mode?: 'static' | 'differential'
  /** Verified composer candidates, used only in differential mode. */
  composerSelectors?: string[]
  composerFingerprint?: AutomationElementFingerprint | null
  /** Bounded observation window; clamped to 200..3000ms. */
  probeWindowMs?: number
}

const DISCOVERY_PROBE_DEFAULT_MS = 1200

function clampProbeWindow(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DISCOVERY_PROBE_DEFAULT_MS
  return Math.min(3000, Math.max(200, Math.round(value)))
}

export function generateDiscoverComposerScript(input: DiscoverComposerInput = {}): string {
  const mode = input.mode === 'differential' ? 'differential' : 'static'
  const composerSelectors = Array.isArray(input.composerSelectors)
    ? input.composerSelectors
        .map((selector) => selector.trim())
        .filter((selector) => selector.length > 0)
    : []
  const probeWindowMs = clampProbeWindow(input.probeWindowMs)
  const config: AutomationConfig = {
    version: 2,
    submitMode: 'mixed',
    input: composerSelectors[0] ?? null,
    inputCandidates: composerSelectors.length > 0 ? composerSelectors : null,
    inputFingerprint: input.composerFingerprint ?? null,
    button: null,
    buttonCandidates: null,
    buttonFingerprint: null
  }
  const serialized = serializeAutomationConfig(config)
  const discoveryHelpers = buildInjectedDiscoveryHelpers()

  const body =
    mode === 'static'
      ? `
            const discovered = discoveryDiscoverComposerPair();
            const result = discovered.result;
            result.stage = result.button ? 'pair' : 'semantic';
            result.href = String(location.href || '');
            return result;
`
      : `
            const probeWindowMs = ${probeWindowMs};
            const startHref = String(location.href || '');
            const probeText = '.';

            /**
             * Resolves the composer the caller already verified. Only the exact
             * identity traits the pick carried are accepted, so a second empty
             * editor on the page can never be written into.
             */
            const resolveVerifiedComposer = () => {
                const fp = config.input && config.input.fingerprint;
                const expectedTag = String((fp && fp.tag) || '').toLowerCase();
                const expectedRole = String((fp && fp.role) || '').toLowerCase();
                const expectedAria = String((fp && fp.ariaLabel) || '');
                const expectedEditable = Boolean(fp && fp.contentEditable === true);
                const accept = (element) => {
                    if (!element || !element.isConnected) return null;
                    const tag = (element.tagName || '').toLowerCase();
                    if (element.disabled === true || element.readOnly === true) return null;
                    if (element.getAttribute('aria-disabled') === 'true') return null;
                    try { if (element.closest('[inert]')) return null; } catch (_) { return null; }
                    const editable = element.isContentEditable === true
                        || element.getAttribute('contenteditable') === 'true';
                    const isEntry = tag === 'textarea' || tag === 'input' || editable;
                    if (!isEntry) return null;
                    if (expectedTag && tag !== expectedTag) return null;
                    if (expectedEditable && !editable) return null;
                    if (expectedRole) {
                        const role = (element.getAttribute('role') || '').toLowerCase();
                        if (role && role !== expectedRole) return null;
                    }
                    if (expectedAria) {
                        const aria = element.getAttribute('aria-label') || '';
                        if (aria && aria !== expectedAria) return null;
                    }
                    return element;
                };
                const selectors = Array.isArray(config.input.selectors) ? config.input.selectors : [];
                for (const selector of selectors) {
                    try {
                        const match = findUniqueSelectorMatch(selector, config.input.fingerprint);
                        const accepted = accept(match && match.element);
                        if (accepted) return accepted;
                    } catch (_) {}
                }
                return null;
            };

            const composerEl = resolveVerifiedComposer();
            if (!composerEl) {
                const stat = discoveryDiscoverComposerPair().result;
                stat.stage = 'differential';
                stat.href = String(location.href || '');
                stat.differential = {
                    phase: 'probe_skipped',
                    skipReason: 'composer_not_found',
                    mutationCount: 0,
                    appearedControls: 0,
                    disappearedControls: 0,
                    enabledControls: 0,
                    disabledControls: 0,
                    cleanedUp: false,
                    navigated: false
                };
                return stat;
            }

            const skipDifferential = (reason, discovered) => {
                const stat = (discovered || discoveryDiscoverComposerPair()).result;
                stat.stage = 'differential';
                stat.href = String(location.href || '');
                stat.differential = {
                    phase: 'probe_skipped',
                    skipReason: reason,
                    mutationCount: 0,
                    appearedControls: 0,
                    disappearedControls: 0,
                    enabledControls: 0,
                    disabledControls: 0,
                    cleanedUp: false,
                    navigated: false
                };
                return stat;
            };

            if (typeof isAborted === 'function' && isAborted()) {
                const stat = skipDifferential('navigated', null);
                stat.cancelled = true;
                return stat;
            }
            // The probe writes into the composer, so the user must not be
            // actively typing, composing or clicking inside it. A focused empty
            // composer still counts as an active surface.
            const active = discoveryDeepActiveElement();
            if (active && (active === composerEl || composerEl.contains(active))) {
                return skipDifferential('user_interacting', null);
            }
            if (!discoveryComposerIsProbeable(composerEl)) {
                return skipDifferential('user_interacting', null);
            }
            if (!probeSurfaceIsSafe(composerEl)) {
                return skipDifferential('site_unsafe', null);
            }
            if (!discoveryComposerIsEmpty(composerEl)) {
                return skipDifferential('composer_not_empty', null);
            }

            const composerRegion = discoveryFindComposerContainer(composerEl) || composerEl.parentElement || composerEl;
            const beforeSnapshot = discoverySnapshotRegion(composerRegion);
            const prevActive = document.activeElement;
            let mutationCount = 0;
            let externalEdit = false;
            let userInterference = false;
            let navigated = false;
            let userSendAttempt = false;
            let ownWrite = false;

            const sentinelKeyOf = (element) => {
                if (!element) return null;
                return discoverySnapshotKey({
                    tag: (element.tagName || '').toLowerCase(),
                    role: element.getAttribute('role') || '',
                    type: element.getAttribute('type') || '',
                    testId: element.getAttribute('data-testid') || '',
                    ariaLabel: element.getAttribute('aria-label') || '',
                    title: element.getAttribute('title') || '',
                    composerSubmit: element.hasAttribute('data-composer-submit')
                });
            };

            const regionObserver = MutationObserver
                ? new MutationObserver((records) => {
                    mutationCount += records.length;
                    if (mutationCount >= DISCOVERY_PROBE_MAX_MUTATIONS) {
                        mutationCount = DISCOVERY_PROBE_MAX_MUTATIONS;
                        try { regionObserver.disconnect(); } catch (_) {}
                    }
                  })
                : null;
            try {
                if (regionObserver) {
                    regionObserver.observe(composerRegion, {
                        childList: true,
                        subtree: true,
                        attributes: true,
                        attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'style', 'class']
                    });
                }
            } catch (_) {}

            const onExternalEdit = (event) => {
                if (ownWrite) return;
                try {
                    const target = event.target;
                    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
                    if (path.includes(composerEl) || (target && composerEl.contains(target))) {
                        externalEdit = true;
                    }
                } catch (_) {}
            };
            const onUserInteraction = (event) => {
                if (ownWrite) return;
                try {
                    const target = event.target;
                    if (target === composerEl || composerEl.contains(target)) userInterference = true;
                } catch (_) {}
            };
            // The probe text is in the user's composer for the whole window. A
            // real send (Enter or a send-control click) would submit that dot, so
            // the narrow actions that submit are cancelled for the duration of
            // the probe and the observation is abandoned. This is not a page-wide
            // interceptor: only submit keys inside this composer and send-like
            // controls in its region are affected, and only while the probe owns
            // the character.
            const guardSubmitKey = (event) => {
                if (ownWrite) return;
                if (event.key !== 'Enter' || event.isComposing) return;
                // Shift+Enter is a newline. Ctrl/Meta+Enter are send shortcuts on
                // several sites, so they are cancelled too while the probe owns
                // the composer.
                if (event.shiftKey || event.altKey) return;
                let inside = false;
                try {
                    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
                    inside = path.includes(composerEl) || (event.target && composerEl.contains(event.target));
                } catch (_) {}
                if (!inside) return;
                userSendAttempt = true;
                userInterference = true;
                event.preventDefault();
                event.stopPropagation();
            };
            const guardSendClick = (event) => {
                if (ownWrite) return;
                const control = probeControlFromEvent(event);
                if (!control) return;
                if (!probeEventInsideRegion(event, composerRegion)) return;
                if (!isProbeSendControl(control, composerRegion, true)) return;
                userSendAttempt = true;
                userInterference = true;
                event.preventDefault();
                event.stopPropagation();
            };
            const guardFormSubmit = (event) => {
                if (ownWrite) return;
                const form = event.target;
                let submitsComposer = false;
                try {
                    submitsComposer = Boolean(
                        form && typeof form.contains === 'function' && form.contains(composerEl)
                    );
                } catch (_) {}
                if (!submitsComposer) return;
                userSendAttempt = true;
                userInterference = true;
                event.preventDefault();
                event.stopPropagation();
            };
            const editEvents = ['beforeinput', 'input', 'paste', 'drop', 'compositionstart'];
            for (const type of editEvents) {
                document.addEventListener(type, onExternalEdit, true);
            }
            document.addEventListener('pointerdown', onUserInteraction, true);
            document.addEventListener('keydown', onUserInteraction, true);
            document.addEventListener('keydown', guardSubmitKey, true);
            document.addEventListener('click', guardSendClick, true);
            document.addEventListener('submit', guardFormSubmit, true);

            let cleanup = 'not_started';
            let during = null;
            let afterSnapshot = beforeSnapshot;
            try {
                ownWrite = true;
                writeProbeText(composerEl, probeText, true);
                ownWrite = false;
                if (!composerEl.isConnected) throw new Error('composer_detached');

                const deadline = Date.now() + probeWindowMs;
                while (Date.now() < deadline) {
                    if (externalEdit || userInterference) break;
                    if (String(location.href || '') !== startHref) {
                        navigated = true;
                        break;
                    }
                    if (typeof isAborted === 'function' && isAborted()) {
                        navigated = true;
                        break;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 100));
                }
                // Discovery, scoring, fingerprint and pair evidence are taken
                // while the probe text is still in the composer. Sites that remove
                // the send control as soon as the box is empty only expose it in
                // this state, so a post-cleanup discovery would see nothing.
                during = discoveryDiscoverComposerPair();
                afterSnapshot = discoverySnapshotRegion(composerRegion);
            } catch (_) {
                during = null;
                afterSnapshot = beforeSnapshot;
            } finally {
                for (const type of editEvents) {
                    document.removeEventListener(type, onExternalEdit, true);
                }
                document.removeEventListener('pointerdown', onUserInteraction, true);
                document.removeEventListener('keydown', onUserInteraction, true);
                document.removeEventListener('keydown', guardSubmitKey, true);
                document.removeEventListener('click', guardSendClick, true);
                document.removeEventListener('submit', guardFormSubmit, true);
                if (regionObserver) {
                    try { regionObserver.disconnect(); } catch (_) {}
                }
                try {
                    if (!composerEl.isConnected) {
                        cleanup = 'element_replaced';
                    } else if (externalEdit) {
                        // The user edited while the probe was running. Ownership of
                        // the probe character can no longer be proven: the edit may
                        // have deleted it, replaced the whole text or typed the same
                        // character. Never delete user content; leave the composer
                        // exactly as the user left it and report the failed cleanup.
                        cleanup = 'left_external_edit';
                    } else if (
                        normalizeComposerText(composerEl) !== probeText ||
                        hasMeaningfulComposerContent(composerEl)
                    ) {
                        cleanup = 'content_changed';
                    } else {
                        ownWrite = true;
                        writeProbeText(composerEl, '', false);
                        ownWrite = false;
                        const cleared =
                            normalizeComposerText(composerEl) === '' &&
                            !hasMeaningfulComposerContent(composerEl);
                        cleanup = cleared
                            ? userInterference
                                ? 'cleared_after_interaction'
                                : navigated
                                    ? 'navigated_cleared'
                                    : 'cleared'
                            : 'failed';
                    }
                } catch (_) {
                    cleanup = 'failed';
                }
                try {
                    if (
                        prevActive &&
                        prevActive !== composerEl &&
                        document.activeElement === composerEl
                    ) {
                        if (typeof composerEl.blur === 'function') composerEl.blur();
                        if (typeof prevActive.focus === 'function') prevActive.focus();
                    }
                } catch (_) {}
            }

            const diff = discoveryDiffRegion(beforeSnapshot, afterSnapshot);
            const captured = during && during.result ? during.result : null;
            // Tie the differential change to the control that was actually
            // chosen, not merely to "some control appeared".
            let selectedControlAppeared = false;
            if (captured && captured.button && during && during.buttonElement) {
                const key = sentinelKeyOf(during.buttonElement);
                if (key) {
                    const beforeRecord = beforeSnapshot.find((record) => discoverySnapshotKey(record) === key);
                    const afterRecord = afterSnapshot.find((record) => discoverySnapshotKey(record) === key);
                    selectedControlAppeared = Boolean(
                        afterRecord &&
                        (!beforeRecord || (beforeRecord.disabled === true && afterRecord.disabled === false))
                    );
                }
            }
            const safe =
                cleanup === 'cleared' &&
                !navigated &&
                !userSendAttempt &&
                !userInterference &&
                selectedControlAppeared;
            const stat = captured || {
                stage: 'differential',
                href: String(location.href || ''),
                cancelled: false,
                input: null,
                button: null,
                inputEvidence: null,
                buttonEvidence: null,
                pairEvidence: null
            };
            // Cleanup is the precondition for saving anything. Without a
            // confirmed clear the button observed during the probe may have
            // belonged to a state that no longer exists, so it is withheld.
            if (!safe) {
                stat.button = null;
                stat.buttonEvidence = null;
                stat.pairEvidence = null;
            }
            stat.stage = 'differential';
            stat.href = String(location.href || '');
            stat.cancelled = navigated || userInterference;
            stat.differential = {
                phase: 'probe_ran',
                skipReason: navigated
                    ? 'navigated'
                    : userInterference
                        ? 'user_interacting'
                        : cleanup === 'cleared'
                            ? null
                            : 'timeout',
                mutationCount: mutationCount,
                appearedControls: diff.appearedControls,
                disappearedControls: diff.disappearedControls,
                enabledControls: diff.enabledControls,
                disabledControls: diff.disabledControls,
                cleanedUp: cleanup === 'cleared',
                navigated: navigated,
                selectedControlAppeared: selectedControlAppeared
            };
            stat.probeCleanup = cleanup;
            return stat;
`

  return `
    ${createScriptPreamble('validate', serialized, true)}
        try {
            ${discoveryHelpers}
            ${composerProbeWriteHelpers}
            ${body}
        } catch (error) {
            return {
                stage: '${mode}',
                href: String(location.href || ''),
                cancelled: false,
                input: null,
                button: null,
                inputEvidence: null,
                buttonEvidence: null,
                pairEvidence: null,
                differential: null,
                behavioral: null,
                error: error instanceof Error ? error.message : 'discovery_failed'
            };
        }
    })();
    `
}
