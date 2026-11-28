import { ChevronDown } from 'lucide-react'
import { memo, type ReactNode, useId, useState } from 'react'

interface AiHomeSectionProps {
  children: ReactNode
  count?: number
  defaultOpen?: boolean
  detail: string
  icon: ReactNode
  title: string
}

/**
 * Collapsible home section.
 *
 * Body reveal is CSS-only (`grid-template-rows` transition); the closed body is
 * unmounted, which matches the previous `AnimatePresence` contract while
 * removing the exit animation entirely.
 */
const AiHomeSection = memo(function AiHomeSection({
  children,
  count = 0,
  defaultOpen = true,
  detail,
  icon,
  title
}: AiHomeSectionProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen)
  const contentId = useId()
  const handleToggle = () => setIsOpen((current) => !current)

  return (
    <section
      className={`border-border bg-surface overflow-hidden rounded-2xl border transition-colors`}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? contentId : undefined}
        className="focus-visible:inset-ring-focus/70 hover:bg-default flex w-full cursor-pointer items-center gap-2.5 rounded-[inherit] px-4 py-3.5 text-left transition-colors select-none focus-visible:inset-ring-2 focus-visible:outline-none"
        onClick={handleToggle}
      >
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
        <div
          className="text-muted motion-slow flex size-6 shrink-0 items-center justify-center transition-transform"
          style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </div>
      </button>

      {isOpen && (
        <div className="animate-collapse-in overflow-hidden">
          <div id={contentId} data-accordion-body="" className="@container px-4 pt-2 pb-4">
            {children}
          </div>
        </div>
      )}
    </section>
  )
})

export default AiHomeSection
