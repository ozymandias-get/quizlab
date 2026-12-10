import type { AutomationConfig } from '@shared-core/types'

import { serializeAutomationConfig } from '../../scripts/config.js'
import { createScriptPreamble } from '../preamble.js'

/**
 * Odak betiği, çözdüğü composer öğesini aynı betik içinde kimlik etiketiyle
 * işaretler. Kimlik renderer'da üretilir ve buraya taşınır; ayrı bir
 * `activeElement` okuması yapılmaz, böylece hedef tahmini yarışı oluşmaz.
 * Geçersiz biçimdeki token yok sayılır (etiket konmaz, alan `null` döner).
 */
const COMPOSER_TOKEN_PATTERN = /^[a-zA-Z0-9-]{8,64}$/

const generateFocusScript = (config: AutomationConfig, composerToken?: string): string => {
  const serialized = serializeAutomationConfig(config)
  const tokenLiteral =
    typeof composerToken === 'string' && COMPOSER_TOKEN_PATTERN.test(composerToken)
      ? JSON.stringify(composerToken)
      : 'null'

  return `
    ${createScriptPreamble('focus', serialized)}
        try {
            const result = await waitForElement(config.waitFor, 'input', diagnostics.input, config, 10000, false);
            const element = result.element;
            if (!element) {
                const error = resolveLookupError(config.waitFor, 'input_not_found', config.health);
                return {
                    success: false,
                    error,
                    diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error)
                };
            }

            element.focus();
            triggerLifecycleEvents(element);

            const composerToken = ${tokenLiteral};
            if (composerToken) {
                document.querySelectorAll('[data-quizlab-cdp-composer]').forEach((node) => {
                    node.removeAttribute('data-quizlab-cdp-composer');
                });
                element.setAttribute('data-quizlab-cdp-composer', composerToken);
            }

            return {
                success: true,
                composerToken: composerToken,
                diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt)
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'focus_failed',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'focus_failed'
                )
            };
        }
    })();
    `
}

export { generateFocusScript }
