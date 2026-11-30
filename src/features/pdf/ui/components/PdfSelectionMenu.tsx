import { BlurFade } from '@app/components/ui/blur-fade'

import { BookmarkPlus, Info, Loader2, Send } from 'lucide-react'
import { type KeyboardEvent, memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DEFAULT_SELECTION_MENU_SIZE } from '../../text/selectionPage'

/**
 * Yalnızca **çalışma** ve **hata** durumları vardır.
 *
 * `added` / `sent` / `staged` bilinçli olarak kaldırıldı. Menü bu eylemlerden
 * sonra zaten kapanır ve içerik taslakta ya da AI kutusunda görünür duruma
 * geçer; menünün kendi satırında tekrar "eklendi / gönderildi" yazması aynı
 * olayı üçüncü kez söyleyip ekranı gereksiz meşgul ederdi. Hata ise kalır:
 * kuyruk reddettiğinde içerik kullanıcının elinde **kalmaz**, bunu söylemek
 * zorunludur.
 */
export type SelectionMenuFeedback = 'idle' | 'working' | 'error'

interface PdfSelectionMenuProps {
  top: number
  left: number
  feedback?: SelectionMenuFeedback
  disabled?: boolean
  /** Fades the bubble while the page scrolls beneath it. */
  isScrolling?: boolean
  /** Optional captured-image thumbnail shown above the actions. */
  previewSrc?: string
  /** Caption under the thumbnail, e.g. the cropped page number. */
  previewLabel?: string
  onSendToAi: () => void
  onAddToDraft: () => void
}

/** Viewport kenarına karşı pay (px): kelepçe ve ölçüm aynı değeri kullanır. */
const EDGE_MARGIN = 8

/**
 * PDF seçiminde doğrudan beliren ikili eylem menüsü.
 *
 * Görsel dil `MenuSurface` ile aynı kütleden: popover yüzeyi,
 * `shadow-[var(--overlay-shadow)]`, `rounded-xl`, 1px kenarlık, hafif backdrop blur.
 *
 * - İki eylem yan yana, dengeli genişlikte, ayrı ikonlu, kesintisiz metin.
 * - Açık/koyu temada uyumlu; hover ve `focus-visible` halkası belirgin.
 * - Hareket yalnızca açılışta kısa opaklık + 3px yukarı geçişi; konum
 * sabit kalır. `prefers-reduced-motion` altında geçiş tamamen düşer.
 * - Geri bildirim (eklendi / gönderildi / hazırlandı / hata) aynı yüzeyde
 * satır içinde gösterilir; menü konumundan kaymaz.
 *
 * Ölçüler sabittir (`DEFAULT_SELECTION_MENU_SIZE`) ve ilk konumlandırma bu
 * ölçüyü kullanır; gerçek DOM yüzeyi ayrıca ölçülür ve viewport taşmasına karşı
 * düzeltilir. Yüzeyin kendi boyutu (önizleme/hata satırı) veya pencere değişirse
 * düzeltme yeniden hesaplanır; önceki `transform` ölçümden düşülür.
 */
function PdfSelectionMenu({
  top,
  left,
  feedback = 'idle',
  disabled,
  isScrolling = false,
  previewSrc,
  previewLabel,
  onSendToAi,
  onAddToDraft
}: PdfSelectionMenuProps) {
  const { t } = useTranslation()
  const isBusy = feedback === 'working' || disabled
  const surfaceRef = useRef<HTMLDivElement>(null)
  const nudgeRef = useRef<{ x: number; y: number } | null>(null)
  const [nudge, setNudge] = useState<{ x: number; y: number } | null>(null)

  // Gerçek DOM ölçüsü → viewport'a kelepçe. Ölçüm, uygulanmış `transform`'dan
  // arındırılır; aksi halde ikinci ölçüm eski kaymayı bir kez daha uygulardı.
  // Yüzeyin kendi boyutu (önizleme/hata satırı) veya pencere değiştiğinde
  // kelepçe yeniden hesaplanır.
  useLayoutEffect(() => {
    const el = surfaceRef.current
    if (!el) return

    let frame: number | null = null

    const clampToViewport = () => {
      frame = null
      const measured = el.getBoundingClientRect()
      const previous = nudgeRef.current
      const top = measured.top - (previous?.y ?? 0)
      const bottom = measured.bottom - (previous?.y ?? 0)
      const left = measured.left - (previous?.x ?? 0)
      const right = measured.right - (previous?.x ?? 0)

      let dx = 0
      let dy = 0
      if (right > window.innerWidth - EDGE_MARGIN) dx = window.innerWidth - EDGE_MARGIN - right
      if (left < EDGE_MARGIN) dx = EDGE_MARGIN - left
      if (bottom > window.innerHeight - EDGE_MARGIN) {
        dy = window.innerHeight - EDGE_MARGIN - bottom
      }
      if (top < EDGE_MARGIN) dy = EDGE_MARGIN - top

      const next = dx !== 0 || dy !== 0 ? { x: dx, y: dy } : null
      if (next?.x === previous?.x && next?.y === previous?.y) return
      nudgeRef.current = next
      setNudge(next)
    }

    const scheduleClamp = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(clampToViewport)
    }

    clampToViewport()
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleClamp) : null
    observer?.observe(el)
    window.addEventListener('resize', scheduleClamp)

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', scheduleClamp)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [top, left])

  /**
   * `role="menu"` bir klavye sözleşmesi taşır: oklar/Home/End menü öğeleri
   * arasında gezinmeli. Sekmeyle iki düğme arasında dolaşmak menü semantiğiyle
   * uyuşmuyordu.
   */
  const handleMenuKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const navigationKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
    if (!navigationKeys.includes(event.key)) return
    const items = [
      ...(surfaceRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ??
        [])
    ]
    if (items.length === 0) return
    event.preventDefault()
    const currentIndex = items.indexOf(document.activeElement as HTMLElement)
    let nextIndex: number
    if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = items.length - 1
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
    } else {
      nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1
    }
    items[nextIndex]?.focus()
  }, [])

  const feedbackNode = (): {
    key: string
    icon: React.ReactNode
    text: string
    tone: string
  } | null => {
    if (feedback === 'error') {
      return {
        key: 'error',
        icon: (
          <span
            className="bg-danger/12 text-danger flex size-7 shrink-0 items-center justify-center rounded-lg"
            aria-hidden
          >
            <Info className="size-4" strokeWidth={2} />
          </span>
        ),
        text: t('ai_send_error'),
        tone: 'text-danger'
      }
    }
    return null
  }

  const feedbackContent = feedbackNode()

  /**
   * Konum ve kenar düzeltmesi **düz bir div'de**; giriş animasyonu içerideki
   * `motion.div'de`.
   *
   * Daha önce ikisi aynı elemandaydı ve `transform` özelliğinin sahibi
   * `motion` olduğu için motion her karede üstüne yazıyor, animasyon bitince de
   * `transform: none` basıyordu: ölçülen kenar düzeltmesi hiç görünmüyordu.
   * Ayrılmış yüzeyde artık `transform`'ın tek sahibi bu bileşendir.
   */
  return (
    <div
      ref={surfaceRef}
      role="menu"
      aria-label={t('pdf_selection_menu_label', { defaultValue: 'Seçim işlemleri' })}
      aria-busy={feedback === 'working'}
      // Kaydırma sırasında yüzey görünmez ve tıklanamaz; klavye odağı da
      // girmemeli. `opacity-0` tek başına bunu sağlamıyordu.
      inert={isScrolling || undefined}
      data-testid="pdf-selection-menu"
      style={{
        top,
        left,
        width: DEFAULT_SELECTION_MENU_SIZE.width,
        transform: nudge ? `translate(${nudge.x}px, ${nudge.y}px)` : undefined
      }}
      className={`z-tooltip motion-normal border-border bg-overlay text-foreground fixed rounded-xl border p-1.5 shadow-[var(--overlay-shadow)] transition-opacity ${
        isScrolling ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      onKeyDown={handleMenuKeyDown}
      onMouseDown={(e) => {
        // Menüye tıklanınca metin seçimi kaybolmasın: içerik zaten snapshot'ta,
        // ama seçim kaybı yeni bir selectionchange tetikleyip menüyü kapatırdı.
        e.preventDefault()
      }}
    >
      {previewSrc && (
        <div className="border-border flex items-center gap-2 border-b px-2 py-1.5">
          <img
            src={previewSrc}
            alt=""
            className="border-border h-12 w-auto max-w-[5.5rem] shrink-0 rounded-md border object-contain shadow-[var(--surface-shadow)]"
          />
          {previewLabel && (
            <span className="text-ql-11 text-muted min-w-0 truncate font-medium">
              {previewLabel}
            </span>
          )}
        </div>
      )}
      <BlurFade duration={0.15}>
        {feedbackContent ? (
          <div
            key="feedback"
            data-testid="pdf-selection-menu-feedback"
            role="status"
            className="flex items-center gap-2.5 rounded-xl px-2.5 py-2"
          >
            {feedbackContent.icon}
            <span className={['text-ql-12 min-w-0 font-medium', feedbackContent.tone].join(' ')}>
              {feedbackContent.text}
            </span>
          </div>
        ) : (
          <div key="actions" className="flex items-stretch gap-1">
            <button
              type="button"
              role="menuitem"
              data-testid="pdf-selection-send"
              disabled={isBusy}
              onClick={onSendToAi}
              style={{
                backgroundColor: 'var(--selection-color-source, var(--accent))',
                color: 'var(--selection-color-ink, var(--accent-foreground))'
              }}
              className="focus-visible:ring-focus group text-ql-12 relative flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden rounded-xl px-2.5 font-semibold whitespace-nowrap shadow-[var(--surface-shadow)] transition-[filter,transform] hover:brightness-105 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
                {feedback === 'working' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Send className="size-3.5" strokeWidth={2.2} />
                )}
              </span>
              <span className="truncate">{t('send_to_ai')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="pdf-selection-draft"
              disabled={isBusy}
              onClick={onAddToDraft}
              className="focus-visible:ring-focus group text-ql-12 text-foreground hover:bg-default focus-visible:bg-default flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
            >
              <span
                style={{ color: 'var(--selection-color-source, var(--accent))' }}
                className="text-accent flex size-4 shrink-0 items-center justify-center transition-colors"
                aria-hidden
              >
                <BookmarkPlus className="size-3.5" strokeWidth={2} />
              </span>
              <span className="truncate">
                {t('pdf_add_to_draft', { defaultValue: 'Taslağa Ekle' })}
              </span>
            </button>
          </div>
        )}
      </BlurFade>
    </div>
  )
}

export default memo(PdfSelectionMenu)
