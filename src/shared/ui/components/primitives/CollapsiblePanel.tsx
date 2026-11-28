import { cn } from '@shared/lib/uiUtils'

import { memo, type ReactNode } from 'react'

interface CollapsiblePanelProps {
  isOpen: boolean
  children: ReactNode
  className?: string
  /**
   * Keeps the body in the DOM while closed (height 0, inert). Use it only when
   * the closed content must stay addressable - e.g. rows that existing flows
   * query without opening the panel. The default unmounts, like `AiHomeSection`.
   */
  keepMounted?: boolean
}

/**
 * Shared accordion body for the settings modal. Deliberately body-only: the
 * caller owns the header, button semantics and spacing.
 *
 * The open/close transition is a CSS grid-row animation - compositor friendly,
 * interruptible, and collapsed to an instant state by the global
 * `prefers-reduced-motion` rule.
 */
function CollapsiblePanel({
  isOpen,
  children,
  className = '',
  keepMounted = false
}: CollapsiblePanelProps) {
  if (keepMounted) {
    return (
      <div
        data-collapsible-body=""
        className={cn(
          'motion-slow grid transition-[grid-template-rows,opacity] duration-200 ease-out',
          isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          className
        )}
        aria-hidden={!isOpen ? true : undefined}
        inert={!isOpen ? true : undefined}
      >
        <div className="overflow-hidden">{children}</div>
      </div>
    )
  }

  if (!isOpen) return null

  return (
    <div data-collapsible-body="" className={cn('animate-collapse-in overflow-hidden', className)}>
      {children}
    </div>
  )
}

export default memo(CollapsiblePanel)
