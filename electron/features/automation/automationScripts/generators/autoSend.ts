import type { AutomationConfig, TextInputMode } from '@shared-core/types'

import { buildInjectedComposerPairHelpers } from '../../lib/injectedPickerDom.js'
import { serializeAutomationConfig } from '../../scripts/config.js'
import { buildHumanTypingScript } from '../../scripts/humanTyping.js'
import { buildSetInputValueScript } from '../../scripts/setInputValue.js'
import { buildPerformSubmitScript, type SubmitBudgetOptions } from '../../scripts/submit.js'
import { buildTextVerificationScript } from '../../scripts/verifyTextPlacement.js'
import { createScriptPreamble } from '../preamble.js'

/**
 * Submit öncesi ortak blok. Enter yolunda buton etkileşim kapısı olmadığı için
 * kısa sabit settle korunur; click/mixed zaten `performSubmit` içindeki
 * "buton etkileşime hazır" kapısından geçer (ikinci 500ms yalnızca gecikme).
 */
/**
 * Refuses to write into a composer whose already-rendered button belongs to a
 * provably different composer. A dynamic button that is not rendered yet is
 * checked after insertion by the submit path; `unknown` keeps form-less valid
 * send controls working.
 */
const buildPairPreflight = (shouldSubmit: boolean) => `
            if (${shouldSubmit ? 'true' : 'false'}) {
                const pairRelation = composerPairPreflight(inputElement, config, diagnostics);
                if (pairRelation === 'different') {
                    const pairError = 'button_not_found';
                    diagnostics.submitWrongControl = 'pair_mismatch';
                    diagnostics.submitOutcome = 'not_attempted';
                    return {
                        success: false,
                        error: pairError,
                        submitOutcome: 'not_attempted',
                        diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, pairError)
                    };
                }
            }
`

const buildSubmitBlock = (shouldSubmit: boolean) => `
            if (!${shouldSubmit}) {
                return {
                    success: true,
                    action: 'input_only',
                    mode: config.submitMode,
                    submitOutcome: 'input_only',
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt)
                };
            }

            // Kullanıcı/sekme iptali metin yazıldıktan sonra gelmiş olabilir.
            // İçerik hedefte kalmış olabilir ama submit edilmemelidir: iptal
            // edilmiş bir isteğin gönderimi yeni taslağa karışırdı.
            if (typeof isAborted === 'function' && isAborted()) {
                __finalizeSelectorRepair(diagnostics.input, 'input', false);
                return {
                    success: false,
                    error: 'cancelled',
                    submitOutcome: 'not_attempted',
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, 'cancelled')
                };
            }

            if (config.submitMode === 'enter_key') {
                diagnostics.preSubmitWaitMs = 500;
                await wait(500);
            } else {
                diagnostics.preSubmitWaitMs = 0;
            }
            const submitResult = await performSubmit(inputElement);
            __finalizeSelectorRepair(diagnostics.button, 'button', submitResult.success);
            return {
                success: submitResult.success,
                mode: config.submitMode,
                // Gönderim durumu ayrı taşınır: "success" gönderim
                // GİRİŞİMİNİ ifade eder, "submitOutcome" ise teslimatın
                // doğrulanıp doğrulanmadığını. Üst katman bu ayrımla
                // kullanıcıya hem "gönderilemedi" hem de "gönderildi ama
                // teslimat doğrulanmadı" durumlarını doğru gösterebilir.
                submitMethod: diagnostics.submitMethod,
                submitObserved: diagnostics.submitObserved,
                submitOutcome: diagnostics.submitOutcome,
                notReadyReason: submitResult.notReadyReason || null,
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    submitResult.success ? null : (submitResult.error || 'submit_failed')
                ),
                ...(submitResult.success ? {} : { error: submitResult.error || 'submit_failed' })
            };`

/**
 * @param budget Test-only wait-budget overrides. Production call sites pass
 *   nothing, so the emitted script always carries the measured defaults
 *   (see `SubmitBudgetOptions`).
 */
const generateAutoSendScript = (
  config: AutomationConfig,
  text: string,
  shouldSubmit: boolean = true,
  appendMode: boolean = false,
  textInputMode: TextInputMode = 'auto',
  typingSpeed: number = 30,
  budget?: SubmitBudgetOptions
): string => {
  const serialized = serializeAutomationConfig(config)
  const safeText = JSON.stringify(text)
  const performSubmitScript = buildPerformSubmitScript({
    includeInputLookupForEnter: false,
    ...budget
  })

  if (textInputMode === 'typing') {
    return `
    ${createScriptPreamble('auto_send', serialized, true)}
${buildInjectedComposerPairHelpers()}
        const APPEND_TEXT_MODE = ${appendMode ? 'true' : 'false'};

${buildHumanTypingScript()}

${buildTextVerificationScript()}

${performSubmitScript}

        try {
            const inputResult = await waitForElement(config.input, 'input', diagnostics.input, config, 10000, false);
            const inputElement = inputResult.element;
            if (!inputElement) {
                const error = resolveLookupError(config.input, 'input_not_found', config.health);
                return {
                    success: false,
                    error,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
                };
            }
${buildPairPreflight(shouldSubmit)}

            const beforeTextVariants = readFieldTextVariants(inputElement);
            await humanType(inputElement, ${safeText}, ${typingSpeed}, ${appendMode ? 'true' : 'false'});
            if (isAborted()) {
                __finalizeSelectorRepair(diagnostics.input, 'input', false);
                return {
                    success: false,
                    error: 'cancelled',
                    submitOutcome: 'not_attempted',
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, 'cancelled')
                };
            }

            const placement = await verifyTextPlacementWithRetries(inputElement, ${safeText}, beforeTextVariants);
            diagnostics.textVerifyResult = placement.applied ? 'verified' : placement.state;
            diagnostics.textVerifyDelta = placement.delta;

            if (!placement.applied) {
                const verifyError = placement.state === 'partial' ? 'text_input_partial' : 'text_input_unverified';
                __finalizeSelectorRepair(diagnostics.input, 'input', false);
                return {
                    success: false,
                    error: verifyError,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, verifyError)
                };
            }

            // Text insertion really landed, so an input recovery is now an
            // observed success. Without this the self-healing loop would only
            // ever see "element found", which is exactly the false positive the
            // staged promotion policy exists to prevent.
            __finalizeSelectorRepair(diagnostics.input, 'input', true);
${buildSubmitBlock(shouldSubmit)}
        } catch (error) {
            __finalizeSelectorRepair(diagnostics.input, 'input', false);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'script_failed',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'script_failed'
                )
            };
        }
    })();
    `
  }

  if (textInputMode === 'auto') {
    return `
    ${createScriptPreamble('auto_send', serialized, true)}
${buildInjectedComposerPairHelpers()}
        const APPEND_TEXT_MODE = ${appendMode ? 'true' : 'false'};

${buildSetInputValueScript()}

${buildHumanTypingScript()}

${buildTextVerificationScript()}

${performSubmitScript}

        try {
            const inputResult = await waitForElement(config.input, 'input', diagnostics.input, config, 10000, false);
            const inputElement = inputResult.element;
            if (!inputElement) {
                const error = resolveLookupError(config.input, 'input_not_found', config.health);
                return {
                    success: false,
                    error,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
                };
            }
${buildPairPreflight(shouldSubmit)}

            // Doğrulama başarıyı yalnızca GÖZLENEN değişiklikle ilişkilendirir:
            // yerleştirme öncesi içerik yakalanmadan "metin zaten alandaydı"
            // durumu kanıt sayılamaz (eski baş/son örnek kontrolü bu yüzden
            // yanlış pozitif üretiyordu).
            const beforeTextVariants = readFieldTextVariants(inputElement);
            await setInputValue(inputElement, ${safeText});
            let placement = await verifyTextPlacementWithRetries(inputElement, ${safeText}, beforeTextVariants);

            // Fallback yalnızca alan HİÇ değişmediyse: o durumda içerik
            // eklenmemiştir, yazım güvenli bir tamamlayıcıdır. Kısmi
            // yerleştirmede yeniden yazmak mükerrer içerik üretir; metin zaten
            // mevcutsa (ambiguous) yapıştırmanın etkisi kanıtlanamaz.
            if (!placement.applied && placement.state === 'unchanged') {
                // Doğrulanamayan yapıştırma güvenli tarafta kalınarak yazımla
                // tamamlanır; ama cap'li hızla: 100ms/karakter'lik bir ayar
                // uzun promptta dakikalar sürer ve aynı görünümün kuyruğunu
                // kilitler (bkz. humanTyping iptal notu). Append modunda
                // önceki içerik korunur.
                diagnostics.textInputFallback = 'human_typing';
                await humanType(inputElement, ${safeText}, ${Math.min(typingSpeed, 30)}, ${appendMode ? 'true' : 'false'});
                if (isAborted()) {
                    __finalizeSelectorRepair(diagnostics.input, 'input', false);
                    return {
                        success: false,
                        error: 'cancelled',
                        submitOutcome: 'not_attempted',
                        diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, 'cancelled')
                    };
                }
                placement = await verifyTextPlacementWithRetries(inputElement, ${safeText}, beforeTextVariants);
            }

            diagnostics.textVerifyResult = placement.applied ? 'verified' : placement.state;
            diagnostics.textVerifyDelta = placement.delta;

            if (!placement.applied) {
                // İçerik uygulanmış gibi davranıp göndermek yerine aşamayı
                // açıkça bildir: submit edilmez, kullanıcı içeriği korunur.
                // Kısmi yerleştirme ayrı kod taşır (mükerrer risk; otomatik
                // retry yok). Selector onarımı "operation_failed" işaretlenir:
                // seçici bulundu ama metin gerçekten girmedi.
                const verifyError = placement.state === 'partial' ? 'text_input_partial' : 'text_input_unverified';
                __finalizeSelectorRepair(diagnostics.input, 'input', false);
                return {
                    success: false,
                    error: verifyError,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, verifyError)
                };
            }

            // Pasted or typed text is now verifiably inside the field: this is
            // the "real usage" signal the self-healing loop counts.
            __finalizeSelectorRepair(diagnostics.input, 'input', true);
${buildSubmitBlock(shouldSubmit)}
        } catch (error) {
            __finalizeSelectorRepair(diagnostics.input, 'input', false);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'script_failed',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'script_failed'
                )
            };
        }
    })();
    `
  }

  return `
    ${createScriptPreamble('auto_send', serialized, true)}
${buildInjectedComposerPairHelpers()}
        const APPEND_TEXT_MODE = ${appendMode ? 'true' : 'false'};

${buildSetInputValueScript()}

${buildTextVerificationScript()}

${performSubmitScript}

        try {
            const inputResult = await waitForElement(config.input, 'input', diagnostics.input, config, 10000, false);
            const inputElement = inputResult.element;
            if (!inputElement) {
                const error = resolveLookupError(config.input, 'input_not_found', config.health);
                return {
                    success: false,
                    error,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
                };
            }
${buildPairPreflight(shouldSubmit)}

            // "paste" modu kullanıcının açık tercihi: yazım fallback'i yoktur.
            // Yine de doğrulamasız submit edilmez — metin gerçekten girmediyse
            // sessizce boş gönderim yapmak yerine hata döndürülür.
            const beforeTextVariants = readFieldTextVariants(inputElement);
            await setInputValue(inputElement, ${safeText});
            const placement = await verifyTextPlacementWithRetries(inputElement, ${safeText}, beforeTextVariants);

            diagnostics.textVerifyResult = placement.applied ? 'verified' : placement.state;
            diagnostics.textVerifyDelta = placement.delta;

            if (!placement.applied) {
                const verifyError = placement.state === 'partial' ? 'text_input_partial' : 'text_input_unverified';
                __finalizeSelectorRepair(diagnostics.input, 'input', false);
                return {
                    success: false,
                    error: verifyError,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, verifyError)
                };
            }

            __finalizeSelectorRepair(diagnostics.input, 'input', true);
${buildSubmitBlock(shouldSubmit)}
        } catch (error) {
            __finalizeSelectorRepair(diagnostics.input, 'input', false);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'script_failed',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'script_failed'
                )
            };
        }
    })();
    `
}

export { generateAutoSendScript }
