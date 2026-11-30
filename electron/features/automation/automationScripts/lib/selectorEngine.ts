/** @file Improved selector engine – priority‑ordered, SPA‑aware, with soft cache invalidation. */
// Injected into the page, so it cannot import a shared module. This script is
// the runtime source of truth for selector classification and priority.
import {
  NON_SEND_CONTROL_PATTERN,
  SEND_LIKE_PATTERN
} from '../../../../../shared/selectorRepair/identityPatterns.js'
import { fallbackPipeline } from './fallbackPipeline.js'

export const selectorEngine =
  `    /**
     * Selector öncelik tablosu. Yüksek sayı = daha kararlı.
     * İlk eşleşen selector yerine en yüksek öncelikli selector cache'lenir.
     */
    const __SELECTOR_PRIORITY = Object.freeze({
        id: 100,
        dataTestId: 90,
        ariaLabel: 75,
        role: 65,
        name: 60,
        placeholder: 50,
        type: 45,
        contentEditable: 40,
        tagClass: 25,
        tagNth: 10,
        fingerprint: 110,
        fallback: 0
    });

    const __MAX_FALLBACK_ATTEMPTS = 3;
    const __FALLBACK_STEP_TIMEOUT_MS = 500;

    /**
     * SPA navigasyonu için hafif bir dinleyici. location.href'i pushState/replaceState
     * üzerinden değiştiren sayfalar (örn. ChatGPT) için cache invalidation
     * tetikler.
     */
    const __installSpaNavigationProbe = () => {
        if (window.__quizlabSpaProbeInstalled) return;
        window.__quizlabSpaProbeInstalled = true;
        try {
            const originalPush = history.pushState;
            const originalReplace = history.replaceState;
            history.pushState = function () {
                const result = originalPush.apply(this, arguments);
                window.dispatchEvent(new Event('__quizlabSpaNav'));
                return result;
            };
            history.replaceState = function () {
                const result = originalReplace.apply(this, arguments);
                window.dispatchEvent(new Event('__quizlabSpaNav'));
                return result;
            };
            window.addEventListener('popstate', () => {
                window.dispatchEvent(new Event('__quizlabSpaNav'));
            });
        } catch (e) {
            // SPA probe kurulamadıysa cache invalidation yalnızca DOM bazlı olur
        }
    };

    /**
     * SPA navigasyonu algılandığında cache'i "soft" temizler.
     */
    const __softInvalidateAllOnNav = () => {
        try {
            const cache = getAutomationCache();
            cache.elements = {};
            cache.pageUrl = window.location.href;
        } catch (e) {
            // cache boşsa yoksay
        }
    };

    if (typeof window !== 'undefined') {
        __installSpaNavigationProbe();
        // Guarded like the probe itself: every script injection re-evaluates
        // this block, and an unguarded addEventListener with a fresh closure
        // identity could never be removed. That left one listener per send,
        // each fanning out a full cache reset on every pushState.
        if (!window.__quizlabSpaNavListenerInstalled) {
            window.__quizlabSpaNavListenerInstalled = true;
            window.addEventListener('__quizlabSpaNav', __softInvalidateAllOnNav);
        }
    }

    /**
     * Selector string'inin kategorisini tahmin eder.
     * Önceliklendirme için kullanılır.
     *
     * NOT: Her regex ters eğik çizgisi TS template literal'da iki kez
     * escape edilmelidir.
     */
    const __classifySelector = (selector) => {
        const s = String(selector || '').trim();
        if (!s) return 'fallback';
        if (/^#[a-zA-Z][\\w-]*$/.test(s)) return 'id';
        if (/\\[(?:data-testid|data-test-id)\\s*=/.test(s)) return 'dataTestId';
        if (/\\[aria-label\\s*=/.test(s)) return 'ariaLabel';
        if (/\\[role\\s*=/.test(s)) return 'role';
        if (/\\[name\\s*=/.test(s)) return 'name';
        if (/\\[placeholder\\s*=/.test(s)) return 'placeholder';
        if (/\\[type\\s*=/.test(s)) return 'type';
        if (/\\[contenteditable/.test(s)) return 'contentEditable';
        if (/^\\w+\\.[\\w.-]+/.test(s) || /^\\w+\\[class\\*=/.test(s)) return 'tagClass';
        if (/:nth-child\\(/.test(s)) return 'tagNth';
        if (/^fingerprint:/.test(s)) return 'fingerprint';
        return 'fallback';
    };

    const __selectorPriority = (selector) => {
        return __SELECTOR_PRIORITY[__classifySelector(selector)] || 0;
    };

    /**
     * Selector listesini önceliğe göre azalan sırada döner.
     */
    const __sortSelectorsByPriority = (selectors) => {
        const list = uniqueStrings(selectors);
        return list.slice().sort((a, b) => {
            const pa = __selectorPriority(a);
            const pb = __selectorPriority(b);
            if (pa !== pb) return pb - pa;
            return a < b ? -1 : (a > b ? 1 : 0);
        });
    };

    /**
     * \`mustBeInteractive\` beklerken bulunan ama etkileşime hazır olmayan
     * \`stableBlockedExitMs\` parametresi, kapıdan erken çıkmayı sağlar.
     *
     * Arka plan: metin doğrulandıktan sonra gönder butonu "kararlı biçimde
     * disabled" kalmaya devam ederse, sorun bekleme değildir — editörün iç
     * modeli metni almamıştır (DOM'a eklenmiş olabilir). Böyle bir durumda
     * 15 saniyeyi doldurmak yalnızca kullanıcıyı bekletir, sonucu değiştirmez.
     *
     * Varsayılan 0 = kapalıdır; yalnızca submit butonu beklemesi açıkça
     * etkinleştirir. Bu sayede selectorEngine'ın tek başına test harness'leri
     * (\`isReadyForInteraction\` stub'layan) davranış değişimi görmez.
     *
     * Başarısız dönüş artık \`blockedElement\` + \`notReadyReason\` taşır:
     * çağıran taraf "bulunamadı" ile "bulundu ama pasif" ayrımını yapabilir
     * ve kullanıcıya yanlış biçimde "selector'ını yeniden seç" demez.
     */
    const resolveWithFallback = async (lookup, kind, diagnostics, config, timeout = 10000, mustBeInteractive = false, stableBlockedExitMs = 0) => {
        const start = now();
        let attempts = 0;
        let fallbackAttempts = 0;
        let blockedElement = null;
        let blockedReason = null;
        let stableBlockedSince = 0;
        let aborted = false;

        while (now() - start < timeout) {
            if (typeof isAborted === 'function' && isAborted()) {
                aborted = true;
                break;
            }
            attempts += 1;
            const result = queryElementWithPipeline(lookup, kind, diagnostics, config, fallbackAttempts);
            const element = result.element;

            if (element && (!mustBeInteractive || isReadyForInteraction(element))) {
                diagnostics.waitIterations = attempts;
                diagnostics.interactiveRequired = mustBeInteractive;
                diagnostics.durationMs = roundMs(now() - start);
                diagnostics.fallbackAttempts = fallbackAttempts;
                return result;
            }

            if (element) {
                // Bulundu ama etkileşime hazır değil: engeli kaydet.
                blockedElement = element;
                blockedReason = typeof describeNotReady === 'function' ? describeNotReady(element) : 'not_interactive';
                if (stableBlockedExitMs > 0 && typeof isStableBlockedReason === 'function' && isStableBlockedReason(blockedReason)) {
                    if (stableBlockedSince === 0) {
                        stableBlockedSince = now();
                    } else if (now() - stableBlockedSince >= stableBlockedExitMs) {
                        break;
                    }
                } else {
                    stableBlockedSince = 0;
                }
            }

            if (result.element && !result.element.isConnected) {
                invalidateCacheEntry(kind, lookup, diagnostics);
            }

            if (fallbackAttempts < __MAX_FALLBACK_ATTEMPTS) {
                fallbackAttempts += 1;
            }

            await wait(250);
        }

        // ÖLÜ BÖLGE KAPATMA.
        //
        // Döngünün son adımı \`await wait(250)\` olduğu için bütçenin son
        // ~250ms'i HİÇBİR kontrol yapılmadan geçer: \`while (now() - start <
        // timeout)\` koşulu bir sonraki turda \`false\` olur ve o tur hiç
        // çalışmaz. Ölçüm: 1000ms bütçede son başarılı varış 750ms, 2000ms
        // bütçede 1800ms — yani bütçenin %25'i kullanılamaz duruyor.
        //
        // Düzeltme, \`__eventDrivenWait\`'in kendi çıkış deseniyle aynıdır
        // (eventDrivenWait.ts, "timeout'a düştük — son bir kontrol daha"):
        // döngü bittiğinde bir tur daha taranır. Böylece "varış + ~250ms <
        // bütçe" kuralı her bütçede geçerli olur.
        //
        // İptal (abort) ve kararlı-pasiflik erken çıkışlarında tur sayacı
        // ARTIRILMAZ: \`waitIterations\` bir tur sayacıdır ve sayaç tabanlı
        // ölçümler (etkin buton ilk turda bulunmalı) bozulmamalıdır.
        if (!aborted) {
            const finalResult = queryElementWithPipeline(lookup, kind, diagnostics, config, fallbackAttempts);
            const finalElement = finalResult.element;
            if (finalElement) {
                if (!mustBeInteractive || isReadyForInteraction(finalElement)) {
                    attempts += 1;
                    diagnostics.waitIterations = attempts;
                    diagnostics.interactiveRequired = mustBeInteractive;
                    diagnostics.durationMs = roundMs(now() - start);
                    diagnostics.fallbackAttempts = fallbackAttempts;
                    return finalResult;
                }
                blockedElement = finalElement;
                blockedReason = typeof describeNotReady === 'function'
                    ? describeNotReady(finalElement)
                    : 'not_interactive';
            }
        }

        diagnostics.waitIterations = attempts;
        diagnostics.interactiveRequired = mustBeInteractive;
        diagnostics.durationMs = roundMs(now() - start);
        diagnostics.fallbackAttempts = fallbackAttempts;
        return {
            element: null,
            matchedSelector: null,
            strategy: 'none',
            blockedElement: blockedElement,
            notReadyReason: blockedReason
        };
    };

    const __STAGED_SEND_LIKE_PATTERN = ${SEND_LIKE_PATTERN.toString()};
    const __STAGED_NON_SEND_CONTROL_PATTERN = ${NON_SEND_CONTROL_PATTERN.toString()};

    const __stagedHasSignal = (pattern, values) => {
        for (const value of values) {
            if (typeof value === 'string' && pattern.test(value)) return true;
        }
        return false;
    };

    /**
     * Five-way identity verdict for a staged element.
     *
     * This mirrors the canonical compareDescriptorToFingerprint policy in the
     * main process with the same strong/structural/semantic field groups:
     *
     *   strong_match     a stable identity (data-testid/id/name) agrees
     *   semantic_match   the field-specific label/editor identity agrees
     *   strong_conflict  a stable/structural field is present on both sides and differs
     *   insufficient     only generic tag/role/type/class evidence is available
     *   ambiguous        generic evidence agrees while a semantic label disagrees
     *
     * Only the two match verdicts may be used; generic attribute agreement alone
     * is never enough.
     */
    const __stagedFingerprintVerdict = (element, fingerprint, kind) => {
        if (!element || !fingerprint) return 'insufficient';
        const expectedTag = String(fingerprint.tag || '').toLowerCase();
        const actualTag = String(element.tagName || '').toLowerCase();
        if (!expectedTag) return 'insufficient';
        if (!actualTag || actualTag !== expectedTag) return 'strong_conflict';

        const attr = (name) => (element.getAttribute && element.getAttribute(name)) || '';
        const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();

        let strongMatches = 0;
        const strongFields = [
            [fingerprint.dataTestId, attr('data-testid') || attr('data-test-id')],
            [fingerprint.safeId, element.id],
            [fingerprint.name, attr('name')]
        ];
        for (const [expected, actual] of strongFields) {
            const expectedValue = normalize(expected);
            const actualValue = normalize(actual);
            if (!expectedValue || !actualValue) continue;
            if (expectedValue !== actualValue) return 'strong_conflict';
            strongMatches += 1;
        }

        const structuralFields = [
            [fingerprint.role, attr('role')],
            [fingerprint.type, attr('type')]
        ];
        for (const [expected, actual] of structuralFields) {
            const expectedValue = normalize(expected);
            const actualValue = normalize(actual);
            if (!expectedValue || !actualValue) continue;
            if (expectedValue !== actualValue) return 'strong_conflict';
        }

        const isEditable =
            element.isContentEditable === true || attr('contenteditable') === 'true';
        if (fingerprint.contentEditable === true && !isEditable) return 'strong_conflict';

        let semanticMatches = 0;
        let semanticConflicts = 0;
        const compareSemantic = (expected, actual) => {
            const expectedValue = normalize(expected);
            const actualValue = normalize(actual);
            if (!expectedValue || !actualValue) return;
            if (
                expectedValue === actualValue &&
                expectedValue.length >= 2 &&
                expectedValue !== expectedTag
            ) {
                semanticMatches += 1;
            } else if (expectedValue !== actualValue) {
                semanticConflicts += 1;
            }
        };
        if (kind === 'input') {
            compareSemantic(fingerprint.ariaLabel, attr('aria-label'));
            compareSemantic(fingerprint.placeholder, attr('placeholder'));
        } else {
            compareSemantic(fingerprint.ariaLabel, attr('aria-label') || attr('title'));
            compareSemantic(fingerprint.text, element.innerText || element.textContent || '');
        }

        if (kind === 'button') {
            const actualSignals = [
                attr('aria-label'),
                attr('title'),
                attr('data-testid'),
                attr('name'),
                element.innerText || element.textContent || ''
            ];
            const expectedSignals = [
                fingerprint.ariaLabel,
                fingerprint.dataTestId,
                fingerprint.name,
                fingerprint.text,
                ...(Array.isArray(fingerprint.classTokens) ? fingerprint.classTokens : [])
            ];
            const actualIsNonSend = __stagedHasSignal(
                __STAGED_NON_SEND_CONTROL_PATTERN,
                actualSignals
            );
            const actualIsSend = __stagedHasSignal(__STAGED_SEND_LIKE_PATTERN, actualSignals);
            if (actualIsNonSend && !actualIsSend) return 'strong_conflict';
            if (
                semanticMatches === 0 &&
                actualIsSend &&
                __stagedHasSignal(__STAGED_SEND_LIKE_PATTERN, expectedSignals)
            ) {
                semanticMatches += 1;
            }
        }

        // Cross-language editor identity for a composer without a stable id.
        // It only applies when no semantic label disagreed: two compatible
        // editor shells are not proof when one of them says something else.
        if (
            kind === 'input' &&
            strongMatches === 0 &&
            semanticMatches === 0 &&
            semanticConflicts === 0
        ) {
            const sharedClasses = Array.isArray(fingerprint.classTokens)
                ? fingerprint.classTokens.some((token) => element.classList && element.classList.contains(token))
                : false;
            const bothTextbox =
                normalize(attr('role')) === 'textbox' && normalize(fingerprint.role) === 'textbox';
            const bothEditable = fingerprint.contentEditable === true && isEditable;
            if (
                (bothEditable && bothTextbox && sharedClasses) ||
                (actualTag === 'textarea' && sharedClasses)
            ) {
                semanticMatches += 1;
            }
        }

        if (strongMatches > 0) return 'strong_match';
        if (semanticMatches > 0) return 'semantic_match';
        if (semanticConflicts > 0) return 'ambiguous';
        return 'insufficient';
    };

    const __stagedVerdictAccepted = (verdict) =>
        verdict === 'strong_match' || verdict === 'semantic_match';
    const __stagedVerdictRank = (verdict) =>
        verdict === 'strong_match' ? 2 : verdict === 'semantic_match' ? 1 : 0;

    const queryElementWithPipeline = (lookup, kind, diagnostics, config, fallbackDepth = 0) => {
        const cached = getCachedElement(kind, lookup, diagnostics);
        if (cached) {
            return cached;
        }

        const selectors = __sortSelectorsByPriority(lookup && lookup.selectors);
        const primaryFingerprint = lookup && lookup.fingerprint;
        const hasExplicitPrimary = Boolean(
            lookup && Object.prototype.hasOwnProperty.call(lookup, 'primary')
        );
        const savedPrimary = hasExplicitPrimary
            ? (typeof lookup.primary === 'string' && lookup.primary ? lookup.primary : null)
            : (lookup && Array.isArray(lookup.selectors) ? lookup.selectors[0] : null);
        const primarySelectors = new Set(
            Array.isArray(lookup && lookup.primarySelectors)
                ? lookup.primarySelectors.filter((selector) => typeof selector === 'string')
                : savedPrimary
                  ? [savedPrimary]
                  : []
        );
        const stagedSelectors = new Set();
        if (lookup && Array.isArray(lookup.repairSelectors)) {
            for (const selector of lookup.repairSelectors) {
                if (typeof selector === 'string' && selector) stagedSelectors.add(selector);
            }
        }
        if (lookup && typeof lookup.repairSelector === 'string' && lookup.repairSelector) {
            stagedSelectors.add(lookup.repairSelector);
        }
        const stagedFingerprint =
            lookup && (lookup.repairFingerprint || (!savedPrimary ? lookup.fingerprint : null));
        // One selector can appear in both lists: same CSS, new identity. Both
        // trust contexts are evaluated with their own fingerprint.
        const isStagedSelector = (selector) => stagedSelectors.has(selector);
        const isPrimarySelector = (selector) =>
            selector === savedPrimary || primarySelectors.has(selector);
        // Staged selectors are bounded; a manual pick can sort after a
        // high-priority primary, so it still has to be visited.
        const pendingStaged = new Set(stagedSelectors);
        let primaryLocked = false;

        let best = null;
        let bestPriority = -1;
        const stagedByElement = new Map();

        for (const selector of selectors) {
            // Primary locked and every staged selector seen: nothing can change.
            if (primaryLocked && pendingStaged.size === 0) break;

            const staged = isStagedSelector(selector);
            const primary = !staged || isPrimarySelector(selector);
            if (staged) pendingStaged.delete(selector);

            if (primary && !primaryLocked) {
                const matched = findUniqueSelectorMatch(selector, primaryFingerprint);
                if (matched.element) {
                    let accepted = true;
                    if (primaryFingerprint) {
                        const primaryVerdict = __stagedFingerprintVerdict(
                            matched.element,
                            primaryFingerprint,
                            kind
                        );
                        // A saved primary or one of its fallback candidates that
                        // resolves to an element with a contradictory stable
                        // identity is no longer healthy; let a staged candidate
                        // (or the normal fallback pipeline) take over.
                        if (primaryVerdict === 'strong_conflict') accepted = false;
                    }
                    if (accepted) {
                        const p = __selectorPriority(selector);
                        if (!best || p > bestPriority) {
                            best = Object.assign({ priority: p, selector: selector }, matched);
                            bestPriority = p;
                        }
                        if (p >= __SELECTOR_PRIORITY.id) {
                            primaryLocked = true;
                            // A shared selector still needs its staged pass.
                            if (pendingStaged.size === 0 && !staged) break;
                        }
                    }
                }
            }

            if (staged && stagedFingerprint) {
                const matched = findUniqueSelectorMatch(selector, stagedFingerprint);
                if (!matched.element) continue;
                const verdict = __stagedFingerprintVerdict(
                    matched.element,
                    stagedFingerprint,
                    kind
                );
                if (!__stagedVerdictAccepted(verdict)) continue;
                const candidate = {
                    element: matched.element,
                    matchedSelector: matched.matchedSelector || selector,
                    selector,
                    priority: __selectorPriority(selector),
                    verdict
                };
                const previous = stagedByElement.get(matched.element);
                if (
                    !previous ||
                    __stagedVerdictRank(candidate.verdict) > __stagedVerdictRank(previous.verdict) ||
                    (__stagedVerdictRank(candidate.verdict) === __stagedVerdictRank(previous.verdict) &&
                        candidate.priority > previous.priority)
                ) {
                    stagedByElement.set(matched.element, candidate);
                }
            }
        }

        // Staged alternatives must agree on one element. Two distinct strong or
        // semantic matches are ambiguous; fail safe instead of array order.
        const stagedMatches = Array.from(stagedByElement.values());
        const strongStaged = stagedMatches.filter(
            (candidate) => candidate.verdict === 'strong_match'
        );
        const semanticStaged = stagedMatches.filter(
            (candidate) => candidate.verdict === 'semantic_match'
        );
        let chosenStaged = null;
        if (strongStaged.length === 1) chosenStaged = strongStaged[0];
        else if (strongStaged.length === 0 && semanticStaged.length === 1) {
            chosenStaged = semanticStaged[0];
        }

        // The same *selector* evaluated under both trust contexts describes one
        // node; keep the healthy primary so the shared string does not turn the
        // common path into a recovery. A different manual selector for the same
        // element is an explicit user preference and keeps its own policy below.
        if (
            chosenStaged &&
            best &&
            chosenStaged.element === best.element &&
            chosenStaged.selector === best.selector
        ) {
            chosenStaged = null;
        }

        if (chosenStaged) {
            let useStaged = !best;
            if (!useStaged && lookup && lookup.repairManual === true) {
                // An explicit manual pick may be preferred, but only when it has
                // at least as much identity evidence as the primary. Automatic
                // staged candidates never take this path.
                const primaryVerdict =
                    best.selector === savedPrimary && primaryFingerprint
                        ? __stagedFingerprintVerdict(best.element, primaryFingerprint, kind)
                        : 'insufficient';
                useStaged =
                    chosenStaged.verdict === 'strong_match' ||
                    primaryVerdict !== 'strong_match';
            }
            if (useStaged) {
                best = {
                    element: chosenStaged.element,
                    matchedSelector: chosenStaged.matchedSelector,
                    strategy: 'candidate',
                    selector: chosenStaged.selector,
                    priority: chosenStaged.priority
                };
                bestPriority = chosenStaged.priority;
            }
        }

        if (best && best.element) {
            // A non-primary entry of the candidate list only counts as a
            // *recovery* when the saved primary genuinely stopped matching.
            // Priority ordering can legitimately prefer another candidate (and
            // reporting that as a recovery would be noise), so the primary is
            // probed before relabelling. The probe only runs when a non-primary
            // selector won, so the common fast path stays untouched.
            if (
                best.strategy !== 'candidate' &&
                savedPrimary &&
                best.selector &&
                best.selector !== savedPrimary
            ) {
                const primaryMatch = findUniqueSelectorMatch(savedPrimary, primaryFingerprint);
                if (!primaryMatch.element) {
                    best.strategy = 'candidate';
                }
            }
            diagnostics.strategy = best.strategy;
            diagnostics.matchedSelector = best.matchedSelector;
            // Self-healing: annotate the resolution so the renderer can learn
            // from it. __annotateSelectorResolution short-circuits for
            // direct/primary hits, so the fast path stays free.
            const evidence = __annotateSelectorResolution(diagnostics, kind, best, config);
            cacheElement(kind, lookup, best.matchedSelector, best.element, evidence);
            return best;
        }

        // Only a real staged candidate contributes its own fallback identity.
        // When no primary selector exists, the staged fingerprint falls back to
        // the config's primary fingerprint; that is primary evidence, not a
        // staged identity the selector scan already refused.
        const hasStagedIdentity = Boolean(
            !savedPrimary &&
            lookup &&
            lookup.repairFingerprint &&
            (lookup.repairSelector ||
                (Array.isArray(lookup.repairSelectors) && lookup.repairSelectors.length > 0))
        );
        const usesStagedFingerprint = hasStagedIdentity;
        const fallbackFingerprint = savedPrimary
            ? primaryFingerprint
            : stagedFingerprint || primaryFingerprint;
        const fingerprintMatch = findElementByFingerprint(fallbackFingerprint);
        // The selector scan rejected this identity as a strong conflict. The
        // fallback must not revive it: a unique data-testid selector does not
        // check role/type/contentEditable itself. Staged identities need a
        // positive match; legacy generic primary fingerprints stay usable.
        const fingerprintVerdict =
            fingerprintMatch && fingerprintMatch.element && fallbackFingerprint
                ? __stagedFingerprintVerdict(
                      fingerprintMatch.element,
                      fallbackFingerprint,
                      kind
                  )
                : null;
        const fingerprintRejected = Boolean(
            fingerprintMatch &&
            fingerprintMatch.element &&
            (usesStagedFingerprint
                ? !__stagedVerdictAccepted(fingerprintVerdict)
                : fingerprintVerdict === 'strong_conflict')
        );
        if (fingerprintMatch && fingerprintMatch.element && !fingerprintRejected) {
            diagnostics.strategy = 'fingerprint';
            diagnostics.matchedSelector = fingerprintMatch.matchedSelector;
            const fingerprintEvidence = __annotateSelectorResolution(
                diagnostics,
                kind,
                fingerprintMatch,
                config
            );
            cacheElement(
                kind,
                lookup,
                fingerprintMatch.matchedSelector,
                fingerprintMatch.element,
                fingerprintEvidence
            );
            return fingerprintMatch;
        }

        // NOTE: no "give up on the fallback pipeline" guard here. The depth
        // argument is a strategy cursor, not an attempt budget: it saturates at
        // __MAX_FALLBACK_ATTEMPTS, which is the index that makes
        // runFallbackPipeline walk the whole strategy list (it bounds itself
        // with i <= depth && i < strategies.length). An earlier
        // "fallbackDepth >= __MAX_FALLBACK_ATTEMPTS" bail-out both disabled
        // recovery for the remaining ~9s of the 10s window and made the
        // last-resort heuristic unreachable, because depth never exceeded the
        // cap.
        const fallbackResult = runFallbackPipeline(kind, config, diagnostics, fallbackDepth);
        if (fallbackResult && fallbackResult.element) {
            // Target integrity: a recovery whose two best candidates scored
            // too close cannot identify the picked element — acting on it
            // would operate on an arbitrary twin (wrong composer, wrong send
            // button). Fail safe instead: the error classifier turns this
            // into a re-pick requirement, and a fresh pick mints a new
            // localPath that disambiguates. Unambiguous recoveries (a lone
            // candidate reports its full score as the gap) are unaffected, so
            // single-composer drift recovery keeps working in every mode.
            const minGap = (typeof REPAIR_MIN_AUTO_REPAIR_SCORE_GAP === 'number')
                ? REPAIR_MIN_AUTO_REPAIR_SCORE_GAP
                : 15;
            if (typeof fallbackResult.scoreGap === 'number' && fallbackResult.scoreGap < minGap) {
                diagnostics.strategy = 'none';
                diagnostics.matchedSelector = null;
                diagnostics.ambiguous = true;
                diagnostics.repairEligible = false;
                diagnostics.repairReason = 'ambiguous_candidates';
                return { element: null, matchedSelector: null, strategy: 'none' };
            }
            diagnostics.strategy = fallbackResult.strategy;
            diagnostics.matchedSelector = fallbackResult.matchedSelector;
            const fallbackEvidence = __annotateSelectorResolution(
                diagnostics,
                kind,
                fallbackResult,
                config
            );
            cacheElement(
                kind,
                lookup,
                fallbackResult.matchedSelector,
                fallbackResult.element,
                fallbackEvidence
            );
            return fallbackResult;
        }

        return { element: null, matchedSelector: null, strategy: 'none' };
    };

` +
  fallbackPipeline +
  `\n`
