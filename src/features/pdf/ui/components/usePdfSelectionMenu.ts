import type { PdfFile, SelectionPosition } from '@shared-core/types'

import { buildPdfSourceMeta, type PdfSourceMeta } from '@app/providers/ai/pdfSource'
import { decorateTextWithSource } from '@app/providers/ai/pdfSource'
import { useAppToolActions } from '@app/providers/AppToolContext'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getRangeClientRects } from '../../native/nativePdfDom'
import {
  computeSelectionMenuAnchor,
  type MenuAnchor,
  resolveSelectionPageRange
} from '../../text/selectionPage'
import type { SelectionMenuFeedback } from './PdfSelectionMenu'

interface TextSelectionSnapshot {
  text: string
  position: MenuAnchor
  source: PdfSourceMeta | null
  requestId: number
}

interface UsePdfSelectionMenuOptions {
  containerRef: React.RefObject<HTMLElement | null>
  pdfFile: PdfFile | null
  currentPage: number
  totalPages: number
  /**
   * Zoom/ölçek belirteci. Değiştiğinde PDF.js metin katmanını yeniden kurar,
   * seçim geometrisi geçersizlenir; menü yanlış yerde kalmaz, kapanır.
   */
  zoomToken?: number | string
  /**
   * El aracı ya da basılı tutulan Space ile pan etkin. Pan, işaretçiyi sahiplenir:
   * metin seçimi kapalıdır ve açık kalan bir seçim menüsü sayfanın üzerinde
   * asılı kalmamalıdır.
   */
  isPanActive?: boolean
}

/**
 * İkili seçim menüsünün durum ve konumlandırma akışı.
 *
 * ## Konumlandırma — tek karar
 *
 * Seçim bitişinin gerçek DOM Range geometrisi (`position.endRect`, viewport
 * koordinatları) yakalanır; menü konumu `computeSelectionMenuAnchor` ile
 * **bir kez** hesaplanır — gerçek bitiş rect'i + gerçek menü ölçüsü + PDF
 * paneli/viewport sınırları. Seçim noktasından yapay dikdörtgen üretip ikinci
 * bir tahmin dönüşümü uygulanmaz.
 *
 * Scroll ve resize sırasında menü canlı seçim geometrisinden yeniden
 * hesaplanır (rAF ile, yalnızca konum gerçekten değiştiyse state güncellenir).
 * Sayfa değişimi, belge değişimi veya zoom seçim geometrisini geçersizlediği
 * için menüyü kapatır.
 *
 * ## Koordinat sistemi
 *
 * Tüm değerler viewport (client) koordinatıdır; menü `position: fixed` olarak
 * `document.body`'ye portal'lanır, bu sayede katman ve transform bağlamından
 * etkilenmez.
 */
export function usePdfSelectionMenu({
  containerRef,
  pdfFile,
  currentPage,
  totalPages,
  zoomToken,
  isPanActive = false
}: UsePdfSelectionMenuOptions) {
  const { queueTextForAi, sendTextDirectToAi } = useAppToolActions()
  const [menu, setMenu] = useState<TextSelectionSnapshot | null>(null)
  const [feedback, setFeedback] = useState<SelectionMenuFeedback>('idle')
  /** True while the page is scrolling: the bubble fades out instead of hanging. */
  const [isScrolling, setIsScrolling] = useState(false)
  const scrollIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    return () => {
      mountedRef.current = false
    }
  }, [])
  const requestIdRef = useRef(0)
  const menuRef = useRef<TextSelectionSnapshot | null>(null)
  menuRef.current = menu
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearFeedbackTimer = useCallback(() => {
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current)
      feedbackTimerRef.current = null
    }
  }, [])

  useEffect(() => clearFeedbackTimer, [clearFeedbackTimer])

  const closeMenu = useCallback(() => {
    clearFeedbackTimer()
    setFeedback('idle')
    setMenu(null)
  }, [clearFeedbackTimer])

  /**
   * Canlı seçimin bitiş rect'i — scroll/resize sırasında menüyü takip ettirmek
   * için. Seçim artık DOM'da yoksa (silinmiş, sayfa yeniden kurulmuş) null.
   */
  const readLiveEndRect = useCallback((): {
    top: number
    bottom: number
    left: number
    right: number
  } | null => {
    try {
      const selection = typeof window !== 'undefined' ? window.getSelection() : null
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
      const range = selection.getRangeAt(0)
      if (!range.commonAncestorContainer?.isConnected) return null
      const container = containerRef.current
      if (container && !container.contains(range.commonAncestorContainer)) return null
      const rects = getRangeClientRects(range)
      const end = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect()
      if (end.width <= 0 && end.height <= 0) return null
      // Once the selected text scrolls out of the viewport the menu should not
      // clamp itself to the panel edge over unrelated content.
      const containerRect = containerRef.current?.getBoundingClientRect()
      if (containerRect && (end.bottom < containerRect.top || end.top > containerRect.bottom)) {
        return null
      }
      return { top: end.top, bottom: end.bottom, left: end.left, right: end.right }
    } catch {
      return null
    }
  }, [containerRef])

  const anchorFromEndRect = useCallback(
    (endRect: { top: number; bottom: number; left: number; right: number }): MenuAnchor => {
      const containerRect = containerRef.current?.getBoundingClientRect() ?? null
      return computeSelectionMenuAnchor(
        endRect,
        containerRect
          ? {
              top: containerRect.top,
              bottom: containerRect.bottom,
              left: containerRect.left,
              right: containerRect.right
            }
          : null
      )
    },
    [containerRef]
  )

  const handleSelection = useCallback(
    (text: string, position: SelectionPosition | null) => {
      // Trailing whitespace is noise, but leading whitespace can be a nested
      // list level produced by the layout serializer. Trimming it would flatten
      // the selected item's hierarchy, so only the tail is removed.
      const normalized = text.replace(/\s+$/u, '')
      if (normalized.trim().length === 0 || !position) {
        // Seçim yapılmayan sıradan tıklamada menü görünmesin; mevcut taslak silinmez.
        if (menuRef.current) closeMenu()
        return
      }

      // Tek konumlandırma kararı: gerçek bitiş rect'i (extractSelectedText'in
      // DOM Range'den ölçtüğü son satır) + PDF paneli sınırları. Yapay dikdörtgen
      // ve ikinci tahmin dönüşü yok.
      const endRect = position.endRect ?? {
        top: position.top,
        bottom: position.top,
        left: position.left,
        right: position.left
      }
      const anchor = anchorFromEndRect(endRect)

      // Aynı içerik **ve aynı menü konumu** için yeniden konumlandırma yapma.
      //
      // Karşılaştırılan iki değer de `anchor`. Öncesi burada saklanan konu ile
      // `position.top/left` karşılaştırılıyordu; o ikisi farklı kurallardan
      // gelen farklı koordinat sistemleriydi (saklanan: menünün gerçek ölçüsü
      // ve panel sınırlarıyla kelepçelenmiş konum; gelen: seçimin bittiği nokta).
      // Bu yüzden guard ya hiç ateşlemiyordu ya da sayılar çakıştığında **yanlış**
      // ateşleyip menüyü içerikten ayrılmış bir yerde bırakıyordu.
      const prev = menuRef.current
      if (
        prev &&
        prev.text === normalized &&
        Math.abs(prev.position.top - anchor.top) < 1 &&
        Math.abs(prev.position.left - anchor.left) < 1
      ) {
        return
      }

      let range: { page: number; pageEnd?: number } | null = null
      try {
        range = resolveSelectionPageRange(
          typeof window !== 'undefined' ? window.getSelection() : null,
          currentPage
        )
      } catch {
        range = { page: currentPage }
      }
      const page = range?.page ?? currentPage
      const source: PdfSourceMeta | null = buildPdfSourceMeta({
        file: pdfFile
          ? {
              path: pdfFile.path,
              streamUrl: pdfFile.streamUrl,
              name: pdfFile.name,
              size: pdfFile.size
            }
          : null,
        page,
        pageEnd: range?.pageEnd,
        totalPages: totalPages >= 1 ? totalPages : undefined,
        captureKind: 'text-selection'
      })

      const requestId = ++requestIdRef.current
      clearFeedbackTimer()
      setFeedback('idle')
      setMenu({
        text: normalized,
        position: { top: anchor.top, left: anchor.left },
        source,
        requestId
      })
    },
    [anchorFromEndRect, clearFeedbackTimer, closeMenu, currentPage, pdfFile, totalPages]
  )

  // Scroll/resize: menü canlı seçim geometrisini takip eder (rAF, tek ölçüm).
  // Seçim DOM'dan kalktıysa menü kapanır — yanlış yerde yalnız kalmaz.
  useEffect(() => {
    if (!menu || feedback !== 'idle') return
    const schedule = () => {
      // While the page is moving the bubble cannot track it reliably, so it
      // fades out; once scrolling stops it is re-anchored in one measurement.
      setIsScrolling(true)
      if (scrollIdleTimerRef.current) clearTimeout(scrollIdleTimerRef.current)
      scrollIdleTimerRef.current = setTimeout(() => {
        scrollIdleTimerRef.current = null
        const endRect = readLiveEndRect()
        if (!endRect) {
          setIsScrolling(false)
          closeMenu()
          return
        }
        const next = anchorFromEndRect(endRect)
        setMenu((prev) => {
          if (!prev) return prev
          if (prev.position.top === next.top && prev.position.left === next.left) return prev
          return { ...prev, position: next }
        })
        setIsScrolling(false)
      }, 120)
    }
    const container = containerRef.current
    // The scrollport is the descendant `[data-native-pdf-scroll]`, not the
    // outer viewer box. Native scroll events do not bubble, so the listener has
    // to run in the capture phase or the menu never follows a scrolled page.
    container?.addEventListener('scroll', schedule, { passive: true, capture: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (scrollIdleTimerRef.current) {
        clearTimeout(scrollIdleTimerRef.current)
        scrollIdleTimerRef.current = null
      }
      if (mountedRef.current) setIsScrolling(false)
      container?.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
    }
  }, [menu, feedback, readLiveEndRect, anchorFromEndRect, closeMenu, containerRef])

  /**
   * "Taslağa Ekle" — ekleme sonucunu **kontrol ederek** bildirir.
   *
   * Kuyruk reddederse (limit dolu, içerik geçersiz) menü `error` durumuna geçer
   * ve **menü açık kalır**: seçim kaybolmaz, içerik kaybolmaz, kullanıcı öğelerini
   * azaltıp aynı tıklamayı yeniden deneyebilir. Sahte bir başarı göstermek,
   * kullanıcının içeriğinin kaybolduğunu sandığı ama kaybolmadığı bir durumu
   * yaratırdı.
   *
   * Kabul edildiğinde ise **sessiz** kapanır: içerik taslakta görünür olup sayacı
   * bir artar, yani sonuç zaten kendini gösterir. Menüde ayrıca "eklendi"
   * yazması aynı olayı ikinci kez anlatırdı.
   */
  const handleAddToDraft = useCallback(() => {
    const snapshot = menuRef.current
    if (!snapshot || feedback === 'working') return
    // Taslağa Ekle hiçbir koşulda gönderim tetiklemez; global autoSend'e dokunmaz.
    const isAccepted = queueTextForAi(snapshot.text, {
      source: snapshot.source
    })
    clearFeedbackTimer()
    if (!isAccepted) {
      // Kısa bildirim, sonra menü eylemleriyle kalıcı olarak açık kalır.
      setFeedback('error')
      feedbackTimerRef.current = setTimeout(() => {
        feedbackTimerRef.current = null
        if (menuRef.current) setFeedback('idle')
      }, 1800)
      return
    }
    closeMenu()
    // Seçim yalnızca **ekleme gerçekten gerçekleştiğinde** temizlenir; reddedilen
    // eklemede seçili içerik kullanıcının elinde kalır.
    try {
      window.getSelection()?.removeAllRanges()
    } catch {
      // best-effort
    }
  }, [clearFeedbackTimer, closeMenu, feedback, queueTextForAi])

  const handleSendDirect = useCallback(async () => {
    const snapshot = menuRef.current
    if (!snapshot || feedback === 'working') return
    setFeedback('working')
    try {
      // Doğrudan gönderim taslak kuyruğuna eklemez, mevcut taslağı tüketmez/silmez.
      const decorated = decorateTextWithSource(snapshot.text, snapshot.source, 'text')
      const result = await sendTextDirectToAi(decorated, {
        ...(snapshot.source?.docName ? { sourceDocument: { name: snapshot.source.docName } } : {})
      })
      if (result?.success) {
        // Hem teslim hem hazırlama sessizdir: mesaj site kutusunda belirir,
        // menü kapanır. Hızlı arka arkaya seçimde yeni bir menü açıldıysa
        // yeni menünün durumu elle sıfırlanmaz.
        if (menuRef.current?.requestId === snapshot.requestId) {
          closeMenu()
          setFeedback('idle')
        }
        try {
          window.getSelection()?.removeAllRanges()
        } catch {
          // best-effort
        }
      } else {
        // Hata: menü aniden yok olmaz, eylemler geri gelir.
        setFeedback('idle')
      }
    } catch {
      setFeedback('idle')
    }
  }, [closeMenu, feedback, sendTextDirectToAi])

  // Yeni PDF sayfasına geçerken eski menü yanlış yerde kalmasın.
  useEffect(() => {
    if (menuRef.current) closeMenu()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: close on page change only; closeMenu must not retrigger
  }, [currentPage])

  // Zoom/ölçek değişimi metin katmanını yeniden kurar; seçim geometrisi
  // geçersizdir. Menü takip etmeye çalışmaz, kapanır.
  useEffect(() => {
    if (zoomToken === undefined) return
    if (menuRef.current) closeMenu()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: close on zoom-token change only; closeMenu must not retrigger
  }, [zoomToken])

  // Pan etkinleştiğinde (el aracı veya Space) metin seçimi kapanır. Önceden
  // açılmış bir menü kapatılmazsa sayfanın üzerinde asılı kalır ve sürükleyen
  // kullanıcının yolunu keser. Seçimin kendisi silinmez: kullanıcı pan bittikten
  // sonra seçimini kopyalayabilir.
  useEffect(() => {
    if (!isPanActive) return
    if (menuRef.current) closeMenu()
  }, [isPanActive, closeMenu])

  // PDF değiştiğinde eski metadata yanlış dosyaya bağlanmasın.
  const docKey = pdfFile ? `${pdfFile.path}::${pdfFile.streamUrl}::${pdfFile.name}` : 'none'
  useEffect(() => {
    if (menuRef.current) closeMenu()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: close on document change only; closeMenu must not retrigger
  }, [docKey])

  return useMemo(
    () => ({
      menu,
      feedback,
      isScrolling,
      handleSelection,
      handleAddToDraft,
      handleSendDirect,
      closeMenu
    }),
    [menu, feedback, isScrolling, handleSelection, handleAddToDraft, handleSendDirect, closeMenu]
  )
}
