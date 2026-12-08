import type { AutomationExecutionResult } from '@shared-core/types'
import type { AiContentController } from '@shared-core/types/aiContent'

import { ensureErrorMessage } from '@shared/lib/errorUtils'

import type { AiSendDiagnostics, SendSubmitOutcome } from '../../model/types'
import {
  classifyAiSendError,
  isContentCancelled,
  normalizeSendErrorCode,
  type toAutomationConfig
} from '../aiSenderSupport'
import { executeContentScript, normalizeExecutionResult } from './scriptExecution'
import { attachDiagnostics, nowMs, roundMs } from './sendDiagnostics'

/**
 * Common logic for executing a step in the AI send pipeline.
 * Handles timing, script generation checks, content availability, and diagnostic logging.
 */

export interface PipelineStepParams {
  name: string
  content: AiContentController
  scheduledContent: AiContentController
  diagnostics: AiSendDiagnostics
  requestStartedAt: number
  canUseContent: (content: AiContentController, expected?: AiContentController | null) => boolean
  generateScript: () => Promise<string | null>
  onTiming: (ms: number) => void
  onExecuteTiming: (ms: number) => void
  onResult: (executionResult: AutomationExecutionResult | null) => void
}

/** Auto-send script generator both pipelines receive from the sender hook. */
export type GenerateAutoSendScript = (params: {
  config: ReturnType<typeof toAutomationConfig>
  text: string
  submit: boolean
  append?: boolean
}) => Promise<string | null>

type PipelineStepResult<TFail> =
  | { success: true; scriptResult: AutomationExecutionResult | null }
  | {
      success: false
      error: TFail
      scriptResult?: AutomationExecutionResult | null
      executed?: boolean
    }

export async function executePipelineStep<TFail>(
  params: PipelineStepParams
): Promise<PipelineStepResult<TFail>> {
  const {
    name,
    content,
    scheduledContent,
    diagnostics,
    requestStartedAt,
    canUseContent,
    generateScript,
    onTiming,
    onExecuteTiming,
    onResult
  } = params

  // Every early exit below classifies the same way and attaches the same
  // diagnostics envelope; only the error code (and, after execution, the
  // `executed`/`scriptResult` markers) differ, so they are built in one place.
  const fail = async (
    errorCode: string,
    extra?: { executed?: boolean; scriptResult?: AutomationExecutionResult | null }
  ): Promise<PipelineStepResult<TFail>> => {
    diagnostics.classification = await classifyAiSendError(errorCode)
    return {
      success: false,
      ...extra,
      error: attachDiagnostics(
        { success: false, error: errorCode },
        diagnostics,
        requestStartedAt
      ) as TFail
    }
  }

  const scriptStartedAt = nowMs()
  let script: string | null
  try {
    script = await generateScript()
  } catch (error) {
    onTiming(roundMs(nowMs() - scriptStartedAt))
    return fail(
      normalizeSendErrorCode(ensureErrorMessage(error), `${name.toLowerCase()}_script_failed`)
    )
  }
  const scriptGenMs = roundMs(nowMs() - scriptStartedAt)
  onTiming(scriptGenMs)

  if (!script) {
    return fail(`${name.toLowerCase()}_script_failed`)
  }

  if (!canUseContent(content, scheduledContent)) {
    return fail('webview_destroyed')
  }

  const executeStartedAt = nowMs()
  // İptal kontrolü: yeni bir istek geldiyse mevcut istek script
  // çağrısı yapmadan erken döner. Bu, hâlâ kuyrukta olan eski isteklerin
  // pahalı executeJavaScript çağrıları yapmasını engeller.
  if (isContentCancelled(content)) {
    return fail('cancelled')
  }

  // Sekme kapatma / sağlayıcı değiştirme sırasında guest content yok edilirse
  // `executeJavaScript` "WebContents was destroyed" hatasıyla reject eder.
  // Bunu yakalanmamış bir rejection'a dönüştürmek yerine kontrollü bir
  // `webview_destroyed` hatası olarak sınıflandırıyoruz.
  const execResult = await executeContentScript(content, script)
  const execMs = roundMs(nowMs() - executeStartedAt)
  onExecuteTiming(execMs)

  if (!execResult.ok) {
    return fail(
      execResult.destroyed
        ? 'webview_destroyed'
        : normalizeSendErrorCode(
            ensureErrorMessage(execResult.error),
            `${name.toLowerCase()}_failed`
          ),
      { executed: true }
    )
  }

  const rawResult = execResult.value
  const scriptResult = normalizeExecutionResult(rawResult)
  onResult(scriptResult)

  if (!scriptResult || scriptResult.success === false) {
    const errorCode = normalizeSendErrorCode(scriptResult?.error, `${name.toLowerCase()}_failed`)
    // Sınıflandırma bilgisini diagnostics'e yaz; UI katmanı
    // toastKey / retry / triggerFallback alanlarına buradan ulaşır.
    return fail(errorCode, { executed: true, scriptResult })
  }

  return { success: true, scriptResult }
}

/**
 * Betiğin gönderim sonucunu taşınabilir bir değere indirger.
 *
 * Gözlem bilgisi yoksa teslimatın doğrulandığı varsayılmaz.
 */
export function resolveSubmitOutcome(
  scriptResult:
    { submitOutcome?: string | null; submitObserved?: boolean | null } | null | undefined
): SendSubmitOutcome {
  const raw = scriptResult?.submitOutcome
  if (
    raw === 'observed' ||
    raw === 'delivery_unconfirmed' ||
    raw === 'blocked' ||
    raw === 'not_attempted' ||
    raw === 'input_only'
  ) {
    return raw
  }
  return scriptResult?.submitObserved === true ? 'observed' : 'delivery_unconfirmed'
}
