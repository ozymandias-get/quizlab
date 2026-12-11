import { BlurFade } from '@app/components/ui/blur-fade'
import { MagicCard } from '@app/components/ui/magic-card'
import { Button } from '@shared/ui/components/primitives'

import { FileText, Upload } from 'lucide-react'
import { memo, useCallback } from 'react'

import type { LastReadingInfo, PdfReadingProgressProps } from '../../hooks/types'
import PdfRecentControls from './pdfPlaceholder/PdfRecentControls'
import PdfRecentList from './pdfPlaceholder/PdfRecentList'
import { usePdfPlaceholderState } from './pdfPlaceholder/usePdfPlaceholderState'

interface PdfPlaceholderProps extends Pick<
  PdfReadingProgressProps,
  'onResumePdf' | 'onClearResumePdf' | 'onRestoreResumePdf' | 'onRelinkPdf'
> {
  onSelectPdf: () => void
  lastReadingInfo?: LastReadingInfo[] | null
}

function PdfPlaceholder({
  onSelectPdf,
  onResumePdf,
  onClearResumePdf,
  onRestoreResumePdf,
  onRelinkPdf,
  lastReadingInfo
}: PdfPlaceholderProps) {
  const {
    t,
    language,
    recentItems,
    processedItems,
    groupedItems,
    invalidPaths,
    searchQuery,
    sortMode,
    isMobileSearchOpen,
    shouldShowAdvancedControls,
    setSearchQuery,
    setSortMode,
    toggleMobileSearch,
    handleResume,
    handleRelink,
    handleRemove,
    handleClearAll
  } = usePdfPlaceholderState({
    onResumePdf,
    onClearResumePdf,
    onRestoreResumePdf,
    onRelinkPdf,
    lastReadingInfo
  })

  const translate = useCallback(
    (key: string, params?: Record<string, string>) => (params ? t(key, params) : t(key)),
    [t]
  )

  return (
    /* Top-aligned (not `justify-center`): with centring, the hero drifted
       upward every time the reading history grew. On wide panels the hero and
       the history sit side by side so a long list cannot squeeze the primary
       "open a PDF" action; on narrow panels they stack and the list scrolls. */
    <div className="animate-surface-in motion-slow flex h-full flex-col items-center overflow-hidden px-4 py-6 select-none motion-reduce:animate-none sm:px-6 sm:py-7">
      <div className="@container h-full w-full max-w-5xl">
        <div className="grid h-full min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-5 @min-[680px]:grid-cols-[minmax(0,300px)_minmax(0,1fr)] @min-[680px]:grid-rows-1 @min-[680px]:gap-4 @min-[860px]:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          {/* Hero — a compact drop surface, vertically centred against the
              reading history so the column does not read as a small card
              stranded above a dead half-panel. */}
          <BlurFade className="w-full self-center">
            <MagicCard className="border-border hover:border-border-secondary w-full overflow-hidden rounded-2xl border-dashed">
              <div className="group relative flex min-h-[260px] w-full flex-col items-center justify-center gap-4 rounded-2xl bg-transparent px-6 py-8 text-center">
                <span
                  aria-hidden
                  className="motion-normal ease-standard pointer-events-none absolute inset-0 opacity-0 transition-opacity group-focus-within/magic:opacity-100 group-hover/magic:opacity-100 motion-reduce:hidden"
                  style={{
                    background:
                      'radial-gradient(200px circle at 50% 34%, color-mix(in srgb, var(--selection-color-source, var(--color-accent, #6366f1)) 10%, transparent), transparent 72%)'
                  }}
                />
                <span
                  aria-hidden
                  className="motion-slow relative flex size-14 items-center justify-center rounded-2xl border shadow-[var(--surface-shadow)]"
                  style={{
                    color: 'var(--selection-color-source, var(--accent))',
                    backgroundColor:
                      'color-mix(in srgb, var(--selection-color-source, var(--accent)) 12%, transparent)',
                    borderColor:
                      'color-mix(in srgb, var(--selection-color-source, var(--accent)) 25%, transparent)'
                  }}
                >
                  <Upload className="h-6 w-6" />
                </span>

                <div className="relative space-y-1.5">
                  <h2 className="text-ql-16 text-foreground tracking-ql-tight font-semibold">
                    {t('no_pdf_loaded')}
                  </h2>
                  <p className="text-ql-12 text-muted mx-auto max-w-[260px] leading-relaxed">
                    {t('drop_pdf_here')}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={onSelectPdf}
                  data-pdf-empty-cta=""
                  className="focus-visible:ring-focus border-border-secondary bg-surface-tertiary text-foreground hover:border-border-tertiary hover:bg-surface-secondary data-[hovered=true]:bg-surface-secondary relative h-9 cursor-pointer gap-2 rounded-xl border px-4 font-semibold shadow-[var(--surface-shadow)] [--button-bg-hover:transparent] [--button-bg-pressed:transparent]"
                  aria-label={t('select_pdf')}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{t('select_pdf')}</span>
                </Button>
              </div>
            </MagicCard>
          </BlurFade>

          {/* Recent Reading Section */}
          <div className="border-border flex min-h-0 w-full flex-col gap-4 border-t pt-5 text-left @min-[680px]:border-t-0 @min-[680px]:border-l @min-[680px]:pt-0 @min-[680px]:pl-4">
            <PdfRecentControls
              t={t}
              recentCount={recentItems.length}
              shouldShowAdvancedControls={shouldShowAdvancedControls}
              searchQuery={searchQuery}
              sortMode={sortMode}
              isMobileSearchOpen={isMobileSearchOpen}
              canClear={!!onClearResumePdf}
              onSearchQueryChange={setSearchQuery}
              onSortModeChange={setSortMode}
              onToggleMobileSearch={toggleMobileSearch}
              onClearAll={handleClearAll}
            />

            <div className="custom-scrollbar -mr-1 flex min-h-0 flex-1 flex-col overflow-y-auto pr-1">
              <PdfRecentList
                t={translate}
                language={language}
                recentCount={recentItems.length}
                processedCount={processedItems.length}
                groupedItems={groupedItems}
                invalidPaths={invalidPaths}
                canResume={!!onResumePdf}
                canClear={!!onClearResumePdf}
                onResume={handleResume}
                onRelink={onRelinkPdf ? handleRelink : undefined}
                onRemove={handleRemove}
                onClearSearch={() => setSearchQuery('')}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default memo(PdfPlaceholder)
