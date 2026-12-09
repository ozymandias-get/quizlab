import { AI_DRAFT_DRIVE_SLOT_ID, AI_DRAFT_SLOT_ID } from '@features/pdf'

import { subscribeDomSlot } from '@shared/lib/domSlot'

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type AiDraftPlacement = 'inline' | 'floating' | 'docked'

interface DraftTarget {
  slot: HTMLElement | null
  placement: AiDraftPlacement
}

/**
 * `isConnected` alone is not enough: the PDF viewer stays mounted with
 * `display:none` when a Drive tab is active, so its slot is in the document but
 * cannot display the composer. jsdom has no layout, so there we fall back to
 * checking the ancestor display chain.
 */
function isSlotVisible(slot: HTMLElement | null): slot is HTMLElement {
  if (!slot?.isConnected || typeof window === 'undefined') return false
  const hasDocumentLayout = document.documentElement.getClientRects().length > 0
  if (hasDocumentLayout) return slot.getClientRects().length > 0

  let node: HTMLElement | null = slot
  while (node && node !== document.body) {
    if (window.getComputedStyle(node).display === 'none') return false
    node = node.parentElement
  }
  return true
}

/**
 * AI Taslağı katmanı — PDF sahnesinin üzerine yerleşir.
 *
 * Kontrol PDF'den toplanan içeriğin sahibidir, bu yüzden PDF sahnesinde, yüzen
 * bir katman olarak durur. Sahne `relative` bir kutu olduğu için portal edilen
 * dock mutlak konumlanır: **PDF'in ölçüsü hiç değişmez**, sayfa yeniden akmaz,
 * zoom ve kaydırma konumu korunur, ikinci PDF yüzeyinde (odak modu) de kendiliğinden
 * doğru yere düşer.
 *
 * PDF paneli hiç mount olmadığında (uygulama açılışı, PDF ekleme ekranı) yuva
 * kayıtlı olmaz. **Boş** taslakta bu durumda hiçbir şey render edilmez: PDF
 * olmadan yüzen bir "AI Taslağı" kutusu kullanıcıya kazandırmaz, yalnızca ekranın
 * sol alt köşesinde yüzen bir gürültü olur.
 *
 * Ancak taslak **dolu**ysa erişim kaybolmaz. Kullanıcı PDF sekmesini içerik
 * toplamış halde kapatırsa kuyruk uygulama belleğinde durmaya devam eder ve
 * gönderilebilir olmalıdır; bu durumda yedek konum devreye girer.
 *
 * Yazılımın sahibi burada değil: bu katman yalnızca yuvayı bulur ve içeriği
 * oraya taşır. Kimliğin/aksiyonların sahibi app katmanındaki taslak kontrolüdür,
 * yuva ise PDF özelliğine aittir — ikisi de birbirini tanımak zorunda değildir.
 *
 * ## Kararlı portal kabı
 *
 * `inline ↔ floating` geçişinde portal hedefi değişse bile React ağacı
 * **yeniden kurulmaz**. Katman tek bir `div` üretir ve onu PDF yuvasına ya da
 * `<body>`ye taşır; `createPortal` her zaman aynı kaba yazar. Doğrudan
 * `createPortal` ↔ fragment arasında geçiş yapmak, composer'ı (ve ek notu,
 * hızlı işlem seçimini, gönderim durumunu) her geçişte unmount ederdi.
 * `display: contents` kabın kendisi yerleşim üretmediği için PDF yuvasındaki
 * konumlanma eskisiyle aynı kalır.
 */
function AiDraftLayer({
  hasContent,
  children
}: {
  hasContent: boolean
  children: (placement: AiDraftPlacement) => ReactNode
}) {
  const [pdfSlot, setPdfSlot] = useState<HTMLElement | null>(null)
  const [driveSlot, setDriveSlot] = useState<HTMLElement | null>(null)
  const [target, setTarget] = useState<DraftTarget>({ slot: null, placement: 'floating' })
  const targetRef = useRef<DraftTarget>(target)
  // Kararlı portal kabı: kimliği render'lar arasında değişmez.
  const containerRef = useRef<HTMLDivElement | null>(null)
  if (containerRef.current === null) containerRef.current = document.createElement('div')
  const container = containerRef.current

  useEffect(() => subscribeDomSlot(AI_DRAFT_SLOT_ID, setPdfSlot), [])
  useEffect(() => subscribeDomSlot(AI_DRAFT_DRIVE_SLOT_ID, setDriveSlot), [])

  /**
   * Picks the slot from the *rendered* layout, not from registry presence.
   * The PDF slot remains registered while its viewer is `display:none` behind
   * an active Drive tab; the Drive footer slot is the only visible target then.
   */
  useLayoutEffect(() => {
    const resolve = () => {
      const drive = hasContent && isSlotVisible(driveSlot) ? driveSlot : null
      const pdf = isSlotVisible(pdfSlot) ? pdfSlot : null
      const next: DraftTarget = drive
        ? { slot: drive, placement: 'docked' }
        : pdf
          ? { slot: pdf, placement: 'inline' }
          : { slot: null, placement: 'floating' }

      const previous = targetRef.current
      if (previous.slot === next.slot && previous.placement === next.placement) return
      targetRef.current = next
      setTarget(next)
    }

    resolve()
    if (typeof ResizeObserver !== 'function') return
    // A tab switch changes the ancestor display without changing the slot
    // element. The observer turns that layout change into a fresh choice.
    const observer = new ResizeObserver(resolve)
    if (pdfSlot) observer.observe(pdfSlot)
    if (driveSlot) observer.observe(driveSlot)
    return () => observer.disconnect()
  }, [driveSlot, hasContent, pdfSlot])

  // A Drive footer exists to reserve layout only for real draft content. In the
  // commit that clears the last item, the previous target is still `docked`;
  // do not portal into it for that frame and briefly shrink the Drive page.
  const isDockedWithoutContent = !hasContent && target.placement === 'docked'

  useLayoutEffect(() => {
    container.style.display = 'contents'
    if (target.slot && !isDockedWithoutContent) target.slot.appendChild(container)
    else if (hasContent) document.body.appendChild(container)
    else container.remove()

    return () => container.remove()
  }, [container, isDockedWithoutContent, hasContent, target])

  if (isDockedWithoutContent) return null
  if (!target.slot && !hasContent) return null

  return createPortal(children(target.placement), container)
}

export default AiDraftLayer
