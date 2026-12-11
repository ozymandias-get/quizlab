import type { AiContentController } from '@shared-core/types/aiContent'

import type { AiSendDiagnostics, SendImageResult } from '../../model/types'
import { IMAGE_SUBMIT_READY_SETTLE_DELAY, toAutomationConfig } from '../aiSenderSupport'
import { isPasteIgnoredByPage, reportSubmitReadyFailure } from './imageSendSubmitDiagnosis'
import { executePipelineStep, resolveSubmitOutcome } from './pipelineUtils'
import type { ResolvedSendContext } from './resolveSendContext'
import { cloneScriptDiagnostics } from './scriptExecution'
import { attachDiagnostics, recordScriptStageTimings, roundMs } from './sendDiagnostics'

interface ExecuteImageSubmitPhaseParams {
  content: AiContentController
  scheduledContent: AiContentController
  resolved: ResolvedSendContext
  currentAI: string
  requestStartedAt: number
  diagnostics: AiSendDiagnostics
  shouldAutoSend: boolean
  hasPromptApplied: boolean
  minimumReadyWaitMs: number
  submitReadyTimeoutMs: number
  cdpComposerNodeId: string | null
  /**
   * Live read, not a snapshot: the submit-ready wait can take seconds, and the
   * clipboard may be restored while it runs. Reporting the value captured at
   * the start would mislabel a restore that completed during the wait.
   */
  hasClipboardPending: () => boolean
  canUseContent: (content: AiContentController, expected?: AiContentController | null) => boolean
  generateWaitForSubmitReadyScript: (params: {
    config: ReturnType<typeof toAutomationConfig>
    options?: { timeoutMs?: number; settleMs?: number; minimumWaitMs?: number }
  }) => Promise<string | null>
  generateClickSendScript: (
    config: ReturnType<typeof toAutomationConfig>,
    composerNodeId?: string
  ) => Promise<string | null>
  failIfComposerUnsafe: () => Promise<SendImageResult | null>
  fail: (error: string) => SendImageResult
  finish: (result: SendImageResult) => SendImageResult
  reportRepair: () => void
  onApplied: () => void
  onSubmitUncertain: () => void
  onCdpConsumed: () => void
}

/**
 * Görsel (ve varsa prompt) composer'a yerleştikten sonraki son faz:
 * submit-ready bekleme, otomatik gönder kapalıysa erken başarı, açıksa
 * gönder düğmesine tıklama ve tüketim doğrulaması.
 */
export async function executeImageSubmitPhase(
  params: ExecuteImageSubmitPhaseParams
): Promise<SendImageResult> {
  const {
    content,
    scheduledContent,
    resolved,
    currentAI,
    requestStartedAt,
    diagnostics,
    shouldAutoSend,
    hasPromptApplied,
    minimumReadyWaitMs,
    submitReadyTimeoutMs,
    cdpComposerNodeId,
    hasClipboardPending,
    canUseContent,
    generateWaitForSubmitReadyScript,
    generateClickSendScript,
    failIfComposerUnsafe,
    fail,
    finish,
    reportRepair,
    onApplied,
    onSubmitUncertain,
    onCdpConsumed
  } = params

  const submitContinuityFailure = await failIfComposerUnsafe()
  if (submitContinuityFailure) return submitContinuityFailure

  const submitReadyStep = await executePipelineStep<SendImageResult>({
    name: 'Submit_ready',
    content,
    scheduledContent,
    diagnostics,
    requestStartedAt,
    canUseContent,
    generateScript: () =>
      generateWaitForSubmitReadyScript({
        config: toAutomationConfig(resolved.aiConfig),
        options: {
          timeoutMs: submitReadyTimeoutMs,
          settleMs: IMAGE_SUBMIT_READY_SETTLE_DELAY,
          minimumWaitMs: minimumReadyWaitMs
        }
      }),
    onTiming: (ms) => (diagnostics.timings.submitReadyScriptGenerationMs = ms),
    onExecuteTiming: (ms) => (diagnostics.timings.submitReadyExecuteJavaScriptMs = ms),
    onResult: (res) => {
      diagnostics.submitReadyScript = cloneScriptDiagnostics(res?.diagnostics)
      diagnostics.timings.imageUploadWaitMs = roundMs(
        res?.diagnostics?.totalMs ??
          diagnostics.timings.submitReadyExecuteJavaScriptMs ??
          minimumReadyWaitMs
      )
      // Submit-ready beklemesi ayrı ölçülür: süre + ilk hazır-olma anı.
      if (res?.diagnostics) {
        diagnostics.timings.submitReadyMs = roundMs(res.diagnostics.submitMs)
        diagnostics.timings.submitReadyElementLookupMs = roundMs(
          res.diagnostics.elementLookupMs ?? 0
        )
      }
      diagnostics.timings.submitReadyFirstReadyMs = res?.firstReadyAtMs ?? null
    }
  })

  if (!submitReadyStep.success) {
    const isPasteIgnoredPage = isPasteIgnoredByPage(submitReadyStep.scriptResult)
    reportSubmitReadyFailure({
      step: submitReadyStep,
      platformId: currentAI,
      currentUrl: resolved.currentUrl,
      minimumReadyWaitMs,
      submitReadyTimeoutMs,
      clipboardRestored: !hasClipboardPending(),
      pasteIgnoredPage: isPasteIgnoredPage,
      diagnostics
    })
    if (isPasteIgnoredPage) {
      return fail('paste_not_applied')
    }
    return finish(submitReadyStep.error)
  }

  if (!shouldAutoSend) {
    // CDP staged doğrulaması tamamlandı: içerik hazır, submit kullanıcıya ait.
    reportRepair()
    onApplied()
    return finish(
      attachDiagnostics(
        {
          success: true,
          mode: hasPromptApplied ? 'paste_and_prompt' : 'paste_only',
          submitOutcome: 'input_only'
        },
        diagnostics,
        requestStartedAt
      )
    )
  }

  const clickContinuityFailure = await failIfComposerUnsafe()
  if (clickContinuityFailure) return clickContinuityFailure

  const clickStep = await executePipelineStep<SendImageResult>({
    name: 'Click',
    content,
    scheduledContent,
    diagnostics,
    requestStartedAt,
    canUseContent,
    generateScript: () =>
      generateClickSendScript(
        toAutomationConfig(resolved.aiConfig),
        cdpComposerNodeId ?? undefined
      ),
    onTiming: (ms) => (diagnostics.timings.clickScriptGenerationMs = ms),
    onExecuteTiming: (ms) => (diagnostics.timings.clickExecuteJavaScriptMs = ms),
    onResult: (res) => {
      diagnostics.clickScript = cloneScriptDiagnostics(res?.diagnostics)
      recordScriptStageTimings(diagnostics, diagnostics.clickScript)
    }
  })

  if (!clickStep.success) {
    if (
      clickStep.executed &&
      (!clickStep.scriptResult || clickStep.scriptResult.submitOutcome === 'delivery_unconfirmed')
    ) {
      onSubmitUncertain()
      return fail('submit_unverified')
    }
    return fail('autosend_failed_draft_saved')
  }

  reportRepair()
  const submitOutcome = resolveSubmitOutcome(clickStep.scriptResult)
  // Submit-ready tek başına tüketim kanıtı değildir; dosyalar ancak teslimat
  // gözlemlendiğinde tüketilmiş sayılır.
  if (submitOutcome === 'observed') onCdpConsumed()
  if (submitOutcome === 'delivery_unconfirmed') onSubmitUncertain()
  else onApplied()

  return finish(
    attachDiagnostics(
      {
        success: true,
        mode: hasPromptApplied ? 'auto_click_with_prompt' : 'auto_click',
        submitOutcome
      },
      diagnostics,
      requestStartedAt
    )
  )
}
