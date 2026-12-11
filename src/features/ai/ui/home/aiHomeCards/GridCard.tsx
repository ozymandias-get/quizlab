import { MagicCard } from '@app/components/ui/magic-card'
import { cn } from '@shared/lib/uiUtils'
import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@shared/ui/components/primitives'
import { getAiIcon } from '@ui/components/Icons'

import { ArrowUpRight, Star } from 'lucide-react'
import { type CSSProperties, type DragEvent, type KeyboardEvent, memo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import type { AiSiteMap } from '../../../model/home'
import { safeAiAccentColor } from '../../../model/home'
import {
  HOME_CARD_BODY_BUTTON_CLASS,
  HomeCardAccentGlow,
  HomeCardIconTile,
  syncTruncatedTitle
} from '../homeCardPrimitives'

/**
 * Reserving the same minimum height for every card keeps the grid rows on one
 * baseline instead of letting a shorter label shrink its row. `1.625rem` covers
 * the vertical padding plus the text top margin; `38px` is the fixed text stack
 * and border.
 */
const AI_HOME_GRID_CARD_MIN_HEIGHT: CSSProperties = {
  minHeight: 'calc(1.625rem + 38px)'
}

interface GridCardProps {
  isActive: boolean
  isDragging: boolean
  isDropTarget?: boolean
  isFavorite?: boolean
  itemId: string
  onClick: (itemId: string) => void
  onDragEnd: () => void
  onDragLeave?: (itemId: string, event: DragEvent) => void
  onDragOver: (itemId: string, event: DragEvent) => void
  onDragStart: (itemId: string) => void
  onDrop: (event: DragEvent) => void
  onMove?: (itemId: string, delta: -1 | 1) => void
  onToggleFavorite?: (itemId: string, previousControl?: HTMLElement) => void
  site: NonNullable<AiSiteMap[string]>
}

const GridCard = memo<GridCardProps>(function GridCard({
  isActive,
  isDragging,
  isDropTarget = false,
  isFavorite = false,
  itemId,
  onClick,
  onDragEnd,
  onDragLeave,
  onDragOver,
  onDragStart,
  onDrop,
  onMove,
  onToggleFavorite,
  site
}: GridCardProps) {
  const { t } = useTranslation()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const accent = safeAiAccentColor(site.color)
  const displayName = site.displayName || site.name || itemId
  const favoriteActionLabel = `${t(isFavorite ? 'remove_favorite_model' : 'add_favorite_model')}: ${displayName}`
  const icon = getAiIcon(site.icon || itemId)

  // A missing logo becomes a deliberate monogram, not a bare letter: same
  // gradient/ring language as the rest of the card surfaces.
  const letterFallback = (
    <span
      aria-hidden
      className="border-accent/25 bg-accent/10 text-accent text-ql-13 flex size-full items-center justify-center rounded-[inherit] border font-bold uppercase"
    >
      {displayName.charAt(0)}
    </span>
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!onMove || !event.altKey || event.ctrlKey || event.metaKey) return
    const isPrevious = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    const isNext = event.key === 'ArrowRight' || event.key === 'ArrowDown'
    if (!isPrevious && !isNext) return
    event.preventDefault()
    onMove(itemId, isPrevious ? -1 : 1)
    requestAnimationFrame(() => {
      if (buttonRef.current && document.activeElement !== buttonRef.current) {
        buttonRef.current.focus()
      }
    })
  }

  return (
    <div
      role="presentation"
      draggable
      onDragStart={() => onDragStart(itemId)}
      onDragOver={(event) => onDragOver(itemId, event)}
      onDragLeave={onDragLeave ? (event) => onDragLeave(itemId, event) : undefined}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      style={{ opacity: isDragging ? 0.4 : 1 }}
    >
      <div className="relative h-full">
        <MagicCard
          className={cn(
            'h-full rounded-xl',
            isDropTarget
              ? 'border-accent/60 bg-surface-secondary ring-accent/70 ring-2'
              : isActive
                ? 'border-border-secondary bg-surface-secondary/60 hover:border-border-tertiary ring-accent/35 ring-1'
                : ''
          )}
        >
          <Button
            ref={buttonRef}
            type="button"
            variant="ghost"
            onClick={() => onClick(itemId)}
            onKeyDown={handleKeyDown}
            // Keep the button's accessible name focused on the platform title
            // while displaying the domain line cleanly below it.
            aria-label={displayName}
            // The card that belongs to an open tab is visually marked; name that
            // state so it is not colour/ring-only.
            aria-current={isActive ? 'true' : undefined}
            aria-keyshortcuts={
              onMove ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined
            }
            style={AI_HOME_GRID_CARD_MIN_HEIGHT}
            className={cn('group', HOME_CARD_BODY_BUTTON_CLASS)}
          >
            <HomeCardAccentGlow accent={accent} isActive={isActive} />
            <div className="relative flex w-full items-center gap-3">
              <HomeCardIconTile accent={accent} icon={icon} fallback={letterFallback} />
              <div className="min-w-0 flex-1">
                <h3
                  className="text-ql-13 text-foreground truncate font-semibold"
                  onMouseEnter={(event) => syncTruncatedTitle(event.currentTarget, displayName)}
                >
                  {displayName}
                </h3>
              </div>
              {/* Always reserve the status slot so activating a card never
                  changes the text width or shifts the arrow. */}
              <span className="flex size-2 shrink-0 items-center justify-center">
                {isActive && (
                  <span className="size-2 rounded-full" style={{ background: accent }} />
                )}
              </span>
              <div className="text-muted/60 group-hover/magic:text-foreground motion-normal shrink-0 opacity-0 transition-[opacity,color] group-hover/magic:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100">
                <ArrowUpRight className="h-3.5 w-3.5" />
              </div>
            </div>
          </Button>

          {onToggleFavorite && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-favorite-toggle={itemId}
                  aria-pressed={isFavorite}
                  aria-label={favoriteActionLabel}
                  onClick={(event) => {
                    event.stopPropagation()
                    // Adding or removing a favorite can move the card to another
                    // grid. Only a keyboard-focused control needs its focus handed
                    // to the platform's new star; a pointer click must not pull
                    // focus back later.
                    const previousControl =
                      document.activeElement === event.currentTarget
                        ? event.currentTarget
                        : undefined
                    onToggleFavorite(itemId, previousControl)
                  }}
                  className="text-muted/70 group-hover/magic:text-muted hover:text-foreground hover:bg-default focus-visible:ring-focus motion-normal absolute end-2 top-1/2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <Star
                    aria-hidden
                    className="size-3.5"
                    fill={isFavorite ? 'currentColor' : 'none'}
                    style={isFavorite ? { color: accent } : undefined}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{favoriteActionLabel}</TooltipContent>
            </Tooltip>
          )}
        </MagicCard>
      </div>
    </div>
  )
})

export default GridCard
