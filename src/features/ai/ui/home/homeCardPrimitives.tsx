import { cn, syncTruncatedTitle } from '@shared/lib/uiUtils'

import { type CSSProperties, type ReactNode, Suspense } from 'react'

export { syncTruncatedTitle }

/**
 * Shared class fragment for interactive card-body Buttons nested inside a
 * `MagicCard`. Keeps the outer `MagicCard` as the single hover/border owner by
 * neutralising HeroUI's ghost hover/pressed grey fill and active scale shrink.
 */
export const HOME_CARD_BODY_BUTTON_CLASS =
  'relative flex h-auto w-full items-center justify-start overflow-hidden rounded-xl border-0 bg-transparent p-3 pe-12 text-left [--button-bg-hover:transparent] [--button-bg-pressed:transparent] hover:bg-transparent active:scale-100 data-[hovered=true]:bg-transparent data-[pressed=true]:scale-100 data-[pressed=true]:bg-transparent md:h-auto'

interface HomeCardAccentGlowProps {
  accent: string
  isActive?: boolean
}

/**
 * Subtle radial brand tint anchored behind the card's left icon tile so hover
 * highlights feel atmospheric rather than flat grey.
 */
export function HomeCardAccentGlow({ accent, isActive = false }: HomeCardAccentGlowProps) {
  return (
    <span
      aria-hidden
      className={cn(
        'motion-normal ease-standard pointer-events-none absolute inset-0 transition-opacity motion-reduce:hidden',
        isActive
          ? 'opacity-65 group-focus-within/magic:opacity-100 group-hover/magic:opacity-100'
          : 'opacity-0 group-focus-within/magic:opacity-100 group-hover/magic:opacity-100'
      )}
      style={{
        background: `radial-gradient(150px circle at 1.75rem 50%, color-mix(in srgb, ${accent} 12%, transparent), transparent 72%)`
      }}
    />
  )
}

interface HomeCardIconTileProps {
  accent: string
  icon: ReactNode | null
  fallback: ReactNode
}

/**
 * Tinted icon badge shared by AI Home platform cards, pinned projects and
 * recent work items.
 */
export function HomeCardIconTile({ accent, icon, fallback }: HomeCardIconTileProps) {
  return (
    <div
      className="motion-normal relative flex size-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset"
      style={
        {
          color: accent,
          backgroundColor: `color-mix(in srgb, ${accent} 13%, transparent)`,
          '--tw-ring-color': `color-mix(in srgb, ${accent} 24%, transparent)`
        } as CSSProperties
      }
    >
      {icon ? <Suspense fallback={fallback}>{icon}</Suspense> : fallback}
    </div>
  )
}
