import { MagicCard } from '@app/components/ui/magic-card'
import { Button, IconButton } from '@shared/ui/components/primitives'

import { X } from 'lucide-react'
import { memo, type MouseEvent, type ReactNode, Suspense } from 'react'

interface HomeCardShellProps {
  accent: string
  icon: ReactNode | null
  fallback: ReactNode
  title: string
  titleAccessory: ReactNode
  metaIcon: ReactNode
  metaText: string
  metaTitle?: string
  openLabel: string
  removeLabel: string
  openAttribute: 'data-pinned-open' | 'data-recent-open'
  index: number
  onOpen: () => void
  onRemove: (event: MouseEvent<HTMLButtonElement>, index: number) => void
}

/**
 * The card shape shared by pinned projects and recent work. Both sections show
 * the same accent tile, title row, metadata line and remove affordance; keeping
 * one shell means the two lists cannot drift in hover, focus or alignment.
 */
const HomeCardShell = memo(function HomeCardShell({
  accent,
  icon,
  fallback,
  title,
  titleAccessory,
  metaIcon,
  metaText,
  metaTitle,
  openLabel,
  removeLabel,
  openAttribute,
  index,
  onOpen,
  onRemove
}: HomeCardShellProps) {
  return (
    <div className="group relative rounded-xl">
      <div className="h-full">
        <MagicCard className="h-full rounded-xl">
          <div className="relative">
            <Button
              type="button"
              variant="ghost"
              {...{ [openAttribute]: '' }}
              onClick={onOpen}
              aria-label={openLabel}
              className="relative flex h-auto w-full items-center justify-start gap-3 overflow-hidden rounded-xl border border-transparent bg-transparent p-3 pr-12 text-left hover:bg-transparent md:h-auto"
            >
              <span
                aria-hidden
                className="motion-normal pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100 motion-reduce:hidden"
                style={{
                  background: `radial-gradient(140px circle at 18% 50%, color-mix(in srgb, ${accent} 10%, transparent), transparent 72%)`
                }}
              />
              <div
                className="motion-normal relative flex size-8 shrink-0 items-center justify-center rounded-lg"
                style={{
                  color: accent,
                  backgroundColor: `color-mix(in srgb, ${accent} 13%, transparent)`
                }}
              >
                {icon ? <Suspense fallback={fallback}>{icon}</Suspense> : fallback}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h3 className="text-ql-13 text-foreground truncate font-semibold" title={title}>
                    {title}
                  </h3>
                  {titleAccessory}
                </div>
                <p
                  className="text-ql-11 text-muted mt-0.5 flex min-w-0 items-center gap-1.5"
                  title={metaTitle ?? metaText}
                >
                  {metaIcon}
                  <span className="truncate">{metaText}</span>
                </p>
              </div>
            </Button>

            {/* Always visible at 40% muted: `pr-12` on the open button
                reserves exactly this control (8px inset + 28px + 12px),
                so it is space in use, not dead padding. */}
            <IconButton
              type="button"
              size="compact"
              variant="ghost"
              onClick={(event) => onRemove(event, index)}
              aria-label={removeLabel}
              title={removeLabel}
              className="text-muted/40 hover:bg-danger/10 hover:text-danger absolute top-1/2 right-2 -translate-y-1/2"
            >
              <X aria-hidden className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        </MagicCard>
      </div>
    </div>
  )
})

export default HomeCardShell
