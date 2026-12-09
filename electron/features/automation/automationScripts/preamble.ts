import type { SerializedAutomationConfig } from '../scripts/config.js'
import { buildCommonHelpers } from './runtimeHelpers.js'

type ScriptKind = 'focus' | 'auto_send' | 'click_send' | 'validate' | 'submit_ready'

function createScriptPreamble(
  kind: ScriptKind,
  config: SerializedAutomationConfig,
  shouldIncludeButton = false
) {
  const ambiguousSelectorBehavior =
    kind === 'auto_send' || kind === 'click_send' ? 'pick' : 'reject'
  return `
    (async function() {
        ${buildCommonHelpers(ambiguousSelectorBehavior)}
        getAbortSignal();
        try { if (typeof window !== 'undefined') window.__quizlabSubmitAttempted = false; } catch (_) {}
        const scriptStartedAt = now();
        const config = ${JSON.stringify(config)};
        const diagnostics = createDiagnostics('${kind}', {
            inputSelector: uniqueStrings(config.input.selectors).join(', '),
            includeButton: ${shouldIncludeButton},
            buttonSelector: uniqueStrings(config.button.selectors).join(', ')
        });
    `
}

function normalizeMs(value: unknown, fallback: number, min?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.round(value)
  if (typeof min === 'number') return Math.max(rounded, min)
  return rounded
}

export { createScriptPreamble, normalizeMs }
