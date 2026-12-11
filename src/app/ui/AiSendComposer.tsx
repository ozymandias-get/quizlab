import { usePrompts, useQuickAiPresets } from '@features/ai'
import { jumpToActivePdfPage } from '@features/pdf'

import { useLocalStorage } from '@shared/hooks'
import { cn } from '@shared/lib/uiUtils'

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import AutoSendTogglePill from './aiSendComposer/AutoSendTogglePill'
import { composeDraftInstruction } from './aiSendComposer/composeDraftInstruction'
import DraftComposerArea from './aiSendComposer/DraftComposerArea'
import DraftDockBar from './aiSendComposer/DraftDockBar'
import DraftItemChips from './aiSendComposer/DraftItemChips'
import DraftOutcomeAlert from './aiSendComposer/DraftOutcomeAlert'
import DraftPanelHeader from './aiSendComposer/DraftPanelHeader'
import DraftSendControls from './aiSendComposer/DraftSendControls'
import type { AiSendComposerProps, ComposerPayload } from './aiSendComposer/types'
import { useAiSendComposerState } from './aiSendComposer/useAiSendComposerState'
import { useComposerSendAction } from './aiSendComposer/useComposerSendAction'

const DRAFT_OPEN_PREF_KEY = 'aiDraftOpen'

/**
 * Dock'a ait, DOM'u dock'un dışında render edilen yüzeyler.
 *
 * HeroUI, açılır listeleri / ipuçlarını / diyalogları `<body>` altına portal
 * eder. Tıklama-dışı kapatma bunları "dışarı" saymasın diye tanımlanır.
 *
 * `data-draft-portal` yalnızca **bu dock'un** portalladığı yüzeylerde bulunur
 * (bkz. `DraftPromptSection`, `DraftOverflowMenu`). Genel bir `role` seçicisi
 * (`[role="dialog"]`) uygulamadaki **herhangi bir** diyaloğu — onboarding,
 * dosya seçici, ayarlar — dock'a ait sayardı; o diyaloglardan birine tıklamak
 * taslağın kapanmasını engellerdi. Bu yüzden kapsam bilinçli olarak daraltıldı.
 */
const PORTAL_SURFACE_SELECTOR = '[data-draft-portal]'

interface ExtendedComposerProps extends AiSendComposerProps {
  onRemoveItem?: (id: string) => void
  /**
   * `inline` — PDF sahnesindeki yuvaya portal ile basıldığında: kart, PDF
   *   yüzeyinin üstüne binen yüzen bir katmandır, akışa girmez.
   * `floating` — PDF paneli yokken kullanılan yedek konum (viewport'a sabit).
   * `docked` — Drive sekmesi aktifken panelin altında ayrılan gerçek DOM alanı.
   */
  placement?: 'inline' | 'floating' | 'docked'
}

/**
 * AI Draft Dock — PDF okuyucu üzerinde yüzen taslak çalışma alanı.
 *
 * Yerleşim: kart, PDF görüntüleme alanının üzerine **binen** mutlak konumlu bir
 * yüzdür. PDF'in ölçüsü hiç değişmediği için dock'u açmak sayfayı kaydırmaz,
 * yeniden refit tetiklemez, zoom'u sıfırlamaz — görüntüleme hiçbir şekilde
 * yeniden mount edilmez. Kart kendi içinde cam yüzey (blur + gölge) taşır ve
 * PDF ile arasında hava bırakır; kapalıyken bir hap şeklinde küçülür.
 *
 * Sorumluluklar `aiSendComposer/` altındaki modüllere ayrılmıştır:
 * DraftDockBar (kapalı hap), DraftPanelHeader (başlık), DraftItemChips (içerikler),
 * DraftOutcomeAlert (sonuç açıklaması), DraftComposerArea (talimat alanı),
 * DraftPromptSection (hızlı işlem + kayıtlı prompt), DraftNoteField (ek talimat),
 * DraftSendControls (gönderim), DraftOverflowMenu (ikincil işlemler).
 * Bu dosya yalnızca durum ve besteleri kurar.
 */
function resolveFirstDraftPage(items: ExtendedComposerProps['items']): number | null {
  for (const item of items) {
    const page = item.source?.page ?? (item.type === 'image' ? item.page : undefined)
    if (typeof page === 'number' && Number.isFinite(page) && page >= 1) {
      return Math.floor(page)
    }
  }
  return null
}

function AiSendComposer({
  items,
  onClearAll,
  onRemoveItem,
  onSend,
  autoSend: isAutoSend = false,
  onToggleAutoSend,
  placement = 'inline',
  unsafeSendIdsRef
}: ExtendedComposerProps) {
  const { t } = useTranslation()
  const [isStoredOpen, setStoredOpen] = useLocalStorage<boolean>(DRAFT_OPEN_PREF_KEY, false)
  const [isOpen, setIsOpen] = useState(isStoredOpen)
  /** Tıklama-dışı kapatmanın "içeride miyim" kontrolü için kök düğüm. */
  const dockRef = useRef<HTMLDivElement>(null)

  const {
    noteText,
    setNoteText,
    isSubmitting,
    setIsSubmitting,
    quickActionKey,
    selectQuickAction,
    clearNote
  } = useAiSendComposerState()

  const { presets } = useQuickAiPresets()
  const { selectedPromptId } = usePrompts()
  const quickActionValue = useMemo(
    () => presets.find((preset) => preset.key === quickActionKey)?.value,
    [presets, quickActionKey]
  )

  const onClearAllRef = useRef(onClearAll)
  onClearAllRef.current = onClearAll

  /**
   * Closing is synchronous: the panel unmounts on the same tick. The previous
   * implementation waited for a Motion exit animation, which meant a failed
   * send could race the timer and the panel could stay interactive after the
   * user dismissed it.
   */
  const restoreFocusOnCloseRef = useRef(false)
  const focusNoteOnOpenRef = useRef(false)

  const finishClose = useCallback(
    (shouldRestoreFocus: boolean) => {
      restoreFocusOnCloseRef.current = shouldRestoreFocus
      focusNoteOnOpenRef.current = false
      setIsOpen(false)
      setStoredOpen(false)
    },
    [setStoredOpen]
  )

  const requestOpen = useCallback(
    (shouldFocusNote: boolean) => {
      setIsOpen(true)
      setStoredOpen(true)
      focusNoteOnOpenRef.current = shouldFocusNote
    },
    [setStoredOpen]
  )

  // Odak, DOM güncellemesinden sonra taşınır: açılan panelde not alanı, kapanan
  // panelde hap. Fareyle dışarı tıklama odağı çalmaz (`shouldRestoreFocus=false`).
  useEffect(() => {
    if (isOpen) {
      if (!focusNoteOnOpenRef.current) return
      focusNoteOnOpenRef.current = false
      document.getElementById('ai-draft-note')?.focus()
      return
    }
    if (!restoreFocusOnCloseRef.current) return
    restoreFocusOnCloseRef.current = false
    document.querySelector<HTMLElement>('[data-testid="ai-draft-badge"]')?.focus()
  }, [isOpen])

  /**
   * Kapatma — **yalnızca görünümü** kapatır.
   *
   * Kuyruk, ek not ve hızlı işlem seçimi dokunulmadan kalır; taslak bir defter
   * notu gibi kapatılıp yeniden açılabilir bir şeydir. Tıklama-dışı davranışı
   * da aynı yolu izler (aşağıdaki efekt).
   */
  const handleClose = useCallback(
    (shouldRestoreFocus = true) => {
      finishClose(shouldRestoreFocus)
    },
    [finishClose]
  )

  const { textCount, imageCount } = useMemo(() => {
    let text = 0
    let image = 0
    for (const draft of items) {
      if (draft.type === 'text') text += 1
      else image += 1
    }
    return { textCount: text, imageCount: image }
  }, [items])
  const totalItems = textCount + imageCount
  const draftItemIds = useMemo(() => items.map((draft) => draft.id), [items])
  const liveFirstDraftPage = useMemo(() => resolveFirstDraftPage(items), [items])
  const [rememberedFirstDraftPage, setRememberedFirstDraftPage] = useState<number | null>(null)
  useEffect(() => {
    if (liveFirstDraftPage !== null) {
      setRememberedFirstDraftPage(liveFirstDraftPage)
    }
  }, [liveFirstDraftPage])
  const firstDraftPage = liveFirstDraftPage ?? rememberedFirstDraftPage
  const handleJumpToFirstPage = useCallback(() => {
    if (firstDraftPage === null) return
    jumpToActivePdfPage(firstDraftPage)
    if (liveFirstDraftPage === null) {
      setRememberedFirstDraftPage(null)
    }
  }, [firstDraftPage, liveFirstDraftPage])

  const {
    sendFeedback,
    lastError,
    isResendSafe,
    isOutcomeDismissed,
    handleSend,
    handleRetry,
    dismissOutcome,
    resetOutcome,
    relockOutcome
  } = useComposerSendAction({
    isSubmitting,
    setIsSubmitting,
    onSend,
    noteText,
    effectiveAutoSend: isAutoSend,
    setIsExpanded: (v) => {
      const isNextExpanded = typeof v === 'function' ? (v as (p: boolean) => boolean)(isOpen) : v
      // Gönderim sırasında dock otomatik kapanmaz: ilerleme ve hata görünür
      // kalmalı, yükseklik zıplamamalı. Yalnızca açık talebini uygula.
      if (isNextExpanded === false) return
      // Hata sonrası yeniden açma, bekleyen kapanış animasyonunu iptal eder.
      requestOpen(false)
    },
    setStoredExpanded: (isExpanded) => {
      if (isExpanded === false) return
      setStoredOpen(isExpanded)
    },
    // Gönderim başarıyla çıktığında ek not temizlenir ve taslak kapanır; seçili
    // hızlı işlem bir tercih olarak kalır. Hata/belirsizlikte not ve panel
    // korunur (kullanıcının tek kopyası).
    onSendSucceeded: () => {
      clearNote()
      finishClose(true)
    }
  })

  const handleToggleOpen = useCallback(() => {
    if (isOpen) {
      handleClose(true)
      return
    }
    requestOpen(true)
  }, [handleClose, isOpen, requestOpen])

  /**
   * Tıklama-dışı kapatma.
   *
   * `pointerdown` + `capture` seçilir: HeroUI'nin kendi "dışarı tıklandı"
   * işleyicileri de yakalama fazında çalışır ve bu sıralama iki yüzeyin de
   * aynı tıklamayı doğru okumasını sağlar.
   *
   * Kritik ayrım: **portaldaki yüzeyler dock'un parçası sayılır.** HeroUI
   * seçim listesi, araç ipucu ve onay diyaloğu dock'un DOM'unun dışında,
   * `<body>` altında render edilir. Bunlar `contains()` dışında kalırdı;
   * sayılmadıkları için "hızlı işlem" listesinden bir komut seçerken dock
   * kendi altından kapanırdı.
   */
  useEffect(() => {
    if (!isOpen) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (!target || dockRef.current?.contains(target)) return
      if (target.closest(PORTAL_SURFACE_SELECTOR)) return
      // Açık bir modal (ör. temizleme onayı) kendi katmanını yönetir. Dock'un
      // kapanış animasyonu bu katmanı yarıda kaldırmamalı.
      //
      // Odak modundaki kabuk da `aria-modal` taşır ve composer'ı kendi içine
      // portallar; dock'u *içeren* bir katman dışarı tıklama sayılmaz, yoksa
      // odak modunda panel hiç kapanmaz.
      const modalSurface = document.querySelector('[aria-modal="true"]')
      const isDockInsideModal = modalSurface?.contains(dockRef.current) ?? false
      if (modalSurface && !isDockInsideModal) return
      // Dışarı tıklama kullanıcının odağını çalmasın: hap yalnızca görünür,
      // odak zorla taşınmaz.
      handleClose(false)
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => document.removeEventListener('pointerdown', handlePointerDown, true)
  }, [isOpen, handleClose])

  /**
   * Tam taslak temizleme sözleşmesi:
   *  - Kuyruk mevcut `onClearAll` üzerinden temizlenir (görsel blob'ları dahil).
   *  - Ek not ve seçili hızlı işlem SIFIRLANIR: ikisi de bu taslağa aittir.
   *  - Global kayıtlı prompt seçimi KORUNUR; o kullanıcının genel tercihidir ve
   *    `usePrompts` deposunda yaşar, taslakla ilgisi yoktur.
   */
  const handleClearAll = useCallback(() => {
    // Kuyruk mutasyonu başarılı kullanıcı eyleminin parçası: önce kuyruk,
    // sonra yerel taslak durumu. Temizleme gerçekleşmezse hiçbir state
    // sıfırlanmaz (iptal zaten buraya hiç gelmez).
    onClearAllRef.current()
    clearNote()
    selectQuickAction(null)
    resetOutcome()
    setRememberedFirstDraftPage(null)
  }, [clearNote, resetOutcome, selectQuickAction])

  /**
   * Kısmi teslimat kilidi, **gönderilen öğe kimliklerine** bağlıdır.
   *
   * - Gönderim anındaki kimlikler `pendingSendIdsRef`'e yazılır.
   * - `incomplete` sonucunda bu kimlikler güvenlik kümesine eklenir.
   * - Kilit, kuyrukta bu kimliklerden hiçbiri kalmayınca bırakılır.
   * - Bırakıldıktan sonra "geri al" eski öğeyi geri getirirse kilit **yeniden**
   *   kurulur; yeni içerik gönderilebilir kalır, eski içerik gönderilemez.
   *
   * Küme uygulamada `useAiDraftQueue` tarafından sağlanır; composer yalnızca
   * onu okur/günceller. Böylece PDF paneli kapanıp composer unmount olsa da
   * güvenlik bilgisi kaybolmaz. Prop verilmediğinde (izole kullanım/test)
   * composer kendi yerel kümesini kullanır.
   */
  const pendingSendIdsRef = useRef<Set<string>>(new Set())
  const localUnsafeSendIdsRef = useRef<Set<string>>(new Set())
  const unsafeIdsRef = unsafeSendIdsRef ?? localUnsafeSendIdsRef

  useEffect(() => {
    if (sendFeedback !== 'incomplete') return
    for (const id of pendingSendIdsRef.current) unsafeIdsRef.current.add(id)
  }, [sendFeedback, unsafeIdsRef])

  // Kilit bırakıldıktan sonra eski (kısmen gönderilmiş) bir öğe kuyruğa
  // dönerse gönderim yeniden kilitlenir. Layout effect: remount sonrası ilk
  // boyamada düğme yanlışlıkla etkin görünmesin.
  useLayoutEffect(() => {
    if (sendFeedback === 'sending' || isSubmitting) return
    if (sendFeedback === 'incomplete') return
    if (!items.some((item) => unsafeIdsRef.current.has(item.id))) return
    relockOutcome()
  }, [items, isSubmitting, relockOutcome, sendFeedback, unsafeIdsRef])

  useEffect(() => {
    if (sendFeedback !== 'incomplete' || items.length === 0) return
    const unsafeIds = unsafeIdsRef.current
    if (unsafeIds.size === 0) return
    if (items.some((item) => unsafeIds.has(item.id))) return
    resetOutcome()
  }, [items, resetOutcome, sendFeedback, unsafeIdsRef])

  const hasUnsafeItem = useCallback(
    () => items.some((item) => unsafeIdsRef.current.has(item.id)),
    [items, unsafeIdsRef]
  )

  // Gönderim anında tek bir deterministik talimat metni kurulur:
  // hızlı işlem talimatı + kullanıcının ek notu. Kayıtlı prompt burada değil —
  // pipeline onu kendisi ekler. Aynı yük hem ana gönderimde hem de "tekrar
  // dene"de kullanılır; böylece düğme her zaman ekrandaki güncel taslağı gönderir.
  const buildDraftPayload = useCallback((): ComposerPayload | undefined => {
    const instruction = composeDraftInstruction({
      quickActionText: quickActionValue,
      noteText
    })
    return instruction !== undefined ? { noteText: instruction } : undefined
  }, [noteText, quickActionValue])

  // Enter/Ctrl+Enter, düğme ve tekrar gönderim aynı kapı: eski (kısmen
  // gönderilmiş) bir öğe kuyrukta döndüyse gönderim başlamaz.
  const beginDraftSend = useCallback(() => {
    if (totalItems === 0 || hasUnsafeItem()) return false
    pendingSendIdsRef.current = new Set(items.map((item) => item.id))
    return true
  }, [hasUnsafeItem, items, totalItems])

  const handleSubmit = useCallback(() => {
    if (!beginDraftSend()) return
    void handleSend(buildDraftPayload())
  }, [beginDraftSend, buildDraftPayload, handleSend])

  const handleRetryCurrentDraft = useCallback(() => {
    if (!beginDraftSend()) return
    handleRetry(buildDraftPayload())
  }, [beginDraftSend, buildDraftPayload, handleRetry])

  const isSending = sendFeedback === 'sending' || isSubmitting
  const isOutcomeVisible = !isOutcomeDismissed

  // Hata/kısmi teslimat, kaydırılabilir içerik alanının üstünde kalabilir.
  // Yeni sonuç geldiğinde açıklama görünür alana getirilir; alt durum satırı ve
  // gönderim kontrolleri zaten sabittir.
  const alertRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!isOutcomeVisible || !lastError) return
    if (sendFeedback !== 'error' && sendFeedback !== 'incomplete') return
    const node = alertRef.current
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' })
    }
  }, [isOutcomeVisible, lastError, sendFeedback])

  // Kapalı hap için tek, kompakt "talimat var" göstergesi: hızlı işlem ve ek
  // not ayrı ayrı etiketlerle satırı doldurmaz; tamamı tooltip'te okunur.
  const instructionLabels = useMemo(() => {
    const labels: string[] = []
    if (quickActionKey) labels.push(t('ai_draft_quick_action_label'))
    if (selectedPromptId) labels.push(t('ai_draft_prompt_label'))
    if (noteText.trim()) labels.push(t('ai_draft_note_label'))
    return labels
  }, [noteText, quickActionKey, selectedPromptId, t])

  // Dock kapalıyken de görünür olması gereken kısa durum. Bildirim kapatıldıysa
  // yalnızca süren gönderim gösterilir; kısmi teslimat kilidi düğmede kalır.
  const barStatus = isSending
    ? { label: t('sending_to_ai'), tone: 'neutral' as const }
    : !isOutcomeVisible
      ? null
      : sendFeedback === 'incomplete'
        ? { label: t('ai_send_awaiting_submit'), tone: 'warning' as const }
        : sendFeedback === 'error'
          ? { label: t('ai_send_error'), tone: 'error' as const }
          : null

  return (
    <div
      ref={dockRef}
      className={cn(
        'pointer-events-none flex w-full',
        placement === 'inline'
          ? 'justify-center'
          : placement === 'docked'
            ? 'justify-center px-3 pb-3'
            : 'z-modal fixed bottom-4 left-4 w-[calc(100vw-2rem)] max-w-[38rem]'
      )}
      data-testid="ai-draft-root"
      data-placement={placement}
    >
      {/* Tek `pointer-events-auto` sınırı kartın kendisidir: kartın dışında kalan
          PDF alanı pan sürükleme / metin seçimi yakalımaya devam eder.
          `@container` dar PDF panelinde alt kontrollerin kademeli sadeleşmesini
          sağlar (bkz. `DraftSendButton`). */}
      <div
        // Genişlik, PDF panelinin **kullanılabilir alanına** göre belirlenir:
        // hedef bant 540–608 px (`38rem`), dar panelde `w-full` ile küçülür.
        // Sabit dev bir blok, sayfayı gereksiz yere örterdi; `max-w` sayesinde
        // geniş PDF panelinde de dock kompakt kalır.
        className="@container pointer-events-auto flex w-full max-w-[38rem] flex-col"
        data-testid="ai-draft-dock"
      >
        {!isOpen && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <DraftDockBar
              itemCount={totalItems}
              autoSend={isAutoSend}
              isSending={isSending}
              feedback={sendFeedback}
              isOpen={isOpen}
              onToggle={handleToggleOpen}
              onSend={handleSubmit}
              instructionLabels={instructionLabels}
              firstPage={firstDraftPage}
              onJumpToFirstPage={handleJumpToFirstPage}
              statusLabel={barStatus?.label}
              statusTone={barStatus?.tone}
            />
            <AutoSendTogglePill
              autoSend={isAutoSend}
              onToggleAutoSend={onToggleAutoSend}
              disabled={isSubmitting}
            />
          </div>
        )}

        {isOpen && (
          <>
            <section
              id="ai-draft-dock-body"
              aria-label={t('ai_send_panel_title')}
              data-testid="ai-draft-panel"
              // Dört katman: A başlık (sabit), B içerikler + talimat alanı
              // (kaydırılabilir), C durum/eylem satırı (sabit). Başlık ve alt
              // satır `shrink-0`; aradaki tek kaydırma yüzeyi büyür.
              //
              // Yükseklik: içerikle birlikte artar, ama `min(26rem, 100dvh - 8rem)`
              // tavanı ile kullanılabilir viewport'u aşmaz. Eski sabit
              // `min(44vh, 19rem)` kısa pencerelerde (ör. 700 px) ~304 px'de
              // tıkanıyor, dikey kaydırma gerektiriyordu; yeni tavan hem daha
              // geniş bir PDF alanında içeriği gösterir hem de kısa pencerede
              // küçülür.
              className={cn(
                'border-border bg-surface animate-surface-in shadow-overlay flex max-h-[min(26rem,calc(100dvh-8rem))] min-h-0 flex-col rounded-2xl border motion-reduce:animate-none'
              )}
            >
              {/* A — Başlık (bkz. DraftPanelHeader). */}
              <DraftPanelHeader
                feedback={sendFeedback}
                isSending={isSending}
                totalItems={totalItems}
                itemIds={draftItemIds}
                onClearAll={handleClearAll}
                onClose={() => handleClose(true)}
                firstPage={firstDraftPage}
                onJumpToFirstPage={handleJumpToFirstPage}
              />

              {/* B — İçerikler + talimat alanı. Tek kaydırma yüzeyi. */}
              <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto">
                <DraftItemChips items={items} onRemoveItem={onRemoveItem} disabled={isSending} />

                {isOutcomeVisible &&
                  (sendFeedback === 'error' || sendFeedback === 'incomplete') &&
                  lastError && (
                    <DraftOutcomeAlert
                      feedback={sendFeedback}
                      message={lastError}
                      alertRef={alertRef}
                    />
                  )}

                {/* Talimat alanı — not + araç satırı (bkz. DraftComposerArea). */}
                <DraftComposerArea
                  noteText={noteText}
                  onNoteChange={setNoteText}
                  onSubmit={handleSubmit}
                  isSending={isSending}
                  quickActionKey={quickActionKey}
                  onQuickActionChange={selectQuickAction}
                  autoSend={isAutoSend}
                  feedback={sendFeedback}
                  totalItems={totalItems}
                  isSubmitting={isSubmitting}
                />
              </div>

              {/* C — Durum ve ikincil ayarlar (yalnızca aktif durum varken görünür). */}
              <DraftSendControls
                onRetry={handleRetryCurrentDraft}
                onDismiss={dismissOutcome}
                feedback={sendFeedback}
                isSubmitting={isSubmitting}
                isResendSafe={isResendSafe}
                showOutcome={isOutcomeVisible}
              />
            </section>

            <div className="mt-2 flex justify-center">
              <AutoSendTogglePill
                autoSend={isAutoSend}
                onToggleAutoSend={onToggleAutoSend}
                disabled={isSubmitting}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default memo(AiSendComposer)
