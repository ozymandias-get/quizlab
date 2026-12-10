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
  generateClickSendScript: (config: ReturnType<typeof toAutomationConfig>) => Promise<string | null>
}

/**
 * Bir veya daha çok görseli tek AI mesajı olarak gönderir: tüm ekler sırayla
 * yapıştırılır, prompt yalnızca bir kez eklenir, tek submit yapılır.
 *
 * Magic Selector onarım mekanizması korunur (tek rapor, fire-and-forget).
 * Görseller arasında sabit bekleme yoktur: her yapıştırmadan sonra submit-ready
 * betiği ile gerçek hazır olma doğrulaması yapılır, yalnızca alan hazırsa
 * sıradaki ek yapıştırılır. Submit'ten önce de tek bir submit-ready beklemesi
 * koşar (görsel sayısına göre ölçeklenir).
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
  // Not: bu bütçe element keşfi sonrasındaki hazır-olma beklemesidir. Butonun
  // geç oluşması (yavaş upload) ayrı keşif bütçesiyle desteklenir ve
  // `submitReadyElementLookupMs` olarak ölçülür.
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
  /** Aynı düğümün kalıcı kimliği; refocus'un farklı composer'a geçişini kanıtlar. */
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

    // Kimlik gönderim başına üretilir; odak betiği çözdüğü öğeyi aynı betik
    // içinde etiketler ve doğrulamasını döndürür.
    const initialComposerToken = createComposerToken()
    let taggedInitialToken: string | null = null
    let initialComposerNodeId: string | null = null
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
        initialComposerNodeId = res?.composerNodeId ?? null
      }
    })
    if (!focusStep.success) return finish(focusStep.error)
    cdpComposerToken = taggedInitialToken === initialComposerToken ? initialComposerToken : null
    cdpComposerNodeId = cdpComposerToken ? initialComposerNodeId : null

    // Tüm görseller sırayla yapıştırılır — ara submit yok.
    const pasteStartedAt = nowMs()
    for (let i = 0; i < imageDataUrls.length; i++) {
      const imageDataUrl = imageDataUrls[i]
      if (!canUseContent(content, scheduledContent)) return webviewDestroyedResult()

      // CDP yolu: görsel `DOM.setFileInputFiles` ile atanır, pano kullanılmaz.
      // Kanıtlı uygulanmama (not_started/unsupported) yalnızca hiçbir görsel
      // uygulanmadıysa pano yoluna düşürür; bir görsel bile girdiyse karışık
      // yol mükerrer riski taşır ve gönderim partial/uncertain ile biter.
      let hasCdpAppliedThisImage = false
      // Kimlik yalnızca odak betiğiyle bağlanır; döngü içinde yeniden
      // etiketleme yapılmaz. Öğe yenilenirse main token'ı bulamaz ve işlem
      // güvenli tarafta biter, başka composer'a geçilmez.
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
        diagnostics.timings.cdpTransferMs = roundMs(
          (diagnostics.timings.cdpTransferMs ?? 0) + (nowMs() - cdpStartedAt)
        )
        if (cdpResult?.uploadToken) cdpUploadTokens.push(cdpResult.uploadToken)
        if (cdpResult?.status === 'applied') {
          hasUsedCdpImages = true
          hasCdpAppliedThisImage = true
          diagnostics.transferEngine = 'cdp'
          stage = 'partial'
        } else if (cdpResult?.status === 'partial') {
          diagnostics.transferEngine = 'cdp'
          return fail('paste_failed')
        } else if (cdpResult?.status === 'uncertain') {
          diagnostics.transferEngine = 'cdp'
          if (!hasUsedCdpImages) stage = 'uncertain'
          return fail('paste_not_applied')
        } else if (cdpResult === null && hasUsedCdpImages) {
          diagnostics.transferEngine = 'cdp'
          return fail('paste_not_applied')
        } else if (
          cdpResult &&
          (cdpResult.status === 'not_started' || cdpResult.status === 'unsupported')
        ) {
          if (hasUsedCdpImages) return fail('paste_failed')
          isCdpImageUnsupported = true
        }
      }

      if (!hasCdpAppliedThisImage) {
        if (!hasUsedCdpImages) diagnostics.transferEngine = 'dom'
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
            // Pano yazımı asenkron: kullanıcı kopyalama sürerken iptal edebilir ya
            // da yeni bir gönderim başlatabilir. Bu noktada yapıştırmak, iptal
            // edilmiş isteğin görselini yeni taslağa sokar. `canUseContent`
            // yalnızca kimlik ve yok edilme durumunu kontrol eder; iptal ayrı bir
            // durumdur.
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
            // Native yapıştırma yanıtı beklenirken de iptal edilebilir; fallback de
            // hedefe içerik yazar.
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
          // Bu görsel hedefe girdi. Bundan sonraki **her** hata "kısmi uygulama"
          // anlamına gelir: aynı görselleri tekrar göndermek kutuda ikinci kopya
          // bırakır, bu yüzden aşama burada bir kez ve yükseltilerek sabitlenir.
          stage = 'partial'
          // Even a later failure must leave the last paste time to read the clipboard.
          clipboard.markPasteCompleted()
        } finally {
          releaseClipboardLease()
        }
      }
      // Site asenkron işliyorsa bir sonraki yapıştırmadan önce gerçek hazır
      // olma doğrulaması: sabit milisaniye beklemiyoruz. Submit-ready betiği
      // giriş alanının/butonun etkileşime hazır olduğunu DOM üzerinden doğrular
      // (MutationObserver ile), böylece her ek gerçekten işlendikten sonra
      // sıradaki yapıştırma yapılır.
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
          // Yapıştırma sonrası alan hazır değil: kör bekleme yerine dur.
          // Taslak korunur (caller), sessizce devam edilmez.
          return finish(betweenPasteStep.error)
        }
      }
    }
    diagnostics.timings.pasteMs = roundMs(nowMs() - pasteStartedAt)
    // Restore arka planda başlatılır; kritik yolda beklenmez. `finally` aynı
    // (memoize edilmiş) promise'i await eder: pano en fazla bir kez geri
    // yüklenir ve ilk hata yolunda bile garanti edilir. CDP-only gönderimde
    // pano hiç ödünç alınmadı, restore çağrısı da sahiplik kaydı aramaz.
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

      // Görseller CDP ile girdiyse prompt da aynı kanalla eklenir. Prompt
      // kanıtlı uygulanmadıysa DOM prompt betiğine düşülür: görseller taslakta
      // durur, prompt mükerrer yazılmaz. Partial/uncertain'da submit yapılmaz.
      let hasPromptAppliedViaCdp = false
      if (hasUsedCdpImages && canUseCdpText(content)) {
        if (isContentCancelled(content)) return cancelledResult()
        // Refocus farklı düğüm çözdü ve eski composer hâlâ yaşıyorsa durulur.
        if (
          initialComposerNodeId &&
          refocusComposerNodeId &&
          initialComposerNodeId !== refocusComposerNodeId
        ) {
          let isPreviousComposerAlive = true
          try {
            isPreviousComposerAlive =
              (await content.executeJavaScript(
                `document.querySelector('[data-quizlab-cdp-node="${initialComposerNodeId}"]') !== null`
              )) === true
          } catch {
            isPreviousComposerAlive = true
          }
          if (isPreviousComposerAlive) {
            diagnostics.classification = await classifyAiSendError('composer_changed')
            return fail('composer_changed')
          }
        }
        if (refocusComposerNodeId) cdpComposerNodeId = refocusComposerNodeId
        // Prompt kimliği refocus betiğinin çözümlemesine bağlıdır; eşleşme
        // yoksa CDP prompt denenmez ve DOM prompt betiği çalışır.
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
        diagnostics.timings.cdpTransferMs = roundMs(
          (diagnostics.timings.cdpTransferMs ?? 0) + (nowMs() - promptCdpStartedAt)
        )
        if (promptCdpResult?.status === 'applied') {
          hasPromptAppliedViaCdp = true
          diagnostics.timings.textInputStrategy = 'cdp_insert_text'
          if (promptCdpResult.verifyResult) {
            diagnostics.timings.textVerifyResult = promptCdpResult.verifyResult
          }
        } else if (promptCdpResult?.status === 'partial') {
          diagnostics.classification = await classifyAiSendError('text_input_partial')
          return fail('text_input_partial')
        } else if (promptCdpResult?.status === 'uncertain') {
          stage = 'uncertain'
          diagnostics.classification = await classifyAiSendError('text_input_unverified')
          return fail('text_input_unverified')
        }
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

    // CDP staged dönüş de submit-ready'den geçer (kabul ≠ yükleme tamamlanma);
    // legacy staged yol yukarıda dönmüştür.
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

    const clickStep = await executePipelineStep<SendImageResult>({
      name: 'Click',
      content,
      scheduledContent,
      diagnostics,
      requestStartedAt,
      canUseContent,
      generateScript: () => generateClickSendScript(toAutomationConfig(resolved.aiConfig)),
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
    // Restore'un kritik yolda gerçekten bloke ettiği süre ayrı ölçülür: settle
    // ve IPC arka planda başlatıldığı için bu sayı genelde ~0'dır ve paralel
    // kazancı (toplam restore süresi = clipboardRestoreMs) görünür kılar.
    const restoreWaitStartedAt = nowMs()
    // CDP-only gönderimde pano hiç ödünç alınmadı: restore çağrılmaz, kira
    // bırakımı ise main process'teki yaşam döngüsü kurallarına bağlıdır.
    // CDP hiç denenmediyse (odak hatası vb.) eski restore garantisi korunur.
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
    // `attachDiagnostics` çıkış anında hesaplanan totalMs'i ez: `finally`
    // (pano geri yükleme) pipeline'ın parçasıdır ve toplam süreye dahil olmalı.
    finalizeTotalMs(diagnostics, requestStartedAt)
  }
}
