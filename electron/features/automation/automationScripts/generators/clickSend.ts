import type { AutomationConfig } from '@shared-core/types'

import { buildInjectedComposerPairHelpers } from '../../lib/injectedPickerDom.js'
import { serializeAutomationConfig } from '../../scripts/config.js'
import { buildPerformSubmitScript, type SubmitBudgetOptions } from '../../scripts/submit.js'
import { createScriptPreamble } from '../preamble.js'

export interface ClickSendScriptOptions extends SubmitBudgetOptions {
  /**
   * CDP gönderimlerinde beklenen composer düğüm kimliği. Verilirse betik,
   * config ile çözdüğü girişin aynı düğüm olduğunu submit öncesi doğrular;
   * farklı düğüm ya da eksik kimlikte submit denenmez.
   */
  composerNodeId?: string
}

const COMPOSER_NODE_ID_PATTERN = /^[a-zA-Z0-9-]{8,64}$/

/**
 * @param options Test-only wait-budget overrides plus the optional composer
 *   node identity. Production call sites pass nothing or only the node id,
 *   so the emitted script always carries the measured defaults
 *   (see `SubmitBudgetOptions`).
 */
const generateClickSendScript = (
  config: AutomationConfig,
  options?: ClickSendScriptOptions
): string => {
  const serialized = serializeAutomationConfig(config)
  const expectedComposerNodeId =
    typeof options?.composerNodeId === 'string' &&
    COMPOSER_NODE_ID_PATTERN.test(options.composerNodeId)
      ? options.composerNodeId
      : null
  const performSubmitScript = buildPerformSubmitScript({
    includeInputLookupForEnter: true,
    ...options,
    expectedComposerNodeId
  })
  const expectedNodeIdLiteral = expectedComposerNodeId
    ? JSON.stringify(expectedComposerNodeId)
    : 'null'
  const continuityBlock = `
            const expectedComposerNodeId = ${expectedNodeIdLiteral};
            let verifiedComposerElement = null;
            if (expectedComposerNodeId) {
                const continuityResult = await waitForElement(config.input, 'input', diagnostics.input, config, 10000, false);
                const continuityElement = continuityResult.element;
                if (!continuityElement || continuityElement.getAttribute('data-quizlab-cdp-node') !== expectedComposerNodeId) {
                    return {
                        success: false,
                        error: 'composer_changed',
                        submitOutcome: 'not_attempted',
                        diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, 'composer_changed')
                    };
                }
                verifiedComposerElement = continuityElement;
            }
`

  return `
    ${createScriptPreamble('click_send', serialized, true)}
${buildInjectedComposerPairHelpers()}
${performSubmitScript}

        try {
${continuityBlock}            const submitResult = await performSubmit(verifiedComposerElement || undefined);
            return {
                success: submitResult.success,
                // Gönderim durumu auto-send ile aynı sözleşmeyi paylaşır:
                // \`success\` gönderim GİRİŞİMİDİR, teslimat kanıtı değildir.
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
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'click_failed',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'click_failed'
                )
            };
        }
    })();
    `
}

export { generateClickSendScript }
