import { releaseCanvasGpuMemory } from '@features/pdf/capture/useCanvasGpuCleanup'
import type { NativePdfController } from '@features/pdf/native/useNativePdfController'

import { cn } from '@shared/lib/uiUtils'

import { ScrollShadow, Skeleton } from '@heroui/react'
import { FileText } from 'lucide-react'
import { type CSSProperties, memo, useCallback, useEffect, useRef, useState } from 'react'

/** Logical width the page is rasterised at; CSS scales it down to the rail. */
const THUMBNAIL_RENDER_WIDTH = 144

interface PdfThumbnailRailProps {
  controller: NativePdfController
  t: (key: string) => string
}

/**
 * Lazily rendered page thumbnail. The observer defers the PDF.js render until
 * the tile is actually near the viewport, so opening a 500-page document does
 * not start 500 renders at once.
 */
const PdfThumbnail = memo(function PdfThumbnail({
  pageNumber,
  isActive,
  renderPageThumbnail,
  onSelect,
  label
}: {
  pageNumber: number
  isActive: boolean
  renderPageThumbnail: NativePdfController['renderPageThumbnail']
  onSelect: (page: number) => void
  label: string
}) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [isVisible, setIsVisible] = useState(false)
  const [hasRendered, setHasRendered] = useState(false)
  const [hasFailed, setHasFailed] = useState(false)

  useEffect(() => {
    const node = buttonRef.current
    if (!node) return
    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '160px 0px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!isVisible) return
    const canvas = canvasRef.current
    if (!canvas) return
    let isCancelled = false
    const controller = new AbortController()
    void renderPageThumbnail(pageNumber, canvas, THUMBNAIL_RENDER_WIDTH, controller.signal)
      .then(() => {
        if (!isCancelled) setHasRendered(true)
      })
      .catch(() => {
        if (!isCancelled) setHasFailed(true)
      })
    return () => {
      isCancelled = true
      controller.abort()
      releaseCanvasGpuMemory(canvas)
    }
  }, [isVisible, pageNumber, renderPageThumbnail])

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      data-testid={`pdf-thumbnail-${pageNumber}`}
      data-active={isActive ? 'true' : undefined}
      className={cn(
        'group focus-visible:ring-focus motion-normal flex w-full shrink-0 flex-col items-center gap-1 rounded-lg border p-1.5 transition-[background-color,border-color] focus-visible:ring-2 focus-visible:outline-none',
        isActive
          ? 'border-accent/50 bg-surface-secondary ring-accent/25 ring-1'
          : 'hover:border-border hover:bg-surface-secondary border-transparent'
      )}
    >
      <span
        className={cn(
          'bg-surface relative flex w-full items-center justify-center overflow-hidden rounded-sm shadow-[var(--surface-shadow)]',
          !hasRendered && 'min-h-[5.5rem]'
        )}
      >
        {!hasRendered && !hasFailed && (
          <Skeleton aria-hidden className="absolute inset-0 rounded-sm" />
        )}
        {hasFailed ? (
          <FileText className="text-muted/60 my-6 size-5" aria-hidden />
        ) : (
          <canvas ref={canvasRef} className="block h-auto w-full" aria-hidden />
        )}
      </span>
      <span
        className={cn(
          'text-ql-10 tabular-nums transition-colors',
          isActive ? 'text-accent font-semibold' : 'text-muted'
        )}
      >
        {pageNumber}
      </span>
    </button>
  )
})

const PdfThumbnailRail = memo(function PdfThumbnailRail({ controller, t }: PdfThumbnailRailProps) {
  const { totalPages, currentPage, jumpToPage, documentKey, renderPageThumbnail } = controller
  const listRef = useRef<HTMLDivElement>(null)

  const handleSelect = useCallback((page: number) => jumpToPage(page), [jumpToPage])

  // Keep the active page in view, whichever way the user navigated.
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [currentPage])

  return (
    <aside
      aria-label={t('pdf_thumbnails')}
      data-testid="pdf-thumbnail-rail"
      className="border-border bg-surface absolute inset-y-0 left-0 z-20 flex w-[9.75rem] flex-col overflow-hidden border-r shadow-[var(--surface-shadow)]"
    >
      <ScrollShadow
        ref={listRef}
        size={20}
        className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 p-2"
        style={{ '--scroll-shadow-scrollbar-size': '5px' } as CSSProperties}
      >
        {Array.from({ length: totalPages }, (_, index) => {
          const pageNumber = index + 1
          return (
            <PdfThumbnail
              key={`${documentKey}:${pageNumber}`}
              pageNumber={pageNumber}
              isActive={pageNumber === currentPage}
              renderPageThumbnail={renderPageThumbnail}
              onSelect={handleSelect}
              label={`${t('pdf_thumbnails')} ${pageNumber}`}
            />
          )
        })}
      </ScrollShadow>
    </aside>
  )
})

PdfThumbnailRail.displayName = 'PdfThumbnailRail'

export default PdfThumbnailRail
