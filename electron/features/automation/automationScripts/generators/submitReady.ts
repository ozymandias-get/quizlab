import type { AutomationConfig } from '@shared-core/types'

import { serializeAutomationConfig } from '../../scripts/config.js'
import { createScriptPreamble, normalizeMs } from '../preamble.js'

/**
 * Wait-for-submit-ready script
 * Önceki tasarım: 250ms sabit polling + MutationObserver (yalnızca "is settled" takibi)
 * Yeni tasarım:     event-driven wait (MutationObserver → microtask wake)
 *
 * Eski sürümde iki kritik sorun vardı:
 *   1. Polling aralığı (250ms) — yükleme sırasında tetiklenen buton 250ms
 *      gecikmeyle fark ediliyordu. Üstelik bazı siteler (örn. ChatGPT) buton
 *      görünür kıldıktan sonra yarım saniye içinde "stale" hâle getirip tekrar
 *      enable ediyor; polling bu salınımı kaçırıyordu.
 *   2. Progress bar / spinner mutation'ları settleMs eşiğini aşmayı imkânsız
 *      kılıyordu.
 *
 * Yeni sürüm (`__eventDrivenWait`):
 *   - Her mutasyon olduğunda uyanır, kontrol eder; eşik sağlandıysa döner.
 *   - 50ms'lik "idle wait" ile timeoutMs'i aşmadan uyur.
 *   - Tüm mutasyonlar observer tarafından yutulduğu için CPU kullanımı minimal.
 */
const generateWaitForSubmitReadyScript = (
  config: AutomationConfig,
  options: { timeoutMs?: number; settleMs?: number; minimumWaitMs?: number } = {}
): string => {
  const serialized = serializeAutomationConfig(config)
  const timeoutMs = normalizeMs(options.timeoutMs, 15000, 1)
  const settleMs = normalizeMs(options.settleMs, 1200, 0)
  const minimumWaitMs = normalizeMs(options.minimumWaitMs, 1000, 0)
  // Sözleşme: `timeoutMs` **element çözümlendikten sonraki** hazır-olma
  // bütçesidir. Input/button keşfi kendi 10 sn'lik keşif bütçesini kullanır;
  // yavaş görsel yüklemelerinde butonun geç oluşması bu ayrım sayesinde
  // desteklenir. Toplam süreyi tek bir deadline'a sıkıştırmak, geç oluşan
  // gerçek gönder düğmelerini kaçırırdı. Keşif süresi `elementLookupMs`
  // olarak ayrıca raporlanır.
  const elementLookupTimeoutMs = 10000

  return `
    ${createScriptPreamble('submit_ready', serialized, true)}
        try {
            const isButtonConfigured = config.submitMode !== 'enter_key' && hasLookup(config.button);
            if (isButtonConfigured && diagnostics.button) {
                diagnostics.button.interactiveRequired = true;
            } else {
                diagnostics.input.interactiveRequired = true;
            }
            const lookupStartedAt = now();
            const inputResult = await waitForElement(config.input, 'input', diagnostics.input, config, ${elementLookupTimeoutMs}, false);
            const inputElement = inputResult.element;

            if (!inputElement) {
                diagnostics.elementLookupMs = roundMs(now() - lookupStartedAt);
                const error = resolveLookupError(config.input, 'input_not_found', config.health);
                return {
                    success: false,
                    action: 'submit_ready',
                    mode: config.submitMode,
                    error,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
                };
            }

            const buttonResult = isButtonConfigured
                ? await waitForElement(config.button, 'button', diagnostics.button, config, ${elementLookupTimeoutMs}, false)
                : { element: null };
            diagnostics.elementLookupMs = roundMs(now() - lookupStartedAt);
            const buttonElement = buttonResult.element;

            if (isButtonConfigured && !buttonElement) {
                const error = resolveLookupError(config.button, 'button_not_found', config.health);
                return {
                    success: false,
                    action: 'submit_ready',
                    mode: config.submitMode,
                    error,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
                };
            }

            const root = getComposerRoot(inputElement, buttonElement);
            const waitStartedAt = now();

            // Event-driven wait: polling yok, observer microtask uyandırması
            const result = await __eventDrivenWait({
                root: root,
                timeoutMs: ${timeoutMs},
                settleMs: ${settleMs},
                minimumWaitMs: ${minimumWaitMs},
                check: () => {
                    const targetLookup = isButtonConfigured ? config.button : config.input;
                    const targetKind = isButtonConfigured ? 'button' : 'input';
                    const targetResult = findElement(targetLookup, targetKind,
                        isButtonConfigured ? diagnostics.button : diagnostics.input, config);
                    const targetElement = targetResult.element;
                    return (targetElement && isReadyForInteraction(targetElement))
                        ? { targetElement, targetResult }
                        : null;
                }
            });

            if (result.result) {
                diagnostics.submitMs = result.totalMs;
                return {
                    success: true,
                    action: 'submit_ready',
                    mode: config.submitMode,
                    firstReadyAtMs: result.firstReadyAtMs,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt)
                };
            }

            // Timeout — son durumu raporla
            const targetLookup = isButtonConfigured ? config.button : config.input;
            const targetKind = isButtonConfigured ? 'button' : 'input';
            const targetDiagnostics = isButtonConfigured ? diagnostics.button : diagnostics.input;
            const targetResult = findElement(targetLookup, targetKind, targetDiagnostics, config);
            const error = targetResult.element
                ? 'submit_not_ready'
                : resolveLookupError(targetLookup, isButtonConfigured ? 'button_not_found' : 'input_not_found', config.health);

            // Neden hazır olmadı? Sadece "submit_not_ready" demek, butonun
            // disabled mı yoksa görünmez mi olduğunu ayırt etmeye yetmiyor.
            const notReadyReason = targetResult.element
                ? describeNotReady(targetResult.element)
                : 'element_missing';

            diagnostics.submitMs = result.totalMs;
            return {
                success: false,
                action: 'submit_ready',
                mode: config.submitMode,
                error,
                notReadyReason,
                notReadyTarget: isButtonConfigured ? 'button' : 'input',
                waitedMs: result.totalMs,
                budgetMs: ${timeoutMs},
                minimumWaitMs: ${minimumWaitMs},
                // everReady=false + mutationCount=0 → yapıştırma muhtemelen
                // hiçbir ekleme yapmadı. everReady=true → buton sonradan
                // kapanmış (bilinen stale salınımı).
                everReady: result.everReady === true,
                firstReadyAtMs: result.firstReadyAtMs,
                mutationCount: result.mutationCount,
                sinceLastMutationMs: result.sinceLastMutationMs,
                checkIterations: result.iterations,
                diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
            };
        } catch (error) {
            return {
                success: false,
                action: 'submit_ready',
                error: error instanceof Error ? error.message : 'submit_not_ready',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'submit_not_ready'
                )
            };
        }
    })();
    `
}

export { generateWaitForSubmitReadyScript }
