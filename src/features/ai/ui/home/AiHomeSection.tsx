import { Accordion } from '@heroui/react'

import { ChevronDown } from 'lucide-react'
import { memo, type ReactNode } from 'react'

interface AiHomeSectionProps {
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
 * form state and existing DOM contracts survive a close, and the card chrome
 * stays identical to the previous hand-rolled section.
 */
const AiHomeSection = memo(function AiHomeSection({
  children,
  count = 0,
  detail,
  icon,
  id,
  title
}: AiHomeSectionProps) {
  return (
    <section className="border-border bg-surface overflow-hidden rounded-2xl border border-solid transition-colors">
      <Accordion.Item id={id}>
        <Accordion.Heading className="m-0">
          <Accordion.Trigger className="focus-visible:inset-ring-focus/70 motion-normal ease-standard hover:bg-surface-secondary flex w-full cursor-pointer items-center gap-2.5 rounded-[inherit] px-4 py-3.5 text-left transition-colors select-none focus-visible:inset-ring-2 focus-visible:outline-none">
            <div className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border">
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
                  <span className="text-ql-11 border-border bg-default text-muted shrink-0 rounded-full border px-1.5 tabular-nums">
                    {count}
                  </span>
                )}
              </div>
              <div className="text-ql-12 text-muted mt-0.5 line-clamp-2" title={detail}>
                {detail}
              </div>
            </div>
            <Accordion.Indicator className="text-muted h-3.5 w-3.5 shrink-0">
              <ChevronDown />
            </Accordion.Indicator>
          </Accordion.Trigger>
        </Accordion.Heading>

        <Accordion.Panel>
          <Accordion.Body className="@container px-4 pt-2 pb-4">{children}</Accordion.Body>
        </Accordion.Panel>
      </Accordion.Item>
    </section>
  )
})

export default AiHomeSection
