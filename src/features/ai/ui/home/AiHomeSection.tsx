import { Accordion } from '@heroui/react'
import { ChevronDown } from 'lucide-react'
import { memo, type ReactNode } from 'react'

interface AiHomeSectionProps {
  accentClassName?: string
  children: ReactNode
  count?: number
  detail: string
  icon: ReactNode
  id: string
  title: string
}

/**
 * One item of the AI home accordion.
 *
 * Height, opacity, indicator rotation, focus handling and reduced-motion are
 * owned by HeroUI (`Accordion.Panel` / `Accordion.Indicator`). The panel content
 * stays mounted while collapsed (React Aria sets `hidden="until-found"`), so
 * form state and existing DOM contracts survive a close.
 */
const AiHomeSection = memo(function AiHomeSection({
  accentClassName,
  children,
  count = 0,
  detail,
  icon,
  id,
  title
}: AiHomeSectionProps) {
  return (
    <section className="border-border/80 bg-surface hover:border-border-secondary overflow-hidden rounded-2xl border border-solid transition-colors">
      <Accordion.Item id={id}>
        <Accordion.Heading className="m-0">
          <Accordion.Trigger className="group/trigger focus-visible:inset-ring-focus motion-normal ease-standard hover:bg-surface-secondary flex w-full cursor-pointer items-center gap-3 rounded-[inherit] px-4 py-3 text-left transition-colors select-none focus-visible:inset-ring-2 focus-visible:outline-none">
            <div
              className={`border-border bg-default group-hover/trigger:border-border-secondary flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${accentClassName ?? 'text-muted'}`}
            >
              {icon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="text-ql-13 text-foreground min-w-0 truncate font-semibold"
                  title={title}
                >
                  {title}
                </span>
                {count > 0 && (
                  <span className="text-ql-11 border-border/80 bg-default text-muted shrink-0 rounded-full border px-2 py-0.25 font-medium tabular-nums">
                    {count}
                  </span>
                )}
              </div>
              <div className="text-ql-11 text-muted/90 mt-0.5 line-clamp-1" title={detail}>
                {detail}
              </div>
            </div>
            <Accordion.Indicator className="text-muted group-hover/trigger:text-foreground h-4 w-4 shrink-0 transition-colors">
              <ChevronDown />
            </Accordion.Indicator>
          </Accordion.Trigger>
        </Accordion.Heading>

        <Accordion.Panel>
          <Accordion.Body className="border-border/40 @container border-t px-4 pt-3 pb-4">
            {children}
          </Accordion.Body>
        </Accordion.Panel>
      </Accordion.Item>
    </section>
  )
})

export default AiHomeSection
