import type { AiContentController } from '@shared-core/types/aiContent'

import { safeContentPaste } from '@shared/lib/aiContentUtils'
import { Logger, reportSuppressedError } from '@shared/lib/logger'

import type { AiSendDiagnostics, SendImageResult, SendStage } from '../../model/types'
import {
  IMAGE_SUBMIT_READY_SETTLE_DELAY,
  IMAGE_SUBMIT_READY_TIMEOUT_BUFFER,
  IMAGE_UPLOAD_WAIT_DELAY,
  POST_PASTE_PROMPT_DELAY,
  sleep,
  toAutomationConfig
} from '../aiSenderSupport'
import { classifyAiSendError, isContentCancelled, mergePromptText } from '../aiSenderSupport'
import { reportSelectorRepair } from '../selectorRepair/reportSelectorRepair'
import {
  applyImageViaCdp,
  applyTextViaCdp,
  canUseCdpImage,
  canUseCdpText,
  clearComposerTag,
  createComposerToken,
  hasAttachmentsPersisted,
  isComposerContinuityIntact,
  isTerminalCdpReason,
  isTerminalCdpResult,
  releaseCdpUpload
} from './cdpTransfer'
import {
  acquireClipboardLease,
  copyImageToClipboardWithRetry,
  createClipboardRestore
} from './imageClipboard'
import { isPasteIgnoredByPage, reportSubmitReadyFailure } from './imageSendSubmitDiagnosis'
import {
  executePipelineStep,
  type GenerateAutoSendScript,
  resolveSubmitOutcome
} from './pipelineUtils'
import { resolveSendContextForPipeline, type SendContextParams } from './resolveSendContext'
import { cloneScriptDiagnostics } from './scriptExecution'
import {
  attachDiagnostics,
  finalizeTotalMs,
  nowMs,
  recordScriptStageTimings,
  roundMs
} from './sendDiagnostics'

interface ImageSendPipelineParams extends SendContextParams {
  activePromptText: string | null
  /** Birleştirilmiş gövde + not (kaynak başlıkları dahil, kayıtlı prompt hariç). */
  promptText?: string
  appendPromptAfterPaste?: boolean
  /** Tek mesajın tüm görsel ekleri (sıralı, data: URL). */
  imageDataUrls: string[]
  effectiveAutoSend: boolean
  requestStartedAt: number
  diagnostics: AiSendDiagnostics
  canUseContent: (content: AiContentController, expected?: AiContentController | null) => boolean
  copyImageToClipboard: (imageDataUrl: string, scope?: string) => Promise<boolean>
  generateAutoSendScript: GenerateAutoSendScript
  generateFocusScript: (
    config: ReturnType<typeof toAutomationConfig>,
    composerToken?: string
  ) => Promise<string | null>
  generateWaitForSubmitReadyScript: (params: {
    config: ReturnType<typeof toAutomationConfig>
    options?: { timeoutMs?: number; settleMs?: number; minimumWaitMs?: number }
  }) => Promise<string | null>
  generateClickSendScript: (
    config: ReturnType<typeof toAutomationConfig>,
    composerNodeId?: string
  ) => Promise<string | null>
}

/**
 * Tüm ekleri sırayla tek mesaj olarak gönderir: prompt bir kez, tek submit.
 * Ekler arasında submit-ready doğrulaması yapılır; selector onarımı korunur.
 */
export async function executeImageSendPipeline(
  params: ImageSendPipelineParams
): Promise<SendImageResult> {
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
    appendPromptAfterPaste: shouldAppendPromptAfterPasteOption,
    imageDataUrls,
    effectiveAutoSend: shouldAutoSend,
    requestStartedAt,
    diagnostics,
    canUseContent,
    copyImageToClipboard,
    generateAutoSendScript,
    generateFocusScript,
    generateWaitForSubmitReadyScript,
    generateClickSendScript
  } = params

  if (imageDataUrls.length === 0) {
    return attachDiagnostics(
      { success: false, error: 'invalid_input' },
      diagnostics,
      requestStartedAt
    )
  }
  for (const url of imageDataUrls) {
    if (!url.startsWith('data:image/')) {
      Logger.error('[imageSend] Invalid image format')
      return attachDiagnostics(
        { success: false, error: 'invalid_image_format' },
        diagnostics,
        requestStartedAt
      )
    }
  }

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
    if (resolution.result.actualUrl) diagnostics.currentUrl = resolution.result.actualUrl
    return attachDiagnostics(resolution.result, diagnostics, requestStartedAt)
  }

  const resolved = resolution.resolved
  diagnostics.currentUrl = resolved.currentUrl
  const effectivePromptText = mergePromptText(activePromptText, promptText)
  // N görsel için bekleme bütçesi doğrusal ölçeklenir (tavanlı).
  const perImageWait = Math.max(
    resolved.aiConfig.imageWaitTime ?? IMAGE_UPLOAD_WAIT_DELAY,
    IMAGE_UPLOAD_WAIT_DELAY
  )
  // A single image keeps the configured budget; several images share one
  // linear budget with a cap so a bulk paste cannot stall for minutes.
  const minimumReadyWaitMs =
    imageDataUrls.length > 1 ? Math.min(perImageWait * imageDataUrls.length, 8000) : perImageWait
  const submitReadyTimeoutMs = minimumReadyWaitMs + IMAGE_SUBMIT_READY_TIMEOUT_BUFFER
  // Bütçe hazır-olma beklemesidir; keşif süresi ayrıca ölçülür.
  let hasPromptApplied = false

  /**
   * Hedefe **gerçekte ne bırakıldığı**, hatadan bağımsız olarak izlenir.
   *
   * `paste_failed` kodu ilk görselde dönerse hedef boştur (güvenli tekrar);
   * üçüncü görselde dönerse ilk ikisi kutunun içindedir (tekrar mükerrer
   * mesaj üretir). Aynı kod, iki farklı gerçeği anlattığı için karar hata
   * kodundan değil **buradan** okunur.
   */
  let stage: SendStage = 'not_started'

  /** Sonucu, o anki gerçek aşamayla birlikte döndürür. */
  const finish = (result: SendImageResult): SendImageResult => ({ ...result, stage })

  /** Hata dönüşü: o anki gerçek aşamayla, tek diagnostics zarfında. */
  const fail = (error: string): SendImageResult =>
    finish(attachDiagnostics({ success: false, error }, diagnostics, requestStartedAt))

  /** İptal dönüşü: üç kontrol noktasında da aynı sonuç ve o anki aşama. */
  const cancelledResult = (): SendImageResult => fail('cancelled')

  /** Yok edilmiş webview dönüşü: iki kontrol noktasında da aynı sonuç ve o anki aşama. */
  const webviewDestroyedResult = (): SendImageResult => fail('webview_destroyed')

  const failIfComposerUnsafe = async (): Promise<SendImageResult | null> => {
    if (!hasUsedCdpImages) return null
    if (!(await isComposerContinuityIntact(content, cdpComposerNodeId, resolved.currentUrl))) {
      diagnostics.classification = await classifyAiSendError('composer_changed')
      return fail('composer_changed')
    }
    if (
      !(await hasAttachmentsPersisted(
        content,
        cdpComposerNodeId,
        appliedFileNames,
        blobOnlyAttachments
      ))
    ) {
      diagnostics.classification = await classifyAiSendError('upload_incomplete')
      return fail('upload_incomplete')
    }
    return null
  }

  const reportRepair = () => {
    void reportSelectorRepair({
      aiConfig: resolved.aiConfig,
      currentUrl: resolved.currentUrl,
      diagnostics,
      queryClient,
      configCache
    })
  }

  const clipboard = createClipboardRestore(diagnostics)
  /** CDP geçici dosya kiraları; gönderim bitince (başarı/iptal fark etmez) bırakılır. */
  const cdpUploadTokens: string[] = []
  const appliedFileNames: string[] = []
  let blobOnlyAttachments = 0
  /** En az bir görsel CDP ile girdiyse bu gönderimde pano fallback'i kapanır. */
  let hasUsedCdpImages = false
  /** CDP kanıtlı uygulanmadıysa kalan görseller doğrudan pano yolunu kullanır. */
  let isCdpImageUnsupported = false
  /** Pano gerçekten ödünç alındıysa restore gerekir; CDP-only gönderimde gerekmez. */
  let hasBorrowedClipboard = false
  /**
   * CDP aktarımı denendiyse pano hiç ödünç alınmamış demektir; restore çağrısı
   * atlanır. Denenmediyse (örn. odak hatası) eski restore garantisi korunur.
   */
  let hasCdpTransferAttempted = false
  /** Odak betiğiyle çözülmüş composer'ın kimlik etiketi; CDP kapsamı bununla sınırlıdır. */
  let cdpComposerToken: string | null = null
  let cdpComposerNodeId: string | null = null
  /** Teslimat gözlemlenirse `consumed`; aksi halde muhafazakâr yaşam döngüsü. */
  let cdpUploadDisposition: 'consumed' | undefined

  try {
    try {
      if (content.isDestroyed?.() !== true && typeof content.focus === 'function') {
        await content.focus()
      }
    } catch (err) {
      reportSuppressedError('imageSend.contentFocus', { cause: err })
    }

    const initialComposerToken = createComposerToken()
    let taggedInitialToken: string | null = null
    const focusStep = await executePipelineStep<SendImageResult>({
      name: 'Focus',
      content,
      scheduledContent,
      diagnostics,
      requestStartedAt,
      canUseContent,
      generateScript: () =>
        generateFocusScript(toAutomationConfig(resolved.aiConfig), initialComposerToken),
      onTiming: (ms) => (diagnostics.timings.focusScriptGenerationMs = ms),
      onExecuteTiming: (ms) => (diagnostics.timings.focusExecuteJavaScriptMs = ms),
      onResult: (res) => {
        diagnostics.focusScript = cloneScriptDiagnostics(res?.diagnostics)
        taggedInitialToken = res?.composerToken ?? null
        if (taggedInitialToken === initialComposerToken) {
          cdpComposerNodeId = res?.composerNodeId ?? null
        }
      }
    })
    if (!focusStep.success) return finish(focusStep.error)
    cdpComposerToken = taggedInitialToken === initialComposerToken ? initialComposerToken : null
    if (!cdpComposerToken) cdpComposerNodeId = null

    // Tüm görseller sırayla yapıştırılır — ara submit yok.
    const pasteStartedAt = nowMs()
    for (let i = 0; i < imageDataUrls.length; i++) {
      const imageDataUrl = imageDataUrls[i]
      if (!canUseContent(content, scheduledContent)) return webviewDestroyedResult()

      // CDP yolu panosuzdur; kanıtlı uygulanmama yalnız hiçbiri uygulanmadıysa
      // pano yoluna düşürür, uygulanmış içerikte fallback yoktur.
      let hasCdpAppliedThisImage = false
      // Kimlik yalnızca odak betiğiyle bağlanır; öğe yenilenirse durulur.
      if (!isCdpImageUnsupported && cdpComposerToken && canUseCdpImage(content)) {
        if (isContentCancelled(content)) return cancelledResult()
        hasCdpTransferAttempted = true
        const cdpStartedAt = nowMs()
        const cdpResult = await applyImageViaCdp(
          content,
          imageDataUrl,
          cdpComposerToken,
          resolved.currentUrl
        )
        // Yalnızca gerçek CDP çağrısı başlatıldıysa işaretlenir: köprü çağrıyı
        // hiç başlatmadıysa (`null`) `cdpAttempted` true olmaz.
        if (cdpResult !== null) diagnostics.cdpAttempted = true
        else diagnostics.cdpFallbackReason = 'cdp_call_not_started'
        if (cdpResult !== null) {
          // Görsel aktarımının kendi doğrulama sonucu/nedeni: genel
          // `paste_not_applied` kodunun arkasındaki gerçek makine nedenini
          // teşhis için taşır. İçerik/prompt metni taşınmaz.
          diagnostics.cdpImageVerifyResult = cdpResult.verifyResult ?? null
          diagnostics.cdpImageReason = cdpResult.reason ?? null
        }
        diagnostics.timings.cdpTransferMs = roundMs(
          (diagnostics.timings.cdpTransferMs ?? 0) + (nowMs() - cdpStartedAt)
        )
        if (cdpResult?.uploadToken) cdpUploadTokens.push(cdpResult.uploadToken)
        if (cdpResult?.status === 'applied') {
          if (cdpResult.isBlobPreviewOnly) {
            blobOnlyAttachments += 1
          } else if (cdpResult.fileName) {
            appliedFileNames.push(cdpResult.fileName)
          }
        }
        if (cdpResult?.status === 'applied') {
          hasUsedCdpImages = true
          hasCdpAppliedThisImage = true
          diagnostics.transferEngine = 'cdp'
          diagnostics.imageTransferEngine = 'cdp'
          diagnostics.cdpFallbackReason = null
          stage = 'partial'
        } else if (cdpResult?.status === 'partial') {
          diagnostics.transferEngine = 'cdp'
          diagnostics.imageTransferEngine = 'cdp'
          diagnostics.cdpFallbackReason = null
          stage = 'partial'
          return fail('paste_failed')
        } else if (cdpResult?.status === 'uncertain') {
          diagnostics.transferEngine = 'cdp'
          diagnostics.imageTransferEngine = 'cdp'
          diagnostics.cdpFallbackReason = null
          if (!hasUsedCdpImages) stage = 'uncertain'
          return fail('paste_not_applied')
        } else if (cdpResult === null && hasUsedCdpImages) {
          diagnostics.transferEngine = 'cdp'
          diagnostics.imageTransferEngine = 'cdp'
          return fail('paste_not_applied')
        } else if (
          cdpResult &&
          (cdpResult.status === 'not_started' || cdpResult.status === 'unsupported')
        ) {
          // Terminal hedef değişiminde pano fallback'i yeni hedefe yazar; durulur.
          if (
            isTerminalCdpReason(cdpResult.reason) ||
            (content.getURL?.() && content.getURL() !== resolved.currentUrl)
          ) {
            diagnostics.classification = await classifyAiSendError('target_changed')
            return fail('target_changed')
          }
          if (hasUsedCdpImages) return fail('paste_failed')
          isCdpImageUnsupported = true
          diagnostics.cdpFallbackReason = cdpResult.reason ?? cdpResult.status
        }
      }

      if (!hasCdpAppliedThisImage) {
        if (!hasUsedCdpImages) {
          diagnostics.transferEngine = 'dom'
          diagnostics.imageTransferEngine = 'dom'
          if (!hasCdpTransferAttempted && diagnostics.cdpFallbackReason === undefined) {
            // CDP bu görselde hiç çağrılmadı: odak etiketi doğrulanamadıysa
            // ya da köprü yoksa nedeni teşhise yaz (sessiz düşüş yok).
            diagnostics.cdpAttempted = false
            diagnostics.cdpFallbackReason = cdpComposerToken
              ? 'cdp_bridge_unavailable'
              : 'composer_token_unverified'
          }
        }
        const releaseClipboardLease = await acquireClipboardLease()
        try {
          if (isContentCancelled(content)) return cancelledResult()
          hasBorrowedClipboard = true
          const hasCopied = await copyImageToClipboardWithRetry({
            copyImageToClipboard,
            imageDataUrl,
            // Tek gönderim = tek snapshot: tüm görseller aynı kapsamı taşır,
            // restore bir kez ve yalnızca bu gönderimin girdisini çözer.
            scope: clipboard.scopeId,
            diagnostics
          })
          if (!hasCopied) {
            return fail('clipboard_failed')
          }

          let hasPasteSuccess = false
          if (canUseContent(content, scheduledContent) && typeof content.paste === 'function') {
            // Pano yazımı asenkron: iptal/yeni gönderim araya girerse eski görsel
            // yeni taslağa karışır; iptal ayrıca denetlenir.
            if (isContentCancelled(content)) return cancelledResult()
            try {
              hasPasteSuccess = await content.paste()
            } catch (err) {
              reportSuppressedError('imageSend.nativePaste', { cause: err })
              // A rejected response does not prove that the paste did not occur.
              clipboard.markPasteCompleted()
              stage = 'uncertain'
              return fail('paste_not_applied')
            }
          }
          if (!hasPasteSuccess) {
            if (!canUseContent(content, scheduledContent)) return webviewDestroyedResult()
            // Native yanıt beklenirken de iptal edilebilir; fallback de hedefe yazar.
            if (isContentCancelled(content)) return cancelledResult()
            const hasFallbackSucceeded = await safeContentPaste(content, { skipNative: true })
            if (hasFallbackSucceeded === null) {
              clipboard.markPasteCompleted()
              stage = 'uncertain'
              return fail('paste_not_applied')
            }
            hasPasteSuccess = hasFallbackSucceeded
          }
          if (!hasPasteSuccess) {
            return fail('paste_failed')
          }
          // Bu görsel hedefte: sonraki her hata kısmi uygulamadır.
          stage = 'partial'
          // Even a later failure must leave the last paste time to read the clipboard.
          clipboard.markPasteCompleted()
        } finally {
          releaseClipboardLease()
        }
      }
      // Sıradaki ekten önce submit-ready ile gerçek hazır olma doğrulanır.
      if (i < imageDataUrls.length - 1) {
        const betweenPasteStep = await executePipelineStep<SendImageResult>({
          name: 'Paste_ready',
          content,
          scheduledContent,
          diagnostics,
          requestStartedAt,
          canUseContent,
          generateScript: () =>
            generateWaitForSubmitReadyScript({
              config: toAutomationConfig(resolved.aiConfig),
              options: {
                timeoutMs: Math.max(2000, perImageWait),
                settleMs: 300,
                minimumWaitMs: 300
              }
            }),
          onTiming: (ms) => {
            diagnostics.timings.submitReadyScriptGenerationMs = ms
          },
          onExecuteTiming: (ms) => {
            diagnostics.timings.submitReadyExecuteJavaScriptMs =
              (diagnostics.timings.submitReadyExecuteJavaScriptMs ?? 0) + ms
          },
          onResult: () => {
            // Ara adım: ek bir diagnostics alanı tutmaz.
          }
        })
        if (!betweenPasteStep.success) {
          // Yapıştırma sonrası alan hazır değil: kör bekleme yerine durulur.
          return finish(betweenPasteStep.error)
        }
      }
    }
    diagnostics.timings.pasteMs = roundMs(nowMs() - pasteStartedAt)
    // Restore arka planda başlar; `finally` aynı promise'i bekler (tek restore).
    if (hasBorrowedClipboard || !hasCdpTransferAttempted) void clipboard.restore()

    // Prompt yalnızca bir kez.
    if (effectivePromptText) {
      const refocusComposerToken = createComposerToken()
      let taggedRefocusToken: string | null = null
      let refocusComposerNodeId: string | null = null
      const refocusStep = await executePipelineStep<SendImageResult>({
        name: 'Focus',
        content,
        scheduledContent,
        diagnostics,
        requestStartedAt,
        canUseContent,
        generateScript: () =>
          generateFocusScript(toAutomationConfig(resolved.aiConfig), refocusComposerToken),
        onTiming: (ms) => (diagnostics.timings.refocusScriptGenerationMs = ms),
        onExecuteTiming: (ms) => (diagnostics.timings.refocusExecuteJavaScriptMs = ms),
        onResult: (res) => {
          diagnostics.refocusScript = cloneScriptDiagnostics(res?.diagnostics)
          taggedRefocusToken = res?.composerToken ?? null
          refocusComposerNodeId = res?.composerNodeId ?? null
        }
      })
      if (!refocusStep.success) return finish(refocusStep.error)

      await sleep(POST_PASTE_PROMPT_DELAY)
      diagnostics.timings.postPastePromptDelayMs = POST_PASTE_PROMPT_DELAY

      const shouldAppendPromptAfterPaste =
        resolved.aiConfig.appendPromptAfterPaste !== false &&
        shouldAppendPromptAfterPasteOption !== false

      // Görseller CDP ile girdiyse prompt da aynı kanalla eklenir; kanıtlı
      // uygulanmazsa DOM promptuna düşülür, partial/uncertain'da submit yok.
      let hasPromptAppliedViaCdp = false
      if (hasUsedCdpImages && canUseCdpText(content)) {
        if (isContentCancelled(content)) return cancelledResult()
        // Refocus farklı düğüm çözdüyse süreklilik kanıtlanamaz.
        if (
          cdpComposerNodeId &&
          refocusComposerNodeId &&
          cdpComposerNodeId !== refocusComposerNodeId
        ) {
          diagnostics.classification = await classifyAiSendError('composer_changed')
          return fail('composer_changed')
        }
        if (refocusComposerNodeId) cdpComposerNodeId = refocusComposerNodeId
        // Prompt kimliği refocus çözümlemesine bağlıdır.
        const promptComposerToken =
          taggedRefocusToken === refocusComposerToken ? refocusComposerToken : null
        if (promptComposerToken) cdpComposerToken = promptComposerToken
        hasCdpTransferAttempted = true
        const promptCdpStartedAt = nowMs()
        const promptCdpResult = promptComposerToken
          ? await applyTextViaCdp(
              content,
              effectivePromptText,
              shouldAppendPromptAfterPaste,
              promptComposerToken,
              resolved.currentUrl
            )
          : null
        // Yalnızca gerçek CDP çağrısı başlatıldıysa işaretlenir.
        if (promptCdpResult !== null) diagnostics.cdpAttempted = true
        diagnostics.timings.cdpTransferMs = roundMs(
          (diagnostics.timings.cdpTransferMs ?? 0) + (nowMs() - promptCdpStartedAt)
        )
        if (promptCdpResult?.status === 'applied') {
          hasPromptAppliedViaCdp = true
          diagnostics.textTransferEngine = 'cdp'
          diagnostics.cdpFallbackReason = null
          diagnostics.timings.textInputStrategy = 'cdp_insert_text'
          if (promptCdpResult.verifyResult) {
            diagnostics.timings.textVerifyResult = promptCdpResult.verifyResult
          }
        } else if (isTerminalCdpResult(promptCdpResult)) {
          diagnostics.classification = await classifyAiSendError('target_changed')
          return fail('target_changed')
        } else if (promptCdpResult?.status === 'partial') {
          diagnostics.classification = await classifyAiSendError('text_input_partial')
          return fail('text_input_partial')
        } else if (promptCdpResult?.status === 'uncertain') {
          stage = 'uncertain'
          diagnostics.classification = await classifyAiSendError('text_input_unverified')
          return fail('text_input_unverified')
        } else if (
          promptCdpResult &&
          (promptCdpResult.status === 'not_started' || promptCdpResult.status === 'unsupported')
        ) {
          // Kanıtlı uygulanmama: prompt DOM yoluyla yazılır, neden teşhise işlenir.
          diagnostics.cdpFallbackReason = promptCdpResult.reason ?? promptCdpResult.status
        } else if (!promptComposerToken) {
          diagnostics.cdpFallbackReason = 'composer_token_unverified'
        } else if (promptCdpResult === null) {
          diagnostics.cdpFallbackReason = 'cdp_call_not_started'
        }
      }

      if (hasUsedCdpImages && !hasPromptAppliedViaCdp) {
        if (isContentCancelled(content)) return cancelledResult()
        const continuityFailure = await failIfComposerUnsafe()
        if (continuityFailure) return continuityFailure
      }

      const promptStep = hasPromptAppliedViaCdp
        ? null
        : await executePipelineStep<SendImageResult>({
            name: 'Script',
            content,
            scheduledContent,
            diagnostics,
            requestStartedAt,
            canUseContent,
            generateScript: () =>
              generateAutoSendScript({
                config: toAutomationConfig(resolved.aiConfig),
                text: effectivePromptText,
                submit: false,
                append: shouldAppendPromptAfterPaste
              }),
            onTiming: (ms) => (diagnostics.timings.promptScriptGenerationMs = ms),
            onExecuteTiming: (ms) => (diagnostics.timings.promptExecuteJavaScriptMs = ms),
            onResult: (res) => {
              diagnostics.promptScript = cloneScriptDiagnostics(res?.diagnostics)
              recordScriptStageTimings(diagnostics, diagnostics.promptScript)
            }
          })
      if (promptStep && !promptStep.success) return finish(promptStep.error)

      if (!hasPromptAppliedViaCdp) {
        // Prompt CDP ile uygulanmadı; aşağıdaki DOM betiği yazdı.
        diagnostics.textTransferEngine = 'dom'
      }
      hasPromptApplied = true
      // Prompt da yazıldı: içerik hedefte tam olarak duruyor.
      stage = 'applied'
      if (!shouldAutoSend && !hasUsedCdpImages) {
        reportRepair()
        return finish(
          attachDiagnostics(
            { success: true, mode: 'paste_and_prompt', submitOutcome: 'input_only' },
            diagnostics,
            requestStartedAt
          )
        )
      }
    } else if (!shouldAutoSend && !hasUsedCdpImages) {
      reportRepair()
      stage = 'applied'
      return finish(
        attachDiagnostics(
          { success: true, mode: 'paste_only', submitOutcome: 'input_only' },
          diagnostics,
          requestStartedAt
        )
      )
    }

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
        clipboardRestored: !clipboard.pending,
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
      stage = 'applied'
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
        stage = 'uncertain'
        return fail('submit_unverified')
      }
      return fail('autosend_failed_draft_saved')
    }

    reportRepair()
    const submitOutcome = resolveSubmitOutcome(clickStep.scriptResult)
    // Submit-ready tek başına tüketim kanıtı değildir; dosyalar ancak teslimat
    // gözlemlendiğinde tüketilmiş sayılır.
    if (submitOutcome === 'observed') cdpUploadDisposition = 'consumed'
    stage = submitOutcome === 'delivery_unconfirmed' ? 'uncertain' : 'applied'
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
  } finally {
    // Restore'un kritik yolda beklettiği süre ayrıca ölçülür.
    const restoreWaitStartedAt = nowMs()
    // CDP-only'de pano ödünç alınmadı; CDP denenmediyse eski garanti korunur.
    if (hasBorrowedClipboard || !hasCdpTransferAttempted) {
      await clipboard.restore()
      diagnostics.timings.clipboardRestoreWaitMs = roundMs(nowMs() - restoreWaitStartedAt)
    } else {
      diagnostics.timings.clipboardRestoreWaitMs = 0
    }
    if (cdpUploadTokens.length > 0) {
      await Promise.all(
        cdpUploadTokens.map((token) => releaseCdpUpload(token, cdpUploadDisposition))
      )
    }
    if (cdpComposerToken) {
      await clearComposerTag(content, cdpComposerToken, cdpComposerNodeId)
    }
    // `finally` işleri toplam süreye dahildir.
    finalizeTotalMs(diagnostics, requestStartedAt)
  }
}
