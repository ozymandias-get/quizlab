import type { AiPlatform } from '@shared-core/types'
import type { AiContentController } from '@shared-core/types/aiContent'

import type { AiSendOptions } from '@features/ai'
import {
  createRecentAiWorkEntry,
  nowMs as diagNowMs,
  recordRecentAiWork,
  replaceRecentAiWork,
  roundMs as diagRoundMs,
  useAiSender
} from '@features/ai'

import type { AiSendResult, Tab } from '@app/providers/ai/types'
import { NO_SEND_RESULT } from '@app/providers/ai/types'
import { getElectronApi } from '@shared/lib/electronApi'
import { reportSuppressedError } from '@shared/lib/logger'

import { useCallback, useMemo } from 'react'

import { waitForContentReadyForSend } from './aiContentSendReadiness'
import { toErrorToastKey } from './errorToastKey'
import { useApiChatMessaging } from './useApiChatMessaging'

/**
 * İçerik hazırlık ve uçtan uca süreleri sonuca işler.
 *
 * `contentReadyMs` beklemesi `useAiSender`'ın `requestStartedAt`'inden **önce**
 * gerçekleşir; bu yüzden `totalMs`/`queueWaitMs` içinde görünmez ve ayrı bir
 * metrik olarak taşınır. `endToEndMs` ise kullanıcı gönderim eyleminin
 * başlangıcından (bu hazırlık dahil) sonuca kadar geçen süredir;
 * `contentReadyMs` onun içindedir ve ayrıca toplanmaz. Sonuç bir diagnostics
 * nesnesi getirmiyorsa (ör. `NO_SEND_RESULT` yedek sonucu) hiçbir şey
 * yapılmaz — paylaşılan sabit nesne mutate edilmez.
 */
function attachWebSendTimings(
  result: AiSendResult,
  contentReadyMs: number,
  endToEndMs: number
): AiSendResult {
  if (result.diagnostics) {
    result.diagnostics.timings.contentReadyMs = contentReadyMs
    result.diagnostics.timings.endToEndMs = endToEndMs
  }
  return result
}

const RECENT_URL_POLL_ATTEMPTS = 20
const RECENT_URL_POLL_INTERVAL_MS = 300

/**
 * Records the conversation a send landed in.
 *
 * The pipeline resolves the URL before submitting, so a brand-new chat is still
 * on the provider's landing page at that point. A provisional entry is stored
 * immediately (the user should see the card right away) and swapped for the
 * real conversation URL once the provider navigates. The swap is a background
 * task: it never delays the send result or the home page.
 */
async function captureRecentAiWork(
  modelId: string,
  tabId: string | undefined,
  baselineUrl: string | undefined,
  readLiveUrl: () => string | undefined,
  documentName?: string
): Promise<void> {
  if (modelId === 'api-chat') return

  const initialUrl = readLiveUrl() ?? baselineUrl
  const initialEntry = initialUrl
    ? createRecentAiWorkEntry(modelId, initialUrl, Date.now(), documentName)
    : null
  if (!initialEntry) return
  recordRecentAiWork(initialEntry)

  let finalUrl = initialEntry.url
  const api = getElectronApi()
  for (let attempt = 0; attempt < RECENT_URL_POLL_ATTEMPTS; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, RECENT_URL_POLL_INTERVAL_MS))
    const currentUrl =
      tabId && api?.aiView?.getUrl
        ? ((await api.aiView.getUrl({ viewId: tabId }).catch(() => null)) ?? readLiveUrl())
        : readLiveUrl()
    if (currentUrl && currentUrl !== initialEntry.url) {
      finalUrl = currentUrl
      break
    }
  }

  const finalEntry = createRecentAiWorkEntry(modelId, finalUrl, Date.now(), documentName)
  if (finalEntry) replaceRecentAiWork(initialEntry, finalEntry)
}

interface UseAiMessagingParams {
  getContentController: (tabId?: string) => AiContentController | null
  /** Reads the active tab, or undefined when there is none. */
  getActiveTab: () => Tab | undefined
  currentAI: string
  activeTabId: string
  autoSend: boolean
  aiRegistry: Record<string, AiPlatform>
  showWarning: (message: string, title?: string) => void
  openAiWorkspace: (modelId: string) => void
}

interface ContentSendContext {
  targetTab: Tab | undefined
  contentReadyMs: number
  endToEndStartedAt: number
}

/**
 * Başarılı gönderim **sessizdir**.
 *
 * İçerik hedefe ulaştığında kullanıcı zaten sonucu kendi gözüyle görür: site
 * kutusunda mesaj belirir, taslak kuyruğu boşalır, panel kapanır. Ek bir
 * "Gönderildi!" balonu aynı olayı ikinci kez anlatır ve gönderim sırasında
 * ekranın köşesini kapatarak bir sonraki adımı gizler. Bu yüzden bu katman
 * yalnızca **hatayı** konuşur; başarı sessizdir.
 */
export function useAiMessaging({
  getContentController,
  getActiveTab,
  currentAI,
  activeTabId,
  autoSend,
  aiRegistry,
  showWarning,
  openAiWorkspace
}: UseAiMessagingParams) {
  const contentRefProxy = useMemo(
    () => ({
      get current() {
        return getContentController()
      }
    }),
    [getContentController]
  )
  const {
    sendTextToAI: rawSendText,
    sendImageToAI: rawSendImage,
    sendBulkToAI: rawSendBulk,
    cancelOngoing
  } = useAiSender(contentRefProxy, currentAI, autoSend, aiRegistry, activeTabId)

  const apiChat = useApiChatMessaging({
    getActiveTab,
    autoSend,
    showWarning,
    openAiWorkspace
  })

  const waitForContentReady = useCallback(
    (timeoutMs = 10_000) => waitForContentReadyForSend(getContentController, timeoutMs),
    [getContentController]
  )

  /** `waitForContentReady` + ölçüm: ek IPC/log yok, yalnızca süre kaydı. */
  const waitForContentReadyMeasured = useCallback(async () => {
    const readyStartedAt = diagNowMs()
    const ready = await waitForContentReady()
    return { ready, contentReadyMs: diagRoundMs(diagNowMs() - readyStartedAt) }
  }, [waitForContentReady])

  /**
   * The part every site send shares: make sure a content controller exists,
   * wait for it, and freeze the tab and timings the send will report against.
   * Returns `null` after warning when the target never became ready.
   */
  const prepareContentSend = useCallback(
    async (notReadyMessage: string): Promise<ContentSendContext | null> => {
      // Uçtan uca ölçümün başlangıcı: içerik hazırlığı (`contentReadyMs`) bu
      // sürenin parçasıdır ve ayrıca toplanmaz.
      const endToEndStartedAt = diagNowMs()

      // For content-based models, ensure a content instance is available.
      // In normal split view, the user may not have an AI tab open yet.
      if (!getContentController()) {
        openAiWorkspace(currentAI)
      }
      const { ready: isReady, contentReadyMs } = await waitForContentReadyMeasured()
      if (!isReady) {
        reportSuppressedError('useAiMessaging.waitForContent', {
          cause: new Error(notReadyMessage)
        })
        showWarning('error_webview_not_ready')
        return null
      }

      return { targetTab: getActiveTab(), contentReadyMs, endToEndStartedAt }
    },
    [
      currentAI,
      getActiveTab,
      getContentController,
      openAiWorkspace,
      showWarning,
      waitForContentReadyMeasured
    ]
  )

  const finalizeContentSend = useCallback(
    (
      rawResult: AiSendResult | null | undefined,
      context: ContentSendContext,
      options: AiSendOptions | undefined
    ): AiSendResult => {
      const result = attachWebSendTimings(
        rawResult ?? NO_SEND_RESULT,
        context.contentReadyMs,
        diagRoundMs(diagNowMs() - context.endToEndStartedAt)
      )
      if (result.success) {
        void captureRecentAiWork(
          context.targetTab?.modelId ?? currentAI,
          context.targetTab?.id,
          result.diagnostics?.currentUrl,
          () => getContentController(context.targetTab?.id)?.getURL?.(),
          options?.sourceDocument?.name
        )
      }
      if (!result.success && result.error !== 'cancelled') {
        showWarning(toErrorToastKey(result.error))
      }
      return result
    },
    [currentAI, getContentController, showWarning]
  )

  const sendTextToAI = useCallback(
    async (text: string, options?: AiSendOptions): Promise<AiSendResult> => {
      if (currentAI === 'api-chat') return apiChat.sendText(text, options)

      const context = await prepareContentSend('Content did not become ready in time')
      if (!context) return { success: false, error: 'webview_not_ready' }
      return finalizeContentSend(await rawSendText(text, options), context, options)
    },
    [apiChat, currentAI, finalizeContentSend, prepareContentSend, rawSendText]
  )

  const sendImageToAI = useCallback(
    async (imageData: string, options?: AiSendOptions): Promise<AiSendResult> => {
      if (currentAI === 'api-chat') return apiChat.sendImage(imageData, options)

      const context = await prepareContentSend(
        'Content did not become ready in time for image send'
      )
      if (!context) return { success: false, error: 'webview_not_ready' }
      return finalizeContentSend(await rawSendImage(imageData, options), context, options)
    },
    [apiChat, currentAI, finalizeContentSend, prepareContentSend, rawSendImage]
  )

  /**
   * Tek mesajlık toplu gönderim: metin gövdesi + N görsel eki, tek prompt,
   * tek submit. Hedef sekme gönderim başında sabitlenir; gönderim sırasında
   * aktif sekme değişse bile içerik yanlış sekmeye gitmez.
   *
   * Bu, tek mesaj ilkesinin **yegane** uygulama noktasıdır: N ek, tek gövde,
   * tek submit. Sağlayıcı tek mesajda çoklu eki taşıyamıyorsa çağıran bunu
   * `bulk_not_supported` ile önceden reddeder (bkz. `bulkSendPlan`); burada
   * sessizce birden fazla mesaja bölme yapılmaz.
   */
  const sendBulkToAI = useCallback(
    async (imageDataUrls: string[], options?: AiSendOptions): Promise<AiSendResult> => {
      if (currentAI === 'api-chat') return apiChat.sendBulk(imageDataUrls, options)

      const context = await prepareContentSend('Content did not become ready in time for bulk send')
      if (!context) return { success: false, error: 'webview_not_ready' }
      if (!rawSendBulk) return { success: false, error: 'bulk_not_supported' }
      return finalizeContentSend(await rawSendBulk(imageDataUrls, options), context, options)
    },
    [apiChat, currentAI, finalizeContentSend, prepareContentSend, rawSendBulk]
  )

  return {
    sendTextToAI,
    sendImageToAI,
    sendBulkToAI,
    cancelOngoing
  }
}
