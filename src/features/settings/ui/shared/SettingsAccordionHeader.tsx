import { cn } from '@shared/lib/uiUtils'

import { Accordion } from '@heroui/react'
import { ChevronDown } from 'lucide-react'
import { memo, type ReactNode } from 'react'

interface SettingsAccordionHeaderProps {
  /** Extra classes for compact placements (a settings row instead of a section card). */
  className?: string
  count?: number
  detail?: string
  icon?: ReactNode
  status?: ReactNode
  title: string
}

/**
 * The AI Home accordion header, shared by every collapsible settings section.
 *
 * HeroUI owns the trigger semantics, hover/focus states, the panel height and
 * the indicator rotation. This component only decides the layout: icon tile,
 * truncating title, optional counter/status, one-line description and chevron.
 */
const SettingsAccordionHeader = memo(function SettingsAccordionHeader({
  className,
  count,
  detail,
  icon,
  status,
  title
}: SettingsAccordionHeaderProps) {
  return (
    <Accordion.Heading className="m-0">
      <Accordion.Trigger
        className={cn(
          'group/trigger focus-visible:inset-ring-focus motion-normal ease-standard hover:bg-surface-secondary/70 flex w-full cursor-pointer items-center gap-3 rounded-[inherit] px-4 py-3 text-left transition-colors select-none focus-visible:inset-ring-2 focus-visible:outline-none',
          className
        )}
      >
        {icon && (
          <div className="border-border bg-default text-muted flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors">
            {icon}
          </div>
        )}
        <div className="min-w-0 flex-1">
          {/* Wrap before the title is squeezed to nothing: the fixed counter
              and status pill move to the next line on narrow panels. */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span
              className="text-ql-13 text-foreground max-w-full min-w-0 truncate font-semibold"
              title={title}
            >
              {title}
            </span>
            {typeof count === 'number' && count > 0 && (
              <span className="text-ql-11 border-border/80 bg-default text-muted shrink-0 rounded-full border px-2 py-0.25 font-medium tabular-nums">
                {count}
              </span>
            )}
            {status}
          </div>
          {detail && (
            <div className="text-ql-11 text-muted/90 mt-0.5 line-clamp-1" title={detail}>
              {detail}
            </div>
          )}
        </div>
        <Accordion.Indicator className="text-muted group-hover/trigger:text-foreground h-4 w-4 shrink-0 transition-colors">
          <ChevronDown />
        </Accordion.Indicator>
      </Accordion.Trigger>
    </Accordion.Heading>
  )
})

export default SettingsAccordionHeader
