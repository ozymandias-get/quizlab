import type { AiPlatform } from '@shared-core/types'
import type { AiContentController } from '@shared-core/types/aiContent'

import {
  useGenerateAutoSendScript,
  useGenerateClickSendScript,
  useGenerateFocusScript,
  useGenerateWaitForSubmitReadyScript
} from '@platform/electron/api/useAutomationApi'
import { useCopyImageToClipboard } from '@platform/electron/api/useSystemApi'

import { useQueryClient } from '@tanstack/react-query'
import { type RefObject, useCallback, useRef } from 'react'

import {
  cancelContentSends,
  type ConfigCache,
  isContentUsable,
  queueForContent,
  type UseAiSenderReturn
} from '../lib/aiSenderSupport'
import { handlePipelineError } from '../lib/handlePipelineError'
import {
  attachDiagnostics,
  createSendDiagnostics,
  nowMs,
  roundMs
} from '../lib/send/sendDiagnostics'
import { resolveAutoSend } from '../lib/sendUtils'
import type {
  AiSendDiagnostics,
  AiSendOptions,
  SendImageResult,
  SendTextResult
} from '../model/types'
import { usePrompts } from './usePrompts'

/** A registry entry that satisfies the selector shape required by the send pipeline. */
type SenderRegistry = Record<string, AiPlatform>

/**
 * Pre-queue rejection envelope shared by both senders: no content to schedule
 * against (or nothing to send), so the result is final immediately but still
 * carries the diagnostics the queued path would have attached. The error
 * code stays caller-chosen — text distinguishes a missing view from empty
 * text, images report a single `invalid_input`.
 */
function failFast<T extends SendTextResult | SendImageResult>(
  error: string,
  diagnostics: AiSendDiagnostics,
  requestStartedAt: number
): Promise<T> {
  return Promise.resolve(
    attachDiagnostics({ success: false, error }, diagnostics, requestStartedAt) as T
  )
}

export function useAiSender(
  contentRef: RefObject<AiContentController | null>,
  currentAI: string,
  isAutoSend: boolean,
  aiRegistry: SenderRegistry | null,
  activeTabId?: string
): UseAiSenderReturn {
  const { activePromptText } = usePrompts()
  const queryClient = useQueryClient()
  const { mutateAsync: generateAutoSendScript } = useGenerateAutoSendScript()
  const { mutateAsync: generateFocusScriptMutation } = useGenerateFocusScript()
  // Odak betiği kimlik etiketini aynı betik içinde bağlar; pipeline'lar
  // (config, composerToken) imzası bekler.
  const generateFocusScript = useCallback(
    (config: Parameters<typeof generateFocusScriptMutation>[0]['config'], composerToken?: string) =>
      generateFocusScriptMutation({ config, composerToken }),
    [generateFocusScriptMutation]
  )
  const { mutateAsync: generateClickMutation } = useGenerateClickSendScript()
  const generateClickSendScript = useCallback(
    (config: Parameters<typeof generateClickMutation>[0]['config'], composerNodeId?: string) =>
      generateClickMutation({ config, composerNodeId }),
    [generateClickMutation]
  )
  const { mutateAsync: generateWaitForSubmitReadyScript } = useGenerateWaitForSubmitReadyScript()
  const { mutateAsync: copyImageToClipboardMutation } = useCopyImageToClipboard()
  /**
   * Panoya kopyalama sarmalı: her kopya bir `scope` taşır ki çoklu görsel
   * gönderiminin tüm kopyaları tek bir snapshot sahipliğinde birleşsin.
   */
  const copyImageToClipboard = useCallback(
    (imageDataUrl: string, scope?: string) =>
      copyImageToClipboardMutation({ dataUrl: imageDataUrl, scope }),
    [copyImageToClipboardMutation]
  )
  const configCache = useRef<ConfigCache>({ key: null, cache: null })

  const canUseContent = useCallback(
    (content: AiContentController, expected?: AiContentController | null) =>
      isContentUsable(contentRef, content, expected),
    [contentRef]
  )

  /**
   * Mevcut content'e bağlı tüm bekleyen/işleyen gönderimleri iptal eder.
   * Yeni bir istek tetiklendiğinde `queueForContent` zaten otomatik
   * çağırıyor; bu metod kullanıcının "iptal" butonuna basması durumunda
   * manuel tetikleme içindir.
   */
  const cancelOngoing = useCallback(() => {
    const content = contentRef.current
    if (content) cancelContentSends(content)
  }, [contentRef])

  /**
   * Runs one pipeline inside the content's send queue and fills the two timing
   * fields every send reports. The text and image paths differ only in the
   * pipeline they load, so this ordering, cancellation and error mapping live
   * here instead of being repeated in each public sender.
   */
  const executeQueued = useCallback(
    async <T extends SendTextResult | SendImageResult>(
      scheduledContent: AiContentController,
      diagnostics: AiSendDiagnostics,
      requestStartedAt: number,
      label: 'Text' | 'Image',
      run: (content: AiContentController) => Promise<T>
    ): Promise<T> => {
      const executeOnContent = async (content: AiContentController): Promise<T> => {
        diagnostics.timings.queueWaitMs = roundMs(nowMs() - requestStartedAt)
        const pipelineStartedAt = nowMs()
        try {
          return await run(content)
        } catch (error) {
          return handlePipelineError(error, diagnostics, requestStartedAt, `${label} pipeline`) as T
        } finally {
          // Kuyruk dışı pipeline süresi imzası: `totalMs ≈ queueWaitMs +
          // pipelineMs`. Ölçüm pipeline promise'i (finally/restore dahil)
          // çözüldükten sonra tamamlanır.
          diagnostics.timings.pipelineMs = roundMs(nowMs() - pipelineStartedAt)
        }
      }

      return queueForContent(scheduledContent, async () => {
        try {
          return await executeOnContent(scheduledContent)
        } catch (error) {
          return handlePipelineError(error, diagnostics, requestStartedAt, `${label} queue`) as T
        }
      })
    },
    []
  )

  const sendTextToAI = useCallback(
    (text: string, options: AiSendOptions = {}): Promise<SendTextResult> => {
      const scheduledContent = contentRef.current
      const requestStartedAt = nowMs()
      const shouldAutoSend = resolveAutoSend(isAutoSend, options)
      const diagnostics = createSendDiagnostics({
        pipeline: 'text',
        currentAI,
        activeTabId,
        autoSend: shouldAutoSend
      })

      if (!scheduledContent || !text.trim()) {
        return failFast(
          !scheduledContent ? 'webview_not_ready' : 'empty_text',
          diagnostics,
          requestStartedAt
        )
      }

      return executeQueued(
        scheduledContent,
        diagnostics,
        requestStartedAt,
        'Text',
        async (content) => {
          const { executeTextSendPipeline } = await import('../lib/send/textSendPipeline')
          return executeTextSendPipeline({
            contentRef,
            content,
            scheduledContent,
            aiRegistry,
            currentAI,
            queryClient,
            configCache: configCache.current,
            activePromptText,
            promptText: options.promptText,
            text,
            effectiveAutoSend: shouldAutoSend,
            requestStartedAt,
            diagnostics,
            canUseContent,
            generateAutoSendScript,
            generateFocusScript,
            generateClickSendScript
          })
        }
      )
    },
    [
      activePromptText,
      activeTabId,
      aiRegistry,
      isAutoSend,
      canUseContent,
      currentAI,
      executeQueued,
      generateAutoSendScript,
      generateClickSendScript,
      generateFocusScript,
      queryClient,
      contentRef
    ]
  )

  /**
   * Shared image/bulk send. `isInvalidInput` is computed by the wrappers so the
   * single-image path keeps returning `invalid_input` for an empty string while
   * the bulk path rejects an empty array; both otherwise use the same pipeline.
   */
  const sendImagesToAI = useCallback(
    (
      imageDataUrls: string[],
      options: AiSendOptions,
      isInvalidInput: boolean
    ): Promise<SendImageResult> => {
      const scheduledContent = contentRef.current
      const requestStartedAt = nowMs()
      const shouldAutoSend = resolveAutoSend(isAutoSend, options)
      const diagnostics = createSendDiagnostics({
        pipeline: 'image',
        currentAI,
        activeTabId,
        autoSend: shouldAutoSend
      })

      if (!scheduledContent || isInvalidInput) {
        return failFast('invalid_input', diagnostics, requestStartedAt)
      }

      return executeQueued(
        scheduledContent,
        diagnostics,
        requestStartedAt,
        'Image',
        async (content) => {
          const { executeImageSendPipeline } = await import('../lib/send/imageSendPipeline')
          return executeImageSendPipeline({
            contentRef,
            content,
            scheduledContent,
            aiRegistry,
            currentAI,
            queryClient,
            configCache: configCache.current,
            activePromptText,
            promptText: options.promptText,
            appendPromptAfterPaste: options.appendPromptAfterPaste,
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
          })
        }
      )
    },
    [
      activePromptText,
      activeTabId,
      aiRegistry,
      isAutoSend,
      canUseContent,
      copyImageToClipboard,
      currentAI,
      executeQueued,
      generateAutoSendScript,
      generateClickSendScript,
      generateFocusScript,
      generateWaitForSubmitReadyScript,
      queryClient,
      contentRef
    ]
  )

  const sendImageToAI = useCallback(
    (imageDataUrl: string, options: AiSendOptions = {}): Promise<SendImageResult> =>
      sendImagesToAI([imageDataUrl], options, !imageDataUrl.trim()),
    [sendImagesToAI]
  )

  const sendBulkToAI = useCallback(
    (imageDataUrls: string[], options: AiSendOptions = {}): Promise<SendImageResult> =>
      sendImagesToAI(imageDataUrls, options, imageDataUrls.length === 0),
    [sendImagesToAI]
  )

  return { sendTextToAI, sendImageToAI, sendBulkToAI, cancelOngoing }
}
