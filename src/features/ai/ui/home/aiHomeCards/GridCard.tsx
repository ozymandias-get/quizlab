import { MagicCard } from '@app/components/ui/magic-card'
import { getAiIcon } from '@ui/components/Icons'

import { ArrowUpRight } from 'lucide-react'
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  memo,
  Suspense,
  useRef
} from 'react'
import { useTranslation } from 'react-i18next'

import type { AiSiteMap, SectionTone } from '../../../model/home'
import { safeAiAccentColor } from '../../../model/home'

/**
 * A card that carries a subtitle is two text lines tall, a model launcher is
 * one. Reserving the two-line height for every card keeps the API-chat card,
 * model cards and site cards on the same baseline grid instead of letting one
 * row grow taller than the rest. `1.625rem` covers the vertical padding plus
 * the subtitle's top margin; `38px` is the fixed two-line text stack and border.
 */
export const AI_HOME_GRID_CARD_MIN_HEIGHT: CSSProperties = {
  minHeight: 'calc(1.625rem + 38px)'
}

interface GridCardProps {
  isActive: boolean
  isDragging: boolean
  isDropTarget?: boolean
  itemId: string
  onClick: (itemId: string) => void
  onDragEnd: () => void
  onDragLeave?: (itemId: string, event: DragEvent) => void
  onDragOver: (itemId: string, event: DragEvent) => void
  onDragStart: (itemId: string) => void
  onDrop: (event: DragEvent) => void
  onMove?: (itemId: string, delta: -1 | 1) => void
  site: NonNullable<AiSiteMap[string]>
  tone: SectionTone
}

const GridCard = memo<GridCardProps>(function GridCard({
  isActive,
  isDragging,
  isDropTarget = false,
  itemId,
  onClick,
  onDragEnd,
  onDragLeave,
  onDragOver,
  onDragStart,
  onDrop,
  onMove,
  site,
  tone
}: GridCardProps) {
  const { t } = useTranslation()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const accent = safeAiAccentColor(site.color)
  const displayName = site.displayName || site.name || itemId
  const icon = getAiIcon(site.icon || itemId)
  // Sites carry a real subtitle (their host). Models are pure launchers, so
  // repeating "ready flow" on every card is noise — they render name only.
  const subtitle =
    tone === 'site'
      ? site.url?.replace(/^https?:\/\//, '').replace(/\/$/, '') || t('ai_home.custom_site')
      : null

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
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault()
      onMove(itemId, -1)
      requestAnimationFrame(() => {
        if (buttonRef.current && document.activeElement !== buttonRef.current) {
          buttonRef.current.focus()
        }
      })
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault()
      onMove(itemId, 1)
      requestAnimationFrame(() => {
        if (buttonRef.current && document.activeElement !== buttonRef.current) {
          buttonRef.current.focus()
        }
      })
    }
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
      <div className="h-full">
        <MagicCard
          className={`h-full rounded-xl ${
            isDropTarget ? 'ring-focus/70 ring-2' : isActive ? 'ring-focus/40 ring-1' : ''
          }`}
        >
          <button
            ref={buttonRef}
            type="button"
            onClick={() => onClick(itemId)}
            onKeyDown={handleKeyDown}
            // The card that belongs to an open tab is visually marked; name that
            // state so it is not colour/ring-only.
            aria-current={isActive ? 'true' : undefined}
            aria-keyshortcuts={
              onMove ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined
            }
            style={AI_HOME_GRID_CARD_MIN_HEIGHT}
            className={`group motion-normal focus-visible:inset-ring-focus relative flex w-full cursor-pointer items-center overflow-hidden rounded-xl border p-3 text-left transition-colors focus-visible:inset-ring-2 focus-visible:outline-none ${
              isDropTarget
                ? 'border-accent/40 bg-default'
                : isActive
                  ? 'border-focus/50 bg-default-hover'
                  : 'border-transparent bg-transparent'
            }`}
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
                className="motion-normal flex size-8 shrink-0 items-center justify-center rounded-lg ring-1 transition-transform ring-inset group-hover:scale-105 motion-reduce:scale-100"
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
                {subtitle && (
                  <p className="text-ql-11 text-muted mt-0.5 truncate" title={subtitle}>
                    {subtitle}
                  </p>
                )}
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
                <ArrowUpRight className="motion-normal h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transform-none" />
              </div>
            </div>
          </button>
        </MagicCard>
      </div>
    </div>
  )
})

export default GridCard
