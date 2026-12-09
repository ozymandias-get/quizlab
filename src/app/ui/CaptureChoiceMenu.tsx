import type { SelectionMenuFeedback } from '@features/pdf'
import { PdfSelectionMenu } from '@features/pdf'

import { useAppToolActions, useAppToolScreenshotState } from '@app/providers/AppToolContext'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { computeCaptureMenuAnchor } from './captureChoiceMenu/computeCaptureMenuAnchor'
import { useCaptureChoiceActions } from './captureChoiceMenu/useCaptureChoiceActions'

/**
 * Yakalama sonrası ikili menü — alan görseli, tam sayfa görseli **ve tam sayfa
 * metni** için aynı sözleşme: `AI'ye Gönder | Taslağa Ekle`.
 *
 * Metin dalı görsellerle aynı yüzeyi paylaşır; yalnız iki noktada ayrışır:
 * kaynak bir `dataUrl` değil düz metindir (blob dönüşümü yok) ve gönderim
 * `sendImageDirectToAi` yerine `sendTextDirectToAi` üzerinden geçer. Kaynak
 * başlığı yine eklenir, böylece iki yolun AI sayfasında bıraktığı iz aynıdır.
 *
 * - Görsel önizleme galerisi yok; kompakt menü yakalamanın yakınında belirir.
 * - Alan yakalaması: kırpma rect'i gerçek ekran koordinatıdır.
 * - Tam sayfa yakalaması ve tam sayfa metni: **eylemin noktası** (sağ tık).
 *   Nokta taşınmazsa menü tıklamayla ilgisi olmayan bir yere (sayfanın en alt
 *   metin satırı, yoksa ekranın alt-ortası) düşüyordu.
 * - Konum bulunamazsa sabit bir köşe noktası değil, **ölçülen viewport'tan
 *   türetilmiş** bir yer kullanılır (bkz. `viewportFallbackAnchor`).
 * - Taslağa Ekle hiçbir gönderim tetiklemez; global autoSend'e dokunmaz ve
 *   kuyruğun sonucunu **kontrol eder**: reddedildiyse "eklendi" gösterilmez.
 * - Doğrudan gönderim taslağı tüketmez/silmez; hazırlanan (staged) sonuç
 *   "Gönderildi" diye raporlanmaz.
 * - Yeni bir yakalama eski bekleyeni geçersiz kılar; iptal edilen yakalama
 *   yeni işlemin üzerine yazılmaz (state bu katmanda tek sahipli).
 * - Menü, metin seçim menüsünden **ayrı bir DOM yüzeyidir** ve kendi ref'i
 *   üzerinden dış-tıklama kontrolü yapar. Aynı `data-testid` iki yüzeyde de
 *   bulunduğunda `document.querySelector` ilk eşleşmeyi getirir ve iki menü
 *   birbirinin tıklamasını tüketebilirdi.
 *
 * ## Yakalama kimliği = kaynak değil
 *
 * Menü, "hangi yakalama üzerinde işlem yapıyoruz?" sorusunu `pendingKey` ile
 * yanıtlar. Bu anahtar **kaynak URL metninden değil**, `useScreenshotPipeline`'ın
 * ürettiği benzersiz yakalama `id`si türetilir.
 *
 * Kaynak metni kimlik olarak kullanılamaz: iki yakalama da aynı `data:` URL'ini
 * verebilir. Böyle bir çakışmada ilk gönderimin tamamlanması ikinci yakalamanın
 * menüsünü kapatır ve kaynağını siler — kullanıcının yeni yakalaması, eski bir
 * işlemin geç kalıntısı olarak yok olur.
 *
 * Bu yüzden **her asenkron sonuç yalnızca kendi yakalamasına dokunur**:
 * menü kapatma, kaynak serbest bırakma ve geri bildirim değişikliği
 * `sendingRef`'in tuttuğu `captureId` ile doğrulanır. Yeni bir yakalama,
 * önceki gönderimin tamamlanmasından **etkilenmez**.
 *
 * ## Kaynak yaşam döngüsü (blob)
 *
 * Tam sayfa yakalamasının bazı yolları `blob:` URL'i döndürür (canvas'ın
 * `toDataURL`'ı çağrılamadığı durumlar). Gönderim hattı ise yalnızca
 * `data:image/` bekler. Bu yüzden dönüşüm **gönderimden hemen önce, tek bir
 * yerde** yapılır; kaynak dönüşüm bitmeden iptal edilmez, dönüşümden sonra
 * da normal akışta (kabul / vazgeçme) serbest bırakılır.
 *
 * Gönderim başlarken `retainCaptureSource` ile kaynak **tutulur**: bu
 * andan itibaren kaynağın sahipliği yakalama hattında değil, süren
 * gönderimdedir ve yeni bir yakalama onu düşürse bile iptal edilmez. İşlem
 * biter bitmez `releaseCaptureSource` çağrılır; ertelenmiş bir iptal varsa
 * **o anda** yapılır. Böylece ne kaynak erken ölür ne de hiç kullanılmadan
 * sızıntılanır.
 *
 * ## Gönderim sürerken kapatma
 *
 * Escape ve dış-tıklama `dismiss`'i çağırır. Gönderim asenkron sürerken
 * `dismiss` kaynağı **iptal edemez** (blob URL erken iptal edilirse gönderim
 * boş kaynakla karşılaşır); bu yüzden yalnızca **o yakalamanın** görünümünü
 * gizler. Gizleme bir boolean değil, **hangi yakalama** bilgisidir: yeni bir
 * yakalama geldiğinde gizleme ona uygulanmaz, eski gizlemeden etkilenmez.
 *
 * Ref tek başına re-render tetiklemez. Bu yüzden süren gönderim hem senkron
 * bir kilit (`sendingRef`) hem de **reaktif** bir state (`sendingCaptureId`)
 * olarak tutulur: kilit aynı olaydaki ikinci tıklamayı, state ise gizli menünün
 * "gönderim bitti mi?" sorusunu yanıtlayan effect'i besler.
 */
function CaptureChoiceMenu() {
  const { t } = useTranslation()
  const { pendingAreaCapture, pendingFullPageCapture, pendingFullPageTextCapture } =
    useAppToolScreenshotState()
  const {
    confirmPendingAreaAsDraft,
    dismissPendingArea,
    retainCaptureSource,
    releaseCaptureSource,
    confirmPendingFullPageAsDraft,
    dismissPendingFullPage,
    confirmPendingFullPageTextAsDraft,
    dismissPendingFullPageText,
    sendTextDirectToAi,
    sendImageDirectToAi
  } = useAppToolActions()
  const [feedback, setFeedback] = useState<SelectionMenuFeedback>('idle')
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Bu menünün kendi yüzeyi — dış-tıklama ve "menünün içi" kontrolü için. */
  const surfaceRef = useRef<HTMLDivElement>(null)
  const pendingAreaRef = useRef(pendingAreaCapture)
  pendingAreaRef.current = pendingAreaCapture
  const pendingFullPageRef = useRef(pendingFullPageCapture)
  pendingFullPageRef.current = pendingFullPageCapture
  const pendingTextRef = useRef(pendingFullPageTextCapture)
  pendingTextRef.current = pendingFullPageTextCapture

  /**
   * Aktif yakalamanın kimliği: `area:<n>` | `full:<n>` | null.
   *
   * Hem menüyü konumlandırır hem de "hangi yakalama üzerinde işlem yapıyoruz"
   * sorusunun tek ve deterministik yanıtını verir — alan ve tam sayfa aynı
   * anda bekleyemez (bkz. `useScreenshotPipeline`), ama yine de karar tek bir
   * anahtardan okunur. Anahtar **kaynak URL değil**, yakalamanın `id`si
   * türetilir: iki yakalamanın aynı `data:` URL'ini taşıması bu iki işlemi
   * birbirine karıştırmaz.
   *
   * `id` zaten `area:<n>` / `full:<n>` biçimindedir (`nextCaptureId`), bu yüzden
   * burada **yeniden ön eklenmez**: `setHiddenCaptureId(pendingKey)` ile
   * saklanan değer, tamamlanan yakalamanın `captureId`si ile aynı olmalıdır.
   * Aksi halde "gizlediğim yakalamayı geri göster" karşılaştırmaları hiç
   * eşleşmez ve yakalama kalıcı olarak gizli kalır.
   */
  const pendingKey = pendingAreaCapture
    ? pendingAreaCapture.id
    : pendingFullPageCapture
      ? pendingFullPageCapture.id
      : pendingFullPageTextCapture
        ? pendingFullPageTextCapture.id
        : null

  /**
   * Yeni bir yakalama geldiğinde menü durumu sıfırlanır.
   *
   * Bekleyen yakalamanın **tüketilmesi** (`pendingKey` → null) sıfırlamaz:
   * ekleme artık menüyü doğrudan kapattığı için gösterilecek bir başarı
   * geri bildirimi kalmadı; yalnızca hata durumu sürdürülür.
   */
  const seenPendingKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!pendingKey) {
      seenPendingKeyRef.current = null
      return
    }
    if (seenPendingKeyRef.current === pendingKey) return
    seenPendingKeyRef.current = pendingKey
    setFeedback('idle')
  }, [pendingKey])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  /**
   * Gizlenen menü **hangi yakalama** için gizlendi?
   *
   * Boolean yerine kimlik tutulur: A'nın gönderimi sürerken B yakalanırsa
   * `hiddenCaptureId` A'ya ait kalır ve `pendingKey` artık B olduğu için B'nin
   * menüsü **açık** görünür. Gizleme yeni yakalamaya sızmaz.
   */
  const [hiddenCaptureId, setHiddenCaptureId] = useState<string | null>(null)
  /**
   * Gönderimde olan yakalama.
   *
   * `sendingRef` **senkron** kilittir (aynı olaydaki ikinci tıklamayı
   * yakalar), `sendingCaptureId` ise aynı bilginin **reaktif** kopyasıdır:
   * `ref` değişikliği tek başına render/effect tetiklemez, bu yüzden "gönderim
   * bitti mi?" sorusu bir ref'e değil, state'e sorulur.
   */
  const sendingRef = useRef<string | null>(null)
  const [sendingCaptureId, setSendingCaptureId] = useState<string | null>(null)
  useEffect(() => {
    if (hiddenCaptureId === null) return
    // Gizli menü, ancak **kendi gönderimi** bittiğinde geri gelir. Yeni bir
    // yakalamanın kimliği farklı olduğu için eski gizleme onu etkilemez.
    if (sendingCaptureId === null) setHiddenCaptureId(null)
  }, [hiddenCaptureId, sendingCaptureId])

  const anchor = useMemo(
    () =>
      computeCaptureMenuAnchor({
        pendingAreaCapture,
        pendingFullPageCapture,
        pendingFullPageTextCapture
      }),
    [pendingAreaCapture, pendingFullPageCapture, pendingFullPageTextCapture]
  )

  const showFeedbackFor = useCallback((next: SelectionMenuFeedback, afterMs: number) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    setFeedback(next)
    feedbackTimerRef.current = setTimeout(() => {
      feedbackTimerRef.current = null
      setFeedback('idle')
    }, afterMs)
  }, [])

  /**
   * "Taslağa Ekle" — kuyruğun gerçek sonucunu kontrol eder.
   *
   * `confirmPending*AsDraft` yalnızca kuyruk kabul ederse `true` döner ve
   * sahipliği devreder. Reddedildiğinde bekleyen yakalama **korunur**: menü
   * `error` durumuna geçer, kaynak kaybolmaz ve kullanıcı öğelerini azaltıp
   * yeniden deneyebilir. Kabul edildiğinde ise menü **sessizce** kapanır —
   * görsel taslakta görünür olduğu için "eklendi" yazısı gereksizdir.
   */
  const handleAddToDraft = useCallback(() => {
    if (feedback === 'working') return
    const isAccepted = pendingAreaRef.current
      ? confirmPendingAreaAsDraft()
      : pendingFullPageRef.current
        ? confirmPendingFullPageAsDraft()
        : pendingTextRef.current
          ? confirmPendingFullPageTextAsDraft()
          : false
    if (!isAccepted) {
      showFeedbackFor('error', 1800)
      return
    }
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = null
    setFeedback('idle')
    setHiddenCaptureId(null)
    if (pendingAreaRef.current) dismissPendingArea()
    else if (pendingFullPageRef.current) dismissPendingFullPage()
    else if (pendingTextRef.current) dismissPendingFullPageText()
  }, [
    confirmPendingAreaAsDraft,
    confirmPendingFullPageAsDraft,
    confirmPendingFullPageTextAsDraft,
    dismissPendingArea,
    dismissPendingFullPage,
    dismissPendingFullPageText,
    feedback,
    showFeedbackFor
  ])

  const { handleSendDirect, dismiss } = useCaptureChoiceActions({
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
  })

  const hasPending =
    (!!pendingAreaCapture || !!pendingFullPageCapture || !!pendingFullPageTextCapture) &&
    hiddenCaptureId !== pendingKey

  useEffect(() => {
    if (!hasPending) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null
      // Kendi yüzeyimiz üzerinden kontrol: `data-testid` sorgusu iki menü
      // (metin seçim menüsü + bu menü) aynı anda açıkken yanlış yüzeyi
      // bulur ve birinin tıklaması diğerini tüketirdi.
      const surface = surfaceRef.current
      if (surface && target && surface.contains(target)) return
      dismiss()
    }
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePointerDown, true)
    }
  }, [hasPending, dismiss])

  if (
    (!pendingAreaCapture && !pendingFullPageCapture && !pendingFullPageTextCapture) ||
    typeof document === 'undefined'
  )
    return null
  // Gönderim sürerken kullanıcı menüyü kapattıysa kaynak yaşamaya devam
  // eder, yalnızca menü çizilmez.
  if (!hasPending || !anchor) return null

  const previewSrc = pendingAreaCapture?.dataUrl ?? pendingFullPageCapture?.dataUrl ?? null
  const previewPage =
    pendingAreaCapture?.meta?.source?.page ?? pendingFullPageCapture?.meta?.source?.page ?? null

  return createPortal(
    <div ref={surfaceRef}>
      <PdfSelectionMenu
        top={anchor.top}
        left={anchor.left}
        feedback={feedback}
        previewSrc={previewSrc ?? undefined}
        previewLabel={previewPage ? `${t('page')} ${previewPage}` : undefined}
        onSendToAi={handleSendDirect}
        onAddToDraft={handleAddToDraft}
      />
    </div>,
    document.body
  )
}

export default memo(CaptureChoiceMenu)
