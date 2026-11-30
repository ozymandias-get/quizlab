import { BlurFade } from '@app/components/ui/blur-fade'
import { MagicCard } from '@app/components/ui/magic-card'
import { Logger } from '@shared/lib/logger'
import { cn } from '@shared/lib/uiUtils'
import {
  Button,
  IconBadge,
  IconButton,
  ListItemCard,
  WithTooltip
} from '@shared/ui/components/primitives'

import { FileText, FolderOpen, Play, Trash } from '@phosphor-icons/react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  type MouseEvent as ReactMouseEvent,
  useCallback
} from 'react'

import { isSamePdfPath } from '../../../lib/pdfPathIdentity'
import { formatRelativeTime, getProgressRatio } from './pdfPlaceholderUtils'
import type { RecentItemView } from './types'

interface PdfRecentListItemProps {
  item: RecentItemView
  activePdfPath: string | undefined
  isInvalid: boolean
  t: (key: string, params?: Record<string, string>) => string
  language: string
  onResume: (item: RecentItemView) => Promise<void>
  onRelink?: (item: RecentItemView) => Promise<void>
  onRemove: (item: RecentItemView) => void
  canClear: boolean
}

function PdfRecentListItem({
  item,
  activePdfPath,
  isInvalid,
  t,
  language,
  onResume,
  onRelink,
  onRemove,
  canClear
}: PdfRecentListItemProps) {
  const resumeItem = useCallback(() => {
    void onResume(item)['catch']((error: unknown) => {
      Logger.error('Failed to resume PDF:', item.path, error)
    })
  }, [item, onResume])

  const relinkItem = useCallback(() => {
    void onRelink?.(item)
  }, [item, onRelink])

  const handleRemove = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      e.preventDefault()
      e.stopPropagation()
      // Belt and braces for the card's own resume handler: the card also
      // ignores clicks that originate inside a button, and React Aria stops
      // its press click from bubbling. A native stop covers a stray listener
      // that is still registered on the same node.
      const native = e.nativeEvent as unknown as { stopImmediatePropagation?: () => void }
      native.stopImmediatePropagation?.()
      onRemove(item)
    },
    [item, onRemove]
  )

  const handleRemovePointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation()
  }, [])

  const handleCardClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      // Guard: ignore clicks that originated from a button (delete/relink/resume)
      if ((e.target as HTMLElement).closest('button')) return
      resumeItem()
    },
    [resumeItem]
  )

  const handleResumeButtonClick = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      e.stopPropagation()
      resumeItem()
    },
    [resumeItem]
  )

  const handleRelinkButtonClick = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      e.stopPropagation()
      relinkItem()
    },
    [relinkItem]
  )

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        resumeItem()
      }
      if (event.key === 'Delete') {
        event.preventDefault()
        event.stopPropagation()
        onRemove(item)
      }
    },
    [resumeItem, item, onRemove]
  )

  const pageMeta = `${t('page')} ${item.page}${item.totalPages ? ` / ${item.totalPages}` : ''}`
  const progress = getProgressRatio(item.page, item.totalPages)
  const progressPercent = Math.round(progress * 100)
  const openedMeta = item.lastOpenedAt
    ? formatRelativeTime(item.lastOpenedAt, language)
    : t('last_opened_unknown')
  const showProgress = !isInvalid && item.totalPages > 0 && Number.isFinite(progress)
  const isActive = !!activePdfPath && isSamePdfPath(item.path, activePdfPath)

  const interactionProps = isInvalid
    ? {}
    : {
        role: 'button' as const,
        tabIndex: 0,
        onClick: handleCardClick,
        onKeyDown: handleKeyDown,
        'aria-label': `${t('continue_reading')}: ${item.name}`
      }

  return (
    <BlurFade className="@container w-full">
      <MagicCard
        className={cn(
          'border-border/80 w-full overflow-hidden rounded-xl',
          isActive && 'ring-focus/30 ring-1'
        )}
      >
        <ListItemCard
          active={isActive}
          className={cn(
            // The outer MagicCard owns the hover surface and border. The inner
            // card stays transparent so a second background cannot be lighter
            // than the outer one (dark `default` is brighter than
            // `surface-secondary`) and the transition does not restart.
            'group relative overflow-hidden rounded-xl border border-transparent bg-transparent p-0 shadow-none',
            isInvalid && 'text-foreground border-danger/30 bg-danger/5'
          )}
          interactive={false}
        >
          {!isInvalid && (
            <span
              aria-hidden
              className="motion-normal pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100 motion-reduce:hidden"
              style={{
                background:
                  'radial-gradient(160px circle at 14% 50%, color-mix(in srgb, var(--selection-color-source, var(--color-accent, #6366f1)) 10%, transparent), transparent 72%)'
              }}
            />
          )}

          {isActive && (
            <span
              aria-hidden
              className="motion-slow absolute inset-y-2 left-0 w-0.5 rounded-full"
              style={{ backgroundColor: 'var(--selection-color-source, var(--focus))' }}
            />
          )}

          <div className="relative flex w-full items-center gap-3 p-3">
            {/* The clickable area is a sibling of the action buttons, not their
                ancestor: no interactive control is nested inside role=button. */}
            <div
              {...interactionProps}
              className={`pdf-recent-item flex min-w-0 flex-1 items-center gap-3 rounded-lg ${
                isInvalid
                  ? ''
                  : 'focus-visible:inset-ring-focus cursor-pointer focus-visible:inset-ring-2 focus-visible:outline-none'
              }`}
            >
              <IconBadge
                icon={FileText}
                variant={isInvalid ? 'danger' : isActive ? 'primary' : 'ghost'}
                size="md"
                className={cn(
                  'motion-normal ease-standard shrink-0 transition-[color,background-color,border-color,transform] group-hover:scale-105 motion-reduce:scale-100',
                  // Neutral/active cards get a slightly stronger file glyph on
                  // hover or keyboard focus. Invalid and active variants already
                  // carry status colour and must not be repainted.
                  !isInvalid &&
                    !isActive &&
                    'group-hover:border-border-secondary group-hover:text-foreground group-focus-within:text-foreground'
                )}
              />

              <div className="min-w-0 flex-1">
                <div
                  className="text-ql-13 text-foreground truncate font-semibold"
                  title={item.name}
                >
                  {item.name}
                </div>
                <div
                  className={`text-ql-12 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 font-normal ${isInvalid ? 'text-danger' : 'text-muted'}`}
                >
                  {showProgress ? (
                    <span
                      className="text-ql-10 border-border/80 bg-default/70 text-muted inline-flex items-center rounded-full border px-2 py-0.5 font-semibold whitespace-nowrap tabular-nums"
                      data-testid="pdf-recent-progress-label"
                    >
                      {t('pdf_page_progress', {
                        page: String(item.page),
                        total: String(item.totalPages),
                        percent: String(progressPercent)
                      })}
                    </span>
                  ) : (
                    <span className="whitespace-nowrap">{pageMeta}</span>
                  )}
                  {/* A leading "·" on a wrapped second line reads as a list
                      bullet. Keep it only when the row is wide enough to stay
                      on one line; the flex gap still separates the two values
                      in narrow cards. */}
                  <span aria-hidden className="text-muted/60 hidden @min-[420px]:inline">
                    &middot;
                  </span>
                  <span className="min-w-0 truncate">{openedMeta}</span>
                </div>
                {isInvalid && (
                  <div className="text-ql-12 text-danger mt-1.5">{t('recent_invalid_hint')}</div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {isInvalid ? (
                onRelink ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleRelinkButtonClick}
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="text-foreground motion-normal hover:border-success/40 hover:bg-success-soft hover:text-success ease-standard transition-colors"
                    aria-label={t('choose_new_location')}
                    title={t('choose_new_location')}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span className="text-ql-12 hidden @min-[440px]:inline">
                      {t('choose_new_location_short')}
                    </span>
                  </Button>
                ) : null
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleResumeButtonClick}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="text-muted motion-normal group-hover:text-foreground group-focus-within:text-foreground hover:bg-default hover:text-foreground ease-standard size-8 shrink-0 rounded-lg p-0 transition-[color,background-color]"
                  aria-label={t('continue_reading')}
                  title={t('continue_reading')}
                >
                  <Play className="h-3.5 w-3.5" />
                </Button>
              )}

              {canClear && (
                <WithTooltip label={t('remove_from_history')}>
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="compact"
                    onClick={handleRemove}
                    onPointerDown={handleRemovePointerDown}
                    onMouseDown={(e: React.MouseEvent<HTMLButtonElement>) => e.stopPropagation()}
                    className="text-muted/70 motion-normal hover:bg-danger/10 hover:text-danger focus-visible:ring-danger/20 ease-standard opacity-70 transition-[opacity,background-color,color] group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={t('remove_from_history')}
                  >
                    <Trash className="h-3.5 w-3.5" />
                  </IconButton>
                </WithTooltip>
              )}
            </div>
          </div>

          {showProgress && (
            <div aria-hidden className="bg-default/60 h-[2px] w-full">
              <div
                className="h-full rounded-r-full transition-[width] duration-300"
                style={{
                  width: `${Math.min(100, Math.max(2, progressPercent))}%`,
                  backgroundColor:
                    'color-mix(in srgb, var(--selection-color-source, var(--color-accent, #6366f1)) 75%, transparent)'
                }}
              />
            </div>
          )}
        </ListItemCard>
      </MagicCard>
    </BlurFade>
  )
}

export default memo(PdfRecentListItem)
