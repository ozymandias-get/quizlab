import type { AutomationConfig } from '@shared-core/types'

import { serializeAutomationConfig } from '../../scripts/config.js'
import { createScriptPreamble } from '../preamble.js'

const generateValidateSelectorsScript = (config: AutomationConfig): string => {
  const serialized = serializeAutomationConfig(config)

  return `
    ${createScriptPreamble('validate', serialized, true)}
        try {
            const inputResult = await waitForElement(config.input, 'input', diagnostics.input, config, 2000, false);
            const buttonResult = await waitForElement(config.button, 'button', diagnostics.button, config, 2000, true);
            const isInputFound = Boolean(inputResult.element);
            const isButtonFound = Boolean(buttonResult.element);
            const error = !isInputFound
                ? resolveLookupError(config.input, 'input_not_found', config.health)
                : (!isButtonFound ? resolveLookupError(config.button, 'button_not_found', config.health) : null);

            return {
                success: isInputFound && isButtonFound,
                action: 'validate',
                mode: config.submitMode,
                diagnostics: finalizeDiagnostics(diagnostics, scriptStartedAt, error),
                ...(error ? { error } : {})
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'validate_failed',
                diagnostics: finalizeDiagnostics(
                    diagnostics,
                    scriptStartedAt,
                    error instanceof Error ? error.message : 'validate_failed'
                )
            };
        }
    })();
    `
}

export { generateValidateSelectorsScript }
