/**
 * The retrying resolve loop of the injected selector engine.
 *
 * Lives in its own module because the surrounding script is injected into the
 * page, so it cannot import a shared module: everything it calls
 * (`queryElementWithPipeline`, `now`, `wait`, `isAborted`, …) is declared by the
 * other fragments the runtime concatenates around it.
 */
export const resolveWithFallbackRuntime = `    /**
     * \`shouldBeInteractive\` beklerken bulunan ama etkileşime hazır olmayan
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
    const resolveWithFallback = async (lookup, kind, diagnostics, config, timeout = 10000, shouldBeInteractive = false, stableBlockedExitMs = 0) => {
        const start = now();
        let attempts = 0;
        let fallbackAttempts = 0;
        let blockedElement = null;
        let blockedReason = null;
        let stableBlockedSince = 0;
        let hasAborted = false;

        while (now() - start < timeout) {
            if (typeof isAborted === 'function' && isAborted()) {
                hasAborted = true;
                break;
            }
            attempts += 1;
            const result = queryElementWithPipeline(lookup, kind, diagnostics, config, fallbackAttempts);
            const element = result.element;

            if (element && (!shouldBeInteractive || isReadyForInteraction(element))) {
                diagnostics.waitIterations = attempts;
                diagnostics.interactiveRequired = shouldBeInteractive;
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
        if (!hasAborted) {
            const finalResult = queryElementWithPipeline(lookup, kind, diagnostics, config, fallbackAttempts);
            const finalElement = finalResult.element;
            if (finalElement) {
                if (!shouldBeInteractive || isReadyForInteraction(finalElement)) {
                    attempts += 1;
                    diagnostics.waitIterations = attempts;
                    diagnostics.interactiveRequired = shouldBeInteractive;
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
        diagnostics.interactiveRequired = shouldBeInteractive;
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
`
