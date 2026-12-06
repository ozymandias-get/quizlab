import { MagicCard } from '@app/components/ui/magic-card'
import { Button } from '@shared/ui/components/primitives'
import { getAiIcon } from '@ui/components/Icons'

import { ArrowUpRight, Star } from 'lucide-react'
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  memo,
  Suspense,
  useRef
} from 'react'
import { useTranslation } from 'react-i18next'

import type { AiSiteMap } from '../../../model/home'
import { safeAiAccentColor } from '../../../model/home'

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
  onToggleFavorite?: (itemId: string) => void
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
  const icon = getAiIcon(site.icon || itemId)

  // A missing logo becomes a deliberate monogram, not a bare letter: same
  // gradient/ring language as the rest of the card surfaces.
  const letterFallback = (
    <span
      aria-hidden
      className="border-accent/20 from-accent/20 to-accent/5 text-accent text-ql-13 flex size-full items-center justify-center rounded-[inherit] border bg-gradient-to-br font-bold uppercase"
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
          className={`h-full rounded-xl ${
            isDropTarget ? 'ring-accent/70 ring-2' : isActive ? 'ring-accent/40 ring-1' : ''
          }`}
        >
          <Button
            ref={buttonRef}
            type="button"
            variant="ghost"
            onClick={() => onClick(itemId)}
            onKeyDown={handleKeyDown}
            // The card that belongs to an open tab is visually marked; name that
            // state so it is not colour/ring-only.
            aria-current={isActive ? 'true' : undefined}
            aria-keyshortcuts={
              onMove ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined
            }
            style={AI_HOME_GRID_CARD_MIN_HEIGHT}
            className={`group relative flex h-auto w-full items-center justify-start overflow-hidden rounded-xl border bg-transparent p-3 pe-12 text-left ${
              isDropTarget
                ? 'border-accent/40 bg-default hover:bg-default'
                : isActive
                  ? 'border-focus/50 bg-default-hover hover:bg-default-hover'
                  : 'border-transparent hover:bg-transparent'
            } md:h-auto`}
          >
            <span
              aria-hidden
              className="motion-normal pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100 motion-reduce:hidden"
              style={{
                background: `radial-gradient(140px circle at 18% 50%, color-mix(in srgb, ${accent} 10%, transparent), transparent 72%)`
              }}
            />
            <div className="relative flex w-full items-center gap-3">
              <div
                className="motion-normal flex size-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset"
                style={
                  {
                    color: accent,
                    backgroundColor: `color-mix(in srgb, ${accent} 13%, transparent)`,
                    '--tw-ring-color': `color-mix(in srgb, ${accent} 24%, transparent)`
                  } as CSSProperties
                }
              >
                {icon ? <Suspense fallback={letterFallback}>{icon}</Suspense> : letterFallback}
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  className="text-ql-13 text-foreground truncate font-semibold"
                  title={displayName}
                >
                  {displayName}
                </h3>
              </div>
              {/* Always reserve the status slot so activating a card never
                  changes the text width or shifts the arrow. */}
              <span className="flex size-2 shrink-0 items-center justify-center">
                {isActive && (
                  <span
                    className="size-2 rounded-full"
                    style={{
                      background: accent,
                      boxShadow: `0 0 8px color-mix(in srgb, ${accent} 65%, transparent)`
                    }}
                  />
                )}
              </span>
              <div className="text-muted/60 group-hover:text-foreground shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100">
                <ArrowUpRight className="h-3.5 w-3.5" />
              </div>
            </div>
          </Button>

          {onToggleFavorite && (
            <button
              type="button"
              data-favorite-toggle={itemId}
              aria-pressed={isFavorite}
              aria-label={`${t(isFavorite ? 'remove_favorite_model' : 'add_favorite_model')}: ${displayName}`}
              title={`${t(isFavorite ? 'remove_favorite_model' : 'add_favorite_model')}: ${displayName}`}
              onClick={(event) => {
                event.stopPropagation()
                onToggleFavorite(itemId)
                // Adding or removing a favorite moves the card between the
                // favorites and active grids. The old DOM node unmounts, so
                // restore focus to the same platform's new star control.
                requestAnimationFrame(() => {
                  const nextControl = [
                    ...document.querySelectorAll<HTMLElement>('[data-favorite-toggle]')
                  ].find((element) => element.dataset.favoriteToggle === itemId)
                  nextControl?.focus()
                })
              }}
              className="text-muted hover:text-foreground hover:bg-default focus-visible:ring-focus motion-normal absolute end-2 top-1/2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              <Star
                aria-hidden
                className="size-3.5"
                fill={isFavorite ? 'currentColor' : 'none'}
                style={isFavorite ? { color: accent } : undefined}
              />
            </button>
          )}
        </MagicCard>
      </div>
    </div>
  )
})

export default GridCard
