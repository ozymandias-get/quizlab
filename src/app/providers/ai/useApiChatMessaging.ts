import type * as AiFeatureModule from '@features/ai'
import type { AiSendOptions } from '@features/ai'
import { prepareImageForUpload, resolveAutoSend } from '@features/ai'

import { ensureErrorMessage } from '@shared/lib/errorUtils'
import { reportSuppressedError } from '@shared/lib/logger'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { toErrorToastKey } from './errorToastKey'
import {
  cancelScheduledApiChatSends,
  scheduleApiChatSend,
  waitForApiChatTab
} from './lib/apiChatSend'
import {
  type ApiChatStaging,
  type ChatUiStateReader,
  createApiChatStaging,
  hasStagedMutations,
  rollbackApiChatStaging,
  stageApiChatAttachments,
  stageApiChatInput
} from './lib/apiChatStaging'
import type { AiSendResult, Tab } from './types'

let chatUiStoreModule: typeof AiFeatureModule | null = null

async function getChatUiStore() {
  if (!chatUiStoreModule) {
    chatUiStoreModule = await import('@features/ai')
  }
  return chatUiStoreModule.useChatUiStore
}

/**
 * Telafiyi çalıştırır ve **sonucunu** gönderim sonucuna işler.
 *
 * Telafi `void` sayılırsa üst katman "hedef temizlendi" varsayar ve kısmen
 * geri alınmış bir gönderimi yeniden ekler. Oysa:
 *
 * - Tam telafi → hedef eski halinde, `not_started`; otomatik tekrar güvenli.
 * - Kısmi telafi / kullanıcı değişikliği → hedefte bizim içerikten bir şey
 *   duruyor. Otomatik tekrar mükerrer mesaj üretir; sonuç `partial` olarak
 *   işaretlenir ve üst katman kullanıcıyı bilgilendirir.
 *
 * ## Telafi teslim bilgisini taşıyamaz
 *
 * Bu fonksiyon **yalnızca composer'ı** telafi eder: girdi kutusuna yazdığı
 * metni ve eklenti listesine eklediği kopyaları. Transcript'e yazılan kullanıcı
 * mesajının telafisi **yoktur** — o mesaj kullanıcının kendi gönderimidir.
 *
 * Bu yüzden teslimin aşaması `uncertain` (belirsiz) ise, composer telafisi tam
 * olsa bile sonuç `not_started`'a indirgenmez. Aksi halde şu akış yanlış
 * karar verirdi:
 *
 * 1. metin yazıldı, kullanıcı mesajı transcript'e girdi, kutu temizlendi;
 * 2. istek hata verdi → `uncertain`;
 * 3. telafi kutuya "yazılan metin kalmadı" diye baktı, temiz buldu, tam telafi
 *    dedi ve aşamayı `not_started` yaptı;
 * 4. otomatik tekrar açıldı → transcript'te **ikinci** kullanıcı mesajı.
 *
 * Aşama hiçbir koşulda **daha güvenli** bir değere inemez; telafi yalnızca
 * "kesin başarısızlık" ile "kısmi uygulama" arasındaki farkı kapatır.
 */
function withRollback(
  read: ChatUiStateReader | null,
  tabId: string,
  staging: ApiChatStaging,
  result: AiSendResult
): AiSendResult {
  if (!read || !hasStagedMutations(staging)) return result
  const deliveryStage = result.stage ?? 'not_started'
  // Belirsiz teslim, telafiyle belirsizliğe dönüşmez: transcript'te ne olduğunu
  // bilmiyoruz ve composer'da neyin kaldığı bunu **kanıtlamaz**.
  if (deliveryStage === 'uncertain') {
    return { ...result, stage: 'uncertain' }
  }
  const rollback = rollbackApiChatStaging(read, tabId, staging)
  if (rollback === 'fully_reverted') {
    // Geri alma tamam: composer hedefe bizim bıraktığımız bir şey taşımıyor.
    return { ...result, stage: deliveryStage === 'not_started' ? 'not_started' : 'partial' }
  }
  return { ...result, stage: 'partial' }
}

interface UseApiChatMessagingParams {
  /** Reads the active tab, or undefined when there is none. */
  getActiveTab: () => Tab | undefined
  autoSend: boolean
  showWarning: (message: string, title?: string) => void
  openAiWorkspace: (modelId: string) => void
}

/**
 * The api-chat half of the send surface.
 *
 * Unlike a site send, this path never touches a managed `WebContentsView`: it
 * writes into the chat store, then schedules the same store-backed request.
 * Staging and rollback therefore belong to this module, not to the DOM send
 * pipeline, and the two paths cannot share a "delivery" abstraction without
 * lying about what either one can prove.
 */
export function useApiChatMessaging({
  getActiveTab,
  autoSend,
  showWarning,
  openAiWorkspace
}: UseApiChatMessagingParams) {
  const { t } = useTranslation()
  const sendTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const timeoutRef = sendTimeoutRef
    return () => {
      // Settle any awaiting senders instead of leaving their promises pending.
      cancelScheduledApiChatSends(timeoutRef)
    }
  }, [])

  const ensureApiChatTab = useCallback(async () => {
    // The active tab is not necessarily an api-chat tab. Attaching to a PDF or
    // content tab id writes the image into per-tab state that no composer
    // reads, so the send then reports success while nothing is ever delivered.
    const activeTab = getActiveTab()
    if (activeTab?.modelId === 'api-chat') return activeTab.id
    openAiWorkspace('api-chat')
    // Return the id of the tab the poll actually found. The caller may have
    // replaced the active tab between the render and this call, so a captured
    // active tab id would name the tab that was active before the open.
    return waitForApiChatTab(() => {
      const tab = getActiveTab()
      return tab?.modelId === 'api-chat' ? tab.id : ''
    })
  }, [getActiveTab, openAiWorkspace])

  const handleApiChatSendResult = useCallback(
    (result: { success: boolean; error?: string }) => {
      if (!result.success && result.error && result.error !== 'empty_message') {
        reportSuppressedError('useApiChatMessaging.apiChatSend', {
          cause: new Error(result.error)
        })
        showWarning(toErrorToastKey(result.error))
      }
    },
    [showWarning]
  )

  /**
   * api-chat için hazırlama + teslim + **telafi**.
   *
   * api-chat deposu üzerinden çalıştığı için içerik önce kutuya/ek
   * listesine **yazılır**, sonra istek atılır. Yazma ile istek arasında bir hata
   * olursa (görsel hazırlanamadı, ağ hatası) yazılan içerik yerinde kalır ve
   * "Tekrar gönder" aynı görselleri ikinci kez ekler — tek mesaj isteği sessizce
   * iki mesaja dönüşür. Bu fonksiyon, hazırlanan parçaların **kendi kaydını**
   * tutar ve yalnızca kesin başarısızlıkta onları geri alır.
   *
   * Görseller önce hazırlanıp sonra topluca eklenir: 3 görselin 2.'si
   * hazırlanamazsa hiçbiri eklenmemiş olur, yarım ek bırakılmaz.
   *
   * ## Telafi ne zaman yapılır
   *
   * Karar bir "hazırlandı" bayrağıyla değil, **işlem günlüğünde kayıt
   * olup olmamasıyla** verilir: `stageApiChat*` her mutasyonu uygulamadan
   * önce kaydeder, bu yüzden hazırlama ortasında oluşan bir hata telafiyi
   * atlamaz.
   *
   * İptal iki farklı gerçektir ve tek bir kodla temsil edilemez:
   * debounce kuyruğunda iptal (`cancelled_before_send`) hiçbir istek atmadı —
   * telafi hem güvenli hem gereklidir; istek atıldıktan sonra iptal
   * (`cancelled`) teslimi belirsiz bırakır — telafi yapılmaz ve otomatik
   * tekrar engellenir.
   *
   * Telafi sonucu **boş döndürülmez**: tam/kısmi/kullanıcı değişikliği
   * nedeniyle geri alınamama bilgisi üst katmana taşınır, böylece kısmen
   * geri alınmış bir gönderim yeniden eklenmez.
   */
  const runApiChatSend = useCallback(
    async (
      tabId: string,
      prepare: (
        read: ChatUiStateReader,
        staging: ApiChatStaging
      ) => Promise<{ error: string } | null>,
      effectiveAutoSend: boolean
    ): Promise<AiSendResult> => {
      let read: ChatUiStateReader | null = null
      const staging = createApiChatStaging()
      try {
        const UiStore = await getChatUiStore()
        read = () => UiStore.getState()
        const rejected = await prepare(read, staging)
        if (rejected) {
          // Hazırlama reddedildi ama kısmi mutasyon bırakmış olabilir.
          return withRollback(read, tabId, staging, { success: false, error: rejected.error })
        }

        if (!effectiveAutoSend) {
          // Auto-send kapalı: içerik hazırlandı, kullanıcı gönderir. "staged"
          // bir teslim iddiası değildir; bu yüzden temizlik de yapılmaz.
          return { success: true, mode: 'staged', stage: 'applied' }
        }

        const result = await scheduleApiChatSend(tabId, sendTimeoutRef)
        // `cancelled`: istek atıldıktan sonra durdu. İçerik zaten transcript'e
        // yazılmış olabilir; geri almak ikinci bir kopya üretirdi. Otomatik
        // tekrar da engellenir (`stage: 'uncertain'`).
        if (!result.success && result.error !== 'cancelled') {
          // Kesin başarısızlık: telafi çalıştırılır ve **sonucu** gönderim
          // sonucuna işlenir. `handleApiChatSendResult` bilinçli olarak
          // *önce* çağrılır: bu dönüş onu atlasa, API hatası hiçbir yerde
          // konuşmaz (yalnızca `cancelled` ve başarı bu satıra ulaşırdı).
          handleApiChatSendResult(result)
          return withRollback(read, tabId, staging, result)
        }
        handleApiChatSendResult(result)
        return result
      } catch (err) {
        return withRollback(read, tabId, staging, {
          success: false,
          error: ensureErrorMessage(err, 'send_failed')
        })
      }
    },
    [handleApiChatSendResult]
  )

  /** Eklerin tek başına anlamsız kalmaması için kullanılan tohum talimat. */
  const imageOnlySeed = useCallback(
    (count: number) => t('ai_send_image_only_prompt', { count: Math.max(1, count) }),
    [t]
  )

  const sendText = useCallback(
    async (text: string, options?: AiSendOptions): Promise<AiSendResult> => {
      const tabId = await ensureApiChatTab()
      if (!tabId) return { success: false, error: 'webview_not_ready' }

      const effectiveAutoSend = resolveAutoSend(autoSend, options)
      return runApiChatSend(
        tabId,
        async (read, staging) => {
          // The source header travels in `promptText`; the content pipelines
          // prepend it to the body, so the api-chat path has to do the same
          // instead of dropping it. The text is appended to the box: nothing
          // the user already typed is overwritten.
          const sourceHeader = options?.promptText?.trim()
          stageApiChatInput(
            staging,
            read,
            tabId,
            sourceHeader ? `${sourceHeader}\n\n${text}` : text
          )
          return null
        },
        effectiveAutoSend
      )
    },
    [autoSend, ensureApiChatTab, runApiChatSend]
  )

  const sendImage = useCallback(
    async (imageData: string, options?: AiSendOptions): Promise<AiSendResult> => {
      const tabId = await ensureApiChatTab()
      if (!tabId) return { success: false, error: 'webview_not_ready' }

      // The api-chat branch stores the string verbatim as an `image_url.url`. A
      // blob: or http(s): source cannot be resolved by the provider, so reject
      // it here instead of failing the whole request later. Mirrors the guard
      // in the content image pipeline.
      if (!imageData.startsWith('data:image/')) {
        reportSuppressedError('useApiChatMessaging.apiChatImage', {
          cause: new Error('unsupported image source')
        })
        showWarning(toErrorToastKey('invalid_image_format'))
        return { success: false, error: 'invalid_image_format' }
      }

      const effectiveAutoSend = resolveAutoSend(autoSend, options)
      return runApiChatSend(
        tabId,
        async (read, staging) => {
          // Sayfa yakalamaları 4x ölçekte gelir ve base64 ile şişer; api-chat
          // gövde bütçesine sığması için önce küçültülür. Hazırlama başarısız
          // olursa hiçbir şey yazılmamış olur.
          const prepared = await prepareImageForUpload(imageData)
          stageApiChatAttachments(staging, read, tabId, [prepared])
          // Not yoksa, eklerin tek başına anlamsız kalmaması için kısa bir
          // tohum talimatı yazılır — yalnızca kutu boşsa.
          stageApiChatInput(staging, read, tabId, options?.promptText, imageOnlySeed(1))
          return null
        },
        effectiveAutoSend
      )
    },
    [autoSend, ensureApiChatTab, imageOnlySeed, runApiChatSend, showWarning]
  )

  const sendBulk = useCallback(
    async (imageDataUrls: string[], options?: AiSendOptions): Promise<AiSendResult> => {
      const tabId = await ensureApiChatTab()
      if (!tabId) return { success: false, error: 'webview_not_ready' }

      for (const url of imageDataUrls) {
        if (!url.startsWith('data:image/')) {
          return { success: false, error: 'invalid_image_format' }
        }
      }

      const effectiveAutoSend = resolveAutoSend(autoSend, options)
      return runApiChatSend(
        tabId,
        async (read, staging) => {
          // **Önce** hepsini hazırla: 3. görsel hazırlanamazsa 1. ve 2.
          // eklenmiş olmaz. Kısmi ek bırakmak, yeniden denemede mükerrer
          // ek üretirdi.
          const prepared: string[] = []
          for (const url of imageDataUrls) {
            prepared.push(await prepareImageForUpload(url))
          }
          stageApiChatAttachments(staging, read, tabId, prepared)
          stageApiChatInput(
            staging,
            read,
            tabId,
            options?.promptText,
            imageOnlySeed(prepared.length)
          )
          return null
        },
        effectiveAutoSend
      )
    },
    [autoSend, ensureApiChatTab, imageOnlySeed, runApiChatSend]
  )

  return useMemo(() => ({ sendText, sendImage, sendBulk }), [sendBulk, sendImage, sendText])
}
