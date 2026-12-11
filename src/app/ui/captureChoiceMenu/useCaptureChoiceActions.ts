import type { AiSendOptions } from '@features/ai'
import type { SelectionMenuFeedback } from '@features/pdf'

import { buildImageSourceHeader, buildTextSourceHeader } from '@app/providers/ai/pdfSource'
import type { AiSendResult } from '@app/providers/ai/types'
import { blobUrlToDataUrl } from '@app/providers/app-tool/appToolUtils'
import type {
  PendingAreaCapture,
  PendingFullPageCapture,
  PendingFullPageTextCapture
} from '@app/providers/app-tool/useScreenshotPipeline'

import { type Dispatch, type RefObject, type SetStateAction, useCallback } from 'react'

interface UseCaptureChoiceActionsOptions {
  /** Ebeveynde render sırasında güncellenen bekleyen-yakalama ref'leri (referansla alınır). */
  pendingAreaRef: RefObject<PendingAreaCapture | null>
  pendingFullPageRef: RefObject<PendingFullPageCapture | null>
  pendingTextRef: RefObject<PendingFullPageTextCapture | null>
  pendingKey: string | null
  feedback: SelectionMenuFeedback
  showFeedbackFor: (next: SelectionMenuFeedback, afterMs: number) => void
  setFeedback: Dispatch<SetStateAction<SelectionMenuFeedback>>
  feedbackTimerRef: RefObject<ReturnType<typeof setTimeout> | null>
  setHiddenCaptureId: Dispatch<SetStateAction<string | null>>
  /** Senkron gönderim kilidi; nesne ebeveynde yaşar, kanca yalnızca okur/yazar. */
  sendingRef: RefObject<string | null>
  setSendingCaptureId: Dispatch<SetStateAction<string | null>>
  retainCaptureSource: (id: string) => void
  releaseCaptureSource: (id: string) => void
  dismissPendingArea: () => void
  dismissPendingFullPage: () => void
  dismissPendingFullPageText: () => void
  sendTextDirectToAi: (text: string, options?: AiSendOptions) => Promise<AiSendResult>
  sendImageDirectToAi: (dataUrl: string, options?: AiSendOptions) => Promise<AiSendResult>
}

/**
 * Karar menüsünün gönderme/kapatma akışı — `CaptureChoiceMenu`'den birebir taşındı.
 *
 * Yakalama kimliği **kaynak değil**, yakalamanın `id`'sidir: her asenkron sonuç
 * yalnızca kendi yakalamasına dokunur, kaynak gönderim bitmeden serbest
 * bırakılmaz, gönderim sürerken kapatma yalnızca görünümü gizler. State ve
 * ref sahipliği ebeveynde kalır; bu kanca onları referansla alır ve yalnızca
 * üç olay işleyicisini (`toSendableDataUrl` iç yardımcıdır) döndürür. Kanca
 * sırası ve bağımlılık dizileri ebeveyndeki özgün dizilimle aynıdır.
 */
export function useCaptureChoiceActions({
  pendingAreaRef,
  pendingFullPageRef,
  pendingTextRef,
  pendingKey,
  feedback,
  showFeedbackFor,
  setFeedback,
  feedbackTimerRef,
  setHiddenCaptureId,
  sendingRef,
  setSendingCaptureId,
  retainCaptureSource,
  releaseCaptureSource,
  dismissPendingArea,
  dismissPendingFullPage,
  dismissPendingFullPageText,
  sendTextDirectToAi,
  sendImageDirectToAi
}: UseCaptureChoiceActionsOptions) {
  /**
   * Gönderim girdisinin beklediği formata getirir.
   *
   * Tam sayfa yakalamasının fallback yolları `blob:` URL'i üretebilir; API
   * Chat ve görsel pipeline'ları ise yalnızca `data:image/` kabul eder.
   * Dönüşüm **tek yerde**, gönderimden hemen önce yapılır — görsel sessizce
   * kaybolmaz, dönüşüm hatası kullanıcıya gerçek bir hata olarak döner.
   */
  const toSendableDataUrl = useCallback(async (source: string) => {
    if (!source.startsWith('blob:')) return source
    return blobUrlToDataUrl(source)
  }, [])

  // Bağımlılık dizilerindeki ref/setter girişleri, ebeveynde kimlikleri sabit
  // değerlerdir; listelenmeleri callback'in yeniden oluşturulma anlarını değiştirmez.
  const handleSendDirect = useCallback(async () => {
    const area = pendingAreaRef.current
    const fullPage = pendingFullPageRef.current
    const textCapture = pendingTextRef.current
    const capture = area ?? fullPage ?? textCapture
    // Koşunun kimliği **kaynak değil, yakalama kimliğidir**. Aynı `data:` URL'ini
    // taşıyan iki yakalama bu sayede ayrı koşu olarak izlenir.
    const captureId = capture?.id ?? null
    // Metin için "kaynak" bir dataUrl değil, doğrudan metnin kendisidir.
    const source = area?.dataUrl ?? fullPage?.dataUrl ?? textCapture?.text ?? null
    const sourceMeta = area?.meta?.source ?? fullPage?.meta?.source ?? null
    const textSourceMeta = textCapture?.meta?.source ?? null
    if (!source || captureId === null || feedback === 'working' || sendingRef.current !== null)
      return
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    setFeedback('working')
    // Kaynak bu andan itibaren gönderimin sorumluluğunda: yeni bir yakalama
    // gelip bu yakalamayı düşürse bile kaynak iptal edilmez.
    retainCaptureSource(captureId)
    sendingRef.current = captureId
    setSendingCaptureId(captureId)
    /** Bu koşunun artık geçerli olup olmadığı — tek ve deterministik yanıt. */
    const isCurrentRun = () => sendingRef.current === captureId
    let isSourceReleased = false
    const ensureSourceReleased = () => {
      if (isSourceReleased) return
      isSourceReleased = true
      releaseCaptureSource(captureId)
    }
    /**
     * Koşu bittiğinde **hangi** yakalamanın hâlâ beklediği.
     *
     * Ref yalnızca render'da güncellendiği için değer, gönderim bitene kadarki
     * son durumu verir. Araya giren B, A'dan farklı bir kimlik taşıdığı için
     * karşılaştırma A'yı geçersiz kılar — A'nın sonucu B'ye uygulanmaz.
     */
    const isStillPending = () => {
      const current =
        pendingAreaRef.current?.id ??
        pendingFullPageRef.current?.id ??
        pendingTextRef.current?.id ??
        null
      return current === captureId
    }
    try {
      // Kaynak dönüşüm bitmeden iptal edilmez: `blobUrlToDataUrl` aynı URL'i
      // okuyor, erken bir revoke burada hatayı tetiklerdi.
      //
      // Metin dalı görsel pipeline'ına girmez: ne blob dönüşümü ne de dataUrl
      // vardır. Kaynak başlığı yine eklenir (`buildTextSourceHeader`) — iki yol
      // arasında "AI sayfasında ne göründü?" farkı bırakmamak için.
      const isTextRun = Boolean(textCapture) && !area && !fullPage
      const dataUrl = isTextRun ? source : await toSendableDataUrl(source)
      const header = isTextRun
        ? buildTextSourceHeader(textSourceMeta)
        : buildImageSourceHeader(sourceMeta)
      const documentName = (isTextRun ? textSourceMeta : sourceMeta)?.docName
      const sendOptions = {
        ...(header ? { promptText: header } : {}),
        ...(documentName ? { sourceDocument: { name: documentName } } : {})
      }
      const result = isTextRun
        ? await sendTextDirectToAi(dataUrl, sendOptions)
        : await sendImageDirectToAi(dataUrl, sendOptions)
      if (!isCurrentRun()) return
      // Kaynağın gönderim üzerindeki müsahadeti biter: ertelenmiş bir iptal
      // varsa burada ve şimdi yapılır (yoksa kaynak sızar).
      ensureSourceReleased()
      const isOurs = isStillPending()
      if (result?.success) {
        if (isOurs) {
          // Kaynak artık gerekmiyor: yalnızca **hâlâ bizimki olan** yakalama
          // normal kabul yolundan serbest bırakılır.
          if (area) dismissPendingArea()
          else if (fullPage) dismissPendingFullPage()
          else if (textCapture) dismissPendingFullPageText()
          setHiddenCaptureId((hidden) => (hidden === captureId ? null : hidden))
          setFeedback('idle')
        }
        // Başka bir yakalama bekliyorsa menüsüne, konumuna ya da geri
        // bildirimine **hiç dokunulmaz**.
      } else if (isOurs) {
        // Hata: menü geri gelir, kullanıcı tekrar deneyebilir veya vazgeçebilir.
        // Otomatik tekrar **yok**: belirsiz bir teslimde aynı içeriği ikinci kez
        // göndermek hedefte ikinci bir kopya bırakır.
        setHiddenCaptureId((hidden) => (hidden === captureId ? null : hidden))
        showFeedbackFor('error', 2400)
      }
    } catch {
      if (!isCurrentRun()) return
      ensureSourceReleased()
      if (!isStillPending()) return
      setHiddenCaptureId((hidden) => (hidden === captureId ? null : hidden))
      showFeedbackFor('error', 2400)
    } finally {
      if (isCurrentRun()) {
        ensureSourceReleased()
        sendingRef.current = null
        // Ref değişikliği tek başına render üretmez; efektin "gönderim bitti
        // mi?" sorusunu sorabilmesi için aynı bilgi state'e de yazılır.
        setSendingCaptureId(null)
      }
    }
  }, [
    dismissPendingArea,
    dismissPendingFullPage,
    dismissPendingFullPageText,
    feedback,
    feedbackTimerRef,
    pendingAreaRef,
    pendingFullPageRef,
    pendingTextRef,
    releaseCaptureSource,
    retainCaptureSource,
    sendImageDirectToAi,
    sendTextDirectToAi,
    sendingRef,
    setFeedback,
    setHiddenCaptureId,
    setSendingCaptureId,
    showFeedbackFor,
    toSendableDataUrl
  ])

  /**
   * Kullanıcının kapatma eylemi.
   *
   * Gönderim sürerken bu yalnızca **görünümü** kapatır: kaynak, işlem bitmeden
   * serbest bırakılamaz (gönderim onu okuyor). `dismissPending*` yalnızca
   * gönderim bittiğinde (kabul edildi) veya gönderim yokken çağrılır.
   */
  const dismiss = useCallback(() => {
    if (sendingRef.current) {
      // Gizleme kimliğe bağlıdır: yeni bir yakalama bu gizlemeyi devralmaz.
      setHiddenCaptureId(pendingKey)
      return
    }
    if (pendingAreaRef.current) dismissPendingArea()
    else if (pendingFullPageRef.current) dismissPendingFullPage()
    else if (pendingTextRef.current) dismissPendingFullPageText()
  }, [
    dismissPendingArea,
    dismissPendingFullPage,
    dismissPendingFullPageText,
    pendingAreaRef,
    pendingFullPageRef,
    pendingTextRef,
    pendingKey,
    sendingRef,
    setHiddenCaptureId
  ])

  return { handleSendDirect, dismiss }
}
