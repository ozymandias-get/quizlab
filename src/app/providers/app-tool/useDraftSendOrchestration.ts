import type { AiSendOptions } from '@features/ai'
import { canConsumeDraftForSendResult, resolveAutoSend } from '@features/ai'

import { Logger } from '@shared/lib/logger'

import { type Dispatch, type SetStateAction, useCallback, useRef } from 'react'

import { canSupportSingleMessageBulk, planSingleMessageSend } from '../ai/bulkSendPlan'
import type { AiDraftItem, AiSendResult } from '../ai/types'
import { NO_SEND_RESULT } from '../ai/types'
import { blobUrlToDataUrl } from './appToolUtils'

interface UseDraftSendOrchestrationProps {
  autoSend: boolean
  /** Etkin sağlayıcı (model kimliği) — toplu görsel yetkisi burada sorulur. */
  providerId?: string
  sendTextToAI: (payload: string, options?: AiSendOptions) => Promise<AiSendResult>
  sendBulkToAI?: (imageDataUrls: string[], options?: AiSendOptions) => Promise<AiSendResult>
  pendingAiItemsRef: { current: AiDraftItem[] }
  setPendingAiItems: Dispatch<SetStateAction<AiDraftItem[]>>
}

/**
 * Taslak gönderim orkestrasyonu — tek mesaj ilkesiyle.
 *
 * - Metin + görsel karışık kuyruk tek AI kullanıcı mesajı olarak gönderilir:
 *   tüm görseller tek mesajın ekleri, prompt yalnızca bir kez, tek submit.
 * - Kayıtlı prompt pipeline içinde bir kez eklenir (activePromptText); burada
 *   tekrarlanmaz.
 * - Sağlayıcı çoklu görseli tek mesajda taşıyamıyorsa sessizce parçalanmaz:
 *   gönderim `bulk_not_supported` ile reddedilir, taslak korunur ve kullanıcıya
 *   açık bilgi verilir (caller toast'ı).
 * - Başarısızlıkta taslak korunur; yalnızca gerçekten işlenen öğeler kuyruktan
 *   düşer. Kısmi hazırlama (blob→dataURL) ile kısmi gönderim ayrıştırılır.
 * - Çift gönderim `sendingRef` ile engellenir; sekme sabitliği alt katmanda
 *   (useAiMessaging) garanti edilir.
 *
 * ## Snapshot sınırı
 *
 * `pendingAiItemsRef` **gönderim başındaki anlık kuyruk dizisidir**. İşlem
 * sürerken eklenen öğeler bu snapshot'a girmez, gönderilmez ve kuyrukta kalır;
 * kaldırılan öğeler `sentIdSet` filtresiyle zaten yok sayılır. Sonuç olarak
 * "başında kaç öğe vardı" ile "ekranda kaç öğe var" soruları birbirine karışmaz.
 *
 * Kuyruktan düşen öğelerin blob önizlemeleri `setPendingAiItems` üzerinden
 * **kuyruğun kendi temizlik yolundan** geçer; burada ikinci bir iptal kaynağı
 * tutulmaz (aynı URL'i iki katman sahiplenirse biri diğerinin önizlemesini
 * öldürürdü).
 */
interface SendRun {
  result: AiSendResult
  sentItemIds: string[]
}

/**
 * Taslağın hedefe **gerçekten devredildiği** sonuçlar.
 *
 * Karar tek bir ortak sözleşmeden (`canConsumeDraftForSendResult`) okunur:
 * Composer'ın "belirsiz/başarısız" saydığı bir sonuç burada asla taslak
 * tüketmez. `success` tek başına yeterli değildir; hata, güvensiz aşama,
 * doğrulanmamış veya bilinmeyen submit sonucu taslağı korur.
 */

function mergeNoteWithBody(note: string | undefined, body: string): string | undefined {
  const normalizedNote = note?.trim()
  if (!normalizedNote) return body || undefined
  if (!body) return normalizedNote
  return `${normalizedNote}\n\n${body}`
}

/** One card row per conversation: multiple files collapse to a short label. */
function collectDocumentName(items: readonly AiDraftItem[]): string | undefined {
  const names = [
    ...new Set(
      items
        .map((item) => item.source?.docName?.trim())
        .filter((name): name is string => Boolean(name))
    )
  ]
  if (names.length === 0) return undefined
  return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`
}

/**
 * Başarısız gönderimin makine nedenini tek satırda görünür kılar.
 * Yalnızca hata/aşama/Cdp nedeni gibi kodlar taşınır; prompt metni, görsel
 * içeriği veya kullanıcı verisi loglanmaz.
 */
function describeSendFailure(result: AiSendResult): string {
  const parts = [result.error ?? 'unknown_error']
  if (result.stage) parts.push(`stage=${result.stage}`)
  const reason = result.diagnostics?.cdpImageReason
  if (reason) parts.push(`reason=${reason}`)
  const verify = result.diagnostics?.cdpImageVerifyResult
  if (verify) parts.push(`verify=${verify}`)
  return parts.join(' ')
}

export function useDraftSendOrchestration({
  autoSend: isAutoSend,
  providerId,
  sendTextToAI,
  sendBulkToAI,
  pendingAiItemsRef,
  setPendingAiItems
}: UseDraftSendOrchestrationProps) {
  const sendingRef = useRef(false)
  const autoSendRef = useRef(isAutoSend)
  autoSendRef.current = isAutoSend

  const executeSingleMessageSend = useCallback(
    async (items: AiDraftItem[], options?: AiSendOptions): Promise<SendRun> => {
      if (items.length === 0) {
        return { result: { success: false, error: 'invalid_input' }, sentItemIds: [] }
      }
      const isEffectiveAutoSend = resolveAutoSend(autoSendRef.current, options)
      const plan = planSingleMessageSend(items)
      if (!plan) {
        return { result: { success: false, error: 'invalid_input' }, sentItemIds: [] }
      }

      const combinedPrompt = mergeNoteWithBody(options?.promptText, plan.combinedBody)
      if (!combinedPrompt && plan.images.length === 0) {
        return { result: { success: false, error: 'invalid_input' }, sentItemIds: [] }
      }
      const documentName =
        collectDocumentName(items) ?? options?.sourceDocument?.name?.trim() ?? undefined
      const sourceDocument = documentName ? { sourceDocument: { name: documentName } } : {}

      // Sonuç **olduğu gibi** taşınır: `submitOutcome` ve diagnostics üst
      // katmanın güvenli devam kararı için gereklidir. Yeniden kurmak,
      // "teslimat doğrulanamadı" bilgisini `success: true`ın arkasında saklardı.
      const finishSingleSend = (sendResult: AiSendResult, failureLog: string): SendRun => {
        if (!sendResult.success) {
          if (sendResult.error !== 'webview_not_ready') {
            Logger.warn(`${failureLog} (${describeSendFailure(sendResult)})`, sendResult)
          }
          return { result: sendResult, sentItemIds: [] }
        }
        return {
          result: sendResult,
          sentItemIds: canConsumeDraftForSendResult(sendResult) ? plan.itemIds : []
        }
      }

      // Görsel yoksa tek metin gönderimi (tek submit, tek prompt).
      if (plan.images.length === 0) {
        const sendResult =
          (await sendTextToAI(combinedPrompt ?? '', {
            autoSend: isEffectiveAutoSend,
            ...sourceDocument
          })) ?? NO_SEND_RESULT
        return finishSingleSend(sendResult, '[DraftOrchestration] Single-message text send failed')
      }

      // Görsel(ler) var: tek mesaj + N ek + tek prompt + tek submit.
      // Sağlayıcı yetkisi gerçek uyumluluk modelinden sorulur; bilinmeyen
      // sağlayıcı asla destekleniyor sayılmaz.
      if (!canSupportSingleMessageBulk(providerId ?? '', plan.images.length) || !sendBulkToAI) {
        // Sessiz bölme YAPILMAZ: taslak korunur, kullanıcıya açık bilgi verilir.
        // Onaylı alternatif, kullanıcı öğeleri tek tek çıkarmaya karar verdiğinde
        // tek görsel yoluyla (yukarıdaki metin yolu gibi) sunulur.
        Logger.warn(
          `[DraftOrchestration] Bulk unsupported for provider "${providerId ?? ''}" with ${plan.images.length} images; draft kept`
        )
        return { result: { success: false, error: 'bulk_not_supported' }, sentItemIds: [] }
      }

      // Blob URL'leri data URL'e çevir (hazırlama aşaması; gönderimden ayrı).
      const imageDataUrls: string[] = []
      for (const img of plan.images) {
        let dataUrl = img.dataUrl
        if (!dataUrl && img.blobUrl) {
          try {
            dataUrl = await blobUrlToDataUrl(img.blobUrl)
          } catch (err) {
            Logger.error('[DraftOrchestration] Failed to convert blob URL:', err)
            return { result: { success: false, error: 'invalid_image_format' }, sentItemIds: [] }
          }
        }
        if (!dataUrl) {
          return { result: { success: false, error: 'invalid_input' }, sentItemIds: [] }
        }
        imageDataUrls.push(dataUrl)
      }

      const sendResult =
        (await sendBulkToAI(imageDataUrls, {
          autoSend: isEffectiveAutoSend,
          promptText: combinedPrompt,
          ...sourceDocument
        })) ?? NO_SEND_RESULT

      return finishSingleSend(sendResult, '[DraftOrchestration] Single-message bulk send failed')
    },
    [providerId, sendBulkToAI, sendTextToAI]
  )

  const sendPendingAiItems = useCallback(
    async (options?: AiSendOptions): Promise<AiSendResult> => {
      if (sendingRef.current) {
        return { success: false, error: 'send_in_progress' }
      }

      // Gönderim **anındaki** kuyruk snapshot'ıdır: işlem sürerken eklenen
      // öğeler bu diziye girmez, bu yüzden onlar gönderilmez ve kuyrukta kalır.
      const items = pendingAiItemsRef.current
      if (items.length === 0) {
        return { success: false, error: 'invalid_input' }
      }

      sendingRef.current = true
      try {
        const { result, sentItemIds } = await executeSingleMessageSend(items, options)

        if (sentItemIds.length > 0) {
          // Kuyruğun kendi yazma yolu: kaynak (blob) temizliği de onun kuralına
          // uyar, burada ikinci bir iptal kaynağı tutulmaz.
          const sentIdSet = new Set(sentItemIds)
          setPendingAiItems((current) => current.filter((draft) => !sentIdSet.has(draft.id)))
        }

        if (!result.success && result.error !== 'webview_not_ready') {
          Logger.error(
            `[DraftOrchestration] Failed to send pending items (${describeSendFailure(result)}):`,
            result
          )
        }

        return result
      } finally {
        sendingRef.current = false
      }
    },
    [executeSingleMessageSend, pendingAiItemsRef, setPendingAiItems]
  )

  return {
    sendPendingAiItems
  }
}
