import { MagicCard } from '@app/components/ui/magic-card'
import { cn } from '@shared/lib/uiUtils'
import {
  Button,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'

import { X } from 'lucide-react'
import { memo, type MouseEvent, type ReactNode } from 'react'

import {
  HOME_CARD_BODY_BUTTON_CLASS,
  HomeCardAccentGlow,
  HomeCardIconTile,
  syncTruncatedTitle
} from './homeCardPrimitives'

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
              className={cn(HOME_CARD_BODY_BUTTON_CLASS, 'gap-3')}
            >
              <HomeCardAccentGlow accent={accent} />
              <HomeCardIconTile accent={accent} icon={icon} fallback={fallback} />

              <div className="relative min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h3
                    className="text-ql-13 text-foreground truncate font-semibold"
                    onMouseEnter={(event) => syncTruncatedTitle(event.currentTarget, title)}
                  >
                    {title}
                  </h3>
                  {titleAccessory}
                </div>
                <p
                  className="text-ql-11 text-muted mt-0.5 flex min-w-0 items-center gap-1.5"
                  onMouseEnter={(event) => {
                    if (metaTitle && metaTitle !== metaText) {
                      event.currentTarget.title = metaTitle
                      return
                    }
                    syncTruncatedTitle(event.currentTarget, metaText)
                  }}
                >
                  {metaIcon}
                  <span className="truncate">{metaText}</span>
                </p>
              </div>
            </Button>

            {/* Always visible at 40% muted: `pr-12` on the open button
                reserves exactly this control (8px inset + 28px + 12px),
                so it is space in use, not dead padding. */}
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton
                  type="button"
                  size="compact"
                  variant="ghost"
                  onClick={(event) => onRemove(event, index)}
                  aria-label={removeLabel}
                  className="text-muted/40 hover:bg-danger/10 hover:text-danger absolute top-1/2 right-2 -translate-y-1/2"
                >
                  <X aria-hidden className="h-3.5 w-3.5" />
                </IconButton>
              </TooltipTrigger>
              <TooltipContent side="top">{removeLabel}</TooltipContent>
            </Tooltip>
          </div>
        </MagicCard>
      </div>
    </div>
  )
})

export default HomeCardShell
