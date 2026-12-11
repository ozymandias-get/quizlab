import type { AiContentController } from '@shared-core/types/aiContent'

import type { AiSendDiagnostics, SendStage, SendTextResult } from '../../model/types'
import { toAutomationConfig } from '../aiSenderSupport'
import {
  buildPromptText,
  classifyAiSendError,
  isContentCancelled,
  mergePromptText
} from '../aiSenderSupport'
import { reportSelectorRepair } from '../selectorRepair/reportSelectorRepair'
import {
  applyTextViaCdp,
  canUseCdpText,
  clearComposerTag,
  createComposerToken,
  isComposerContinuityIntact,
  isTerminalCdpReason
} from './cdpTransfer'
import {
  executePipelineStep,
  type GenerateAutoSendScript,
  resolveSubmitOutcome
} from './pipelineUtils'
import { resolveSendContextForPipeline, type SendContextParams } from './resolveSendContext'
import { cloneScriptDiagnostics } from './scriptExecution'
import { attachDiagnostics, nowMs, recordScriptStageTimings, roundMs } from './sendDiagnostics'

/**
 * Betik çalıştıktan sonra başarısız olduğunda hedefe ne kadar dokunulduğunu
 * belirler.
 *
 * Varsayılan güvenli taraf `partial`'dır: script çalıştıysa alana bir şey
 * yazılmış olabilir. Ancak betiğin kendi teşhisi "hiçbir şey değişmedi" diyorsa
 * (ör. composer çifti uyuşmadığı için yazımdan önce duruldu ya da doğrulama
 * `unchanged` döndü), otomatik tekrarı gereksiz yere kapatmak veri kaybı riski
 * taşımaz. Bu durumlar `not_started` olarak raporlanır.
 */
function resolveTextFailureStage(sendStep: {
  executed?: boolean
  scriptResult?: { submitOutcome?: string | null; diagnostics?: unknown } | null
  error: SendTextResult
}): SendStage {
  if (!sendStep.executed) return 'not_started'
  const scriptResult = sendStep.scriptResult
  if (!scriptResult) return 'partial'

  const code = sendStep.error.error
  if (code === 'input_not_found') return 'not_started'

  const diagnostics = scriptResult.diagnostics as
    { textVerifyResult?: string | null; submitWrongControl?: string | null } | undefined
  // Composer çifti uyuşmazlığı yazımdan ÖNCE tespit edilir; alana dokunulmaz.
  if (
    scriptResult.submitOutcome === 'not_attempted' &&
    diagnostics?.submitWrongControl === 'pair_mismatch'
  ) {
    return 'not_started'
  }
  // `unchanged` = alan hiç değişmedi. `partial`/`ambiguous` ise mükerrer
  // içerik riski taşır, güvenli tekrar açılmaz.
  if (code === 'text_input_unverified' && diagnostics?.textVerifyResult === 'unchanged') {
    return 'not_started'
  }
  return 'partial'
}

interface TextSendPipelineParams extends SendContextParams {
  activePromptText: string | null
  promptText?: string
  text: string
  effectiveAutoSend: boolean
  requestStartedAt: number
  diagnostics: AiSendDiagnostics
  canUseContent: (content: AiContentController, expected?: AiContentController | null) => boolean
  generateAutoSendScript: GenerateAutoSendScript
  /**
   * CDP yolu için odak ve tıklama betikleri. İkisi de yoksa (eski çağrılar,
   * testler) pipeline doğrudan DOM yolunu kullanır.
   */
  generateFocusScript?: (
    config: ReturnType<typeof toAutomationConfig>,
    composerToken?: string
  ) => Promise<string | null>
  generateClickSendScript?: (
    config: ReturnType<typeof toAutomationConfig>,
    composerNodeId?: string
  ) => Promise<string | null>
}

export async function executeTextSendPipeline(
  params: TextSendPipelineParams
): Promise<SendTextResult> {
  const {
    contentRef,
    content,
    scheduledContent,
    aiRegistry,
    currentAI,
    queryClient,
    configCache,
    activePromptText,
    promptText,
    text,
    effectiveAutoSend: shouldAutoSend,
    requestStartedAt,
    diagnostics,
    canUseContent,
    generateAutoSendScript,
    generateFocusScript,
    generateClickSendScript
  } = params

  const resolution = await resolveSendContextForPipeline(
    {
      contentRef,
      content,
      scheduledContent,
      aiRegistry,
      currentAI,
      queryClient,
      configCache
    },
    diagnostics
  )

  if (!resolution.ok) {
    if (resolution.result.actualUrl) {
      diagnostics.currentUrl = resolution.result.actualUrl
    }
    return attachDiagnostics(resolution.result, diagnostics, requestStartedAt)
  }

  const resolved = resolution.resolved
  diagnostics.currentUrl = resolved.currentUrl

  const finalText = buildPromptText(text, mergePromptText(activePromptText, promptText))

  // CDP yolu: odak betiği composer'ı bulup odaklar; aktarım main process'te
  // `Input.insertText` ile yapılır ve yerleşme aynı belgede doğrulanır.
  // Yalnızca kanıtlı `not_started`/`unsupported` durumunda aşağıdaki DOM
  // yolu çalışır (hedefe hiçbir şey uygulanmadığı kanıtlıdır). `partial` ve
  // `uncertain`da submit de fallback de yapılmaz; aşama sözleşmesi korunur.
  const automationConfig = toAutomationConfig(resolved.aiConfig)
  let activeComposerToken: string | null = null
  let activeComposerNodeId: string | null = null

  try {
    if (
      generateFocusScript &&
      generateClickSendScript &&
      canUseContent(content, scheduledContent) &&
      canUseCdpText(content)
    ) {
      // Kimlik gönderim başına üretilir ve odak betiğine taşınır; betik çözdüğü
      // öğeyi aynı betik içinde etiketleyip sonucu doğrular.
      const composerToken = createComposerToken()
      let taggedComposerToken: string | null = null
      let taggedComposerNodeId: string | null = null
      const focusStep = await executePipelineStep<SendTextResult>({
        name: 'Focus',
        content,
        scheduledContent,
        diagnostics,
        requestStartedAt,
        canUseContent,
        generateScript: () => generateFocusScript(automationConfig, composerToken),
        onTiming: (ms) => (diagnostics.timings.focusScriptGenerationMs = ms),
        onExecuteTiming: (ms) => (diagnostics.timings.focusExecuteJavaScriptMs = ms),
        onResult: (res) => {
          diagnostics.focusScript = cloneScriptDiagnostics(res?.diagnostics)
          taggedComposerToken = res?.composerToken ?? null
          taggedComposerNodeId = res?.composerNodeId ?? null
        }
      })
      if (taggedComposerToken === composerToken) {
        activeComposerToken = composerToken
        activeComposerNodeId = taggedComposerNodeId
      }

      if (!focusStep.success) {
        // Odak çözülemezse CDP hiç denenmez; DOM yolu aynı composer'ı kendi
        // betiğiyle bulmaya çalışır. Düşüş nedeni teşhise yazılır.
        diagnostics.cdpFallbackReason = `focus_failed:${focusStep.error.error ?? 'focus_failed'}`
      }

      if (focusStep.success && canUseContent(content, scheduledContent)) {
        // Odak betiği çalışırken iptal geldiyse CDP hiç çağrılmaz: henüz hedefe
        // dokunulmadı, sonuç güvenli `not_started` kalır.
        if (isContentCancelled(content)) {
          diagnostics.classification = await classifyAiSendError('cancelled')
          return {
            ...attachDiagnostics(
              { success: false, error: 'cancelled' },
              diagnostics,
              requestStartedAt
            ),
            stage: 'not_started'
          }
        }
        // Betik çözümlediği öğeyi bizim kimliğimizle etiketleyip doğrulamadıysa
        // CDP hiç denenmez (DOM yolu güvenlidir).
        const verifiedComposerToken = taggedComposerToken === composerToken ? composerToken : null
        if (!verifiedComposerToken) {
          // Odak betiği öğeyi kimliğimizle etiketleyip doğrulamadı: CDP çağrısı
          // hiç yapılmaz, DOM yolu devreye girer ve nedeni teşhise yazılır.
          diagnostics.cdpAttempted = false
          diagnostics.cdpFallbackReason = 'composer_token_unverified'
        }
        const cdpStartedAt = nowMs()
        const cdpResult = verifiedComposerToken
          ? await applyTextViaCdp(
              content,
              finalText,
              true,
              verifiedComposerToken,
              resolved.currentUrl
            )
          : null
        // Yalnızca gerçek CDP çağrısı başlatıldıysa işaretlenir: köprü çağrıyı
        // hiç başlatmadıysa (`null`) `cdpAttempted` true olmaz.
        if (cdpResult !== null) diagnostics.cdpAttempted = true
        else if (verifiedComposerToken) diagnostics.cdpFallbackReason = 'cdp_call_not_started'
        diagnostics.timings.cdpTransferMs = roundMs(
          (diagnostics.timings.cdpTransferMs ?? 0) + (nowMs() - cdpStartedAt)
        )

        if (cdpResult) {
          diagnostics.timings.textInputStrategy =
            cdpResult.status === 'unsupported' || cdpResult.status === 'not_started'
              ? diagnostics.timings.textInputStrategy
              : 'cdp_insert_text'
          if (cdpResult.verifyResult) {
            diagnostics.timings.textVerifyResult = cdpResult.verifyResult
          }
          if (typeof cdpResult.verifyDelta === 'number') {
            diagnostics.timings.textVerifyDelta = cdpResult.verifyDelta
          }

          // Terminal hedef nedenleri sıradan uyumsuzluk değildir: hedef artık
          // geçerli değildir, DOM fallback'i yeni hedefe yazabilir. Durdurulur.
          if (
            (cdpResult.status === 'not_started' || cdpResult.status === 'unsupported') &&
            isTerminalCdpReason(cdpResult.reason)
          ) {
            diagnostics.classification = await classifyAiSendError('target_changed')
            return {
              ...attachDiagnostics(
                { success: false, error: 'target_changed' },
                diagnostics,
                requestStartedAt
              ),
              stage: 'not_started'
            }
          }

          if (cdpResult.status === 'applied') {
            diagnostics.transferEngine = 'cdp'
            diagnostics.textTransferEngine = 'cdp'
            diagnostics.cdpFallbackReason = null
            diagnostics.timings.textInsertionMs = diagnostics.timings.cdpTransferMs
            if (!shouldAutoSend) {
              void reportSelectorRepair({
                aiConfig: resolved.aiConfig,
                currentUrl: resolved.currentUrl,
                diagnostics,
                queryClient,
                configCache
              })
              return attachDiagnostics(
                { success: true, mode: 'staged', stage: 'applied', submitOutcome: 'input_only' },
                diagnostics,
                requestStartedAt
              )
            }
            // Submit öncesi süreklilik doğrulanamazsa yanlış sohbete gönderim
            // yerine taslak partial bırakılır.
            if (
              !(await isComposerContinuityIntact(
                content,
                taggedComposerNodeId,
                resolved.currentUrl
              ))
            ) {
              diagnostics.classification = await classifyAiSendError('composer_changed')
              return {
                ...attachDiagnostics(
                  { success: false, error: 'composer_changed' },
                  diagnostics,
                  requestStartedAt
                ),
                stage: 'partial'
              }
            }
            const clickStep = await executePipelineStep<SendTextResult>({
              name: 'Click',
              content,
              scheduledContent,
              diagnostics,
              requestStartedAt,
              canUseContent,
              generateScript: () =>
                generateClickSendScript(automationConfig, taggedComposerNodeId ?? undefined),
              onTiming: (ms) => (diagnostics.timings.clickScriptGenerationMs = ms),
              onExecuteTiming: (ms) => (diagnostics.timings.clickExecuteJavaScriptMs = ms),
              onResult: (res) => {
                diagnostics.clickScript = cloneScriptDiagnostics(res?.diagnostics)
                recordScriptStageTimings(diagnostics, diagnostics.clickScript)
              }
            })
            if (!clickStep.success) {
              // Metin hedefte kanıtlı duruyor; submit aşaması ne olursa olsun
              // taslak `partial` sayılır ve otomatik tekrar açılmaz.
              return { ...clickStep.error, stage: 'partial' }
            }
            void reportSelectorRepair({
              aiConfig: resolved.aiConfig,
              currentUrl: resolved.currentUrl,
              diagnostics,
              queryClient,
              configCache
            })
            const submitOutcome = resolveSubmitOutcome(clickStep.scriptResult)
            return attachDiagnostics(
              {
                success: true,
                mode: clickStep.scriptResult?.mode || resolved.aiConfig.submitMode,
                stage: submitOutcome === 'delivery_unconfirmed' ? 'uncertain' : 'applied',
                submitOutcome
              },
              diagnostics,
              requestStartedAt
            )
          }

          if (cdpResult.status === 'partial') {
            diagnostics.transferEngine = 'cdp'
            diagnostics.textTransferEngine = 'cdp'
            diagnostics.cdpFallbackReason = null
            diagnostics.classification = await classifyAiSendError('text_input_partial')
            return {
              ...attachDiagnostics(
                { success: false, error: 'text_input_partial' },
                diagnostics,
                requestStartedAt
              ),
              stage: 'partial'
            }
          }

          if (cdpResult.status === 'uncertain') {
            diagnostics.transferEngine = 'cdp'
            diagnostics.textTransferEngine = 'cdp'
            diagnostics.cdpFallbackReason = null
            diagnostics.classification = await classifyAiSendError('text_input_unverified')
            return {
              ...attachDiagnostics(
                { success: false, error: 'text_input_unverified' },
                diagnostics,
                requestStartedAt
              ),
              stage: 'uncertain'
            }
          }
          // Fallback öncesi son kontroller: iptal geldiyse ya da belge/hedef
          // başlangıçtan değiştiyse DOM yolu yeni hedefe yazabilir; durdurulur.
          if (isContentCancelled(content)) {
            diagnostics.classification = await classifyAiSendError('cancelled')
            return {
              ...attachDiagnostics(
                { success: false, error: 'cancelled' },
                diagnostics,
                requestStartedAt
              ),
              stage: 'not_started'
            }
          }
          if (content.getURL?.() && content.getURL() !== resolved.currentUrl) {
            diagnostics.classification = await classifyAiSendError('target_changed')
            return {
              ...attachDiagnostics(
                { success: false, error: 'target_changed' },
                diagnostics,
                requestStartedAt
              ),
              stage: 'not_started'
            }
          }
          // `not_started` / `unsupported`: hedefe dokunulmadığı kanıtlı ve
          // hedef hâlâ geçerli; DOM yolu aşağıda aynen çalışır.
          diagnostics.cdpFallbackReason = cdpResult.reason ?? cdpResult.status
        }
      }
    }

    // DOM motoru tanımlanmamış bir `transferEngine` bırakmaz: CDP uygulanmadıysa
    // (hiç denenmediyse ya da kanıtlı uygulanmazsa) kullanılan motor `dom`'dur.
    if (!diagnostics.transferEngine) {
      diagnostics.transferEngine = 'dom'
    }
    if (!diagnostics.textTransferEngine) {
      diagnostics.textTransferEngine = 'dom'
    }

    const sendStep = await executePipelineStep<SendTextResult>({
      name: 'Script',
      content,
      scheduledContent,
      diagnostics,
      requestStartedAt,
      canUseContent,
      generateScript: () =>
        generateAutoSendScript({
          config: toAutomationConfig(resolved.aiConfig),
          text: finalText,
          submit: shouldAutoSend,
          append: true
        }),
      onTiming: (ms) => (diagnostics.timings.scriptGenerationMs = ms),
      onExecuteTiming: (ms) => (diagnostics.timings.executeJavaScriptMs = ms),
      onResult: (res) => {
        diagnostics.script = cloneScriptDiagnostics(res?.diagnostics)
        recordScriptStageTimings(diagnostics, diagnostics.script)
      }
    })

    if (!sendStep.success) {
      // Metin gönderimi tek betikle yapar: betik girdi alanını bulur, metni yazar
      // ve gönderir. Betik **çalıştıysa** ve yalnızca sonra başarısız olduysa
      // hedefe dokunulmuştur; otomatik tekrar aynı metni ikinci kez yazar.
      // Çalıştırma yanıtı kaybolmuşsa sayfaya dokunulup dokunulmadığı bilinmez.
      return { ...sendStep.error, stage: resolveTextFailureStage(sendStep) }
    }

    // Self-healing: hand this send's diagnostics to the selector repair loop.
    // Fire-and-forget on purpose — a repair is a background improvement, so it
    // must not add latency to (or be able to fail) a successful send.
    void reportSelectorRepair({
      aiConfig: resolved.aiConfig,
      currentUrl: resolved.currentUrl,
      diagnostics,
      queryClient,
      configCache
    })

    // Submit kapalıysa metin yalnızca alana yazıldı: `submitMode` (click /
    // enter_key / mixed) gönderim *yapılandırmasını* tarif eder, sonucu değil.
    // O değeri olduğu gibi döndürmek "teslim edildi" gibi okunur ve kullanıcı
    // henüz göndermediği halde "Gönderildi" bildirimi gösterilir. Staged modu
    // açıkça bildirilir; auto-send açıkken script'in bildirdiği submit modu
    // korunur.
    if (!shouldAutoSend) {
      return attachDiagnostics(
        { success: true, mode: 'staged', stage: 'applied', submitOutcome: 'input_only' },
        diagnostics,
        requestStartedAt
      )
    }

    // `success` burada yalnızca "gönderim GİRİŞİMİ yapıldı" demektir.
    // Teslimat doğrulandıysa `observed`, doğrulanamadıysa
    // `delivery_unconfirmed` taşınır; üst katman bu ayrımla kullanıcıya hem
    // "gönderildi" hem de "gönderildi ama teslimat doğrulanamadı" durumunu
    // doğru gösterebilir. Sessiz başarı üretilmez.
    const submitOutcome = resolveSubmitOutcome(sendStep.scriptResult)
    return attachDiagnostics(
      {
        success: true,
        mode: sendStep.scriptResult?.mode || resolved.aiConfig.submitMode,
        stage: submitOutcome === 'delivery_unconfirmed' ? 'uncertain' : 'applied',
        submitOutcome
      },
      diagnostics,
      requestStartedAt
    )
  } finally {
    if (activeComposerToken) {
      await clearComposerTag(content, activeComposerToken, activeComposerNodeId)
    }
  }
}
