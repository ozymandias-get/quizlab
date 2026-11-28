import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

const TAB_PILL_BASE =
  'group/tab focus-visible:ring-focus/60 motion-normal relative flex h-8 max-w-[220px] min-w-0 items-center gap-2 rounded-lg border px-2.5 transition-[color,background-color,border-color] outline-none select-none focus-visible:ring-2'

const TAB_PILL_ACTIVE = 'border-border bg-surface text-foreground'
const TAB_PILL_INACTIVE =
  'text-muted border-transparent bg-transparent hover:bg-default hover:text-foreground'

interface TabPillProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onDrag'> {
  isActive?: boolean
  /** Right padding override when close/pin buttons are absolute inside. */
  withControls?: boolean
}

export const TabPill = React.forwardRef<HTMLButtonElement, TabPillProps>(function TabPill(
  { className, isActive, withControls, children, ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={isActive}
      className={cn(
        TAB_PILL_BASE,
        isActive ? TAB_PILL_ACTIVE : TAB_PILL_INACTIVE,
        withControls && 'pr-10',
        className
      )}
      {...props}
    >
      {isActive && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-1.5 left-0 w-0.5 rounded-full"
          style={{ backgroundColor: 'var(--selection-color-source, var(--accent))' }}
        />
      )}
      {children}
    </button>
  )
})

export function TabPillIcon({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      className={cn(
        'text-muted group-hover/tab:text-foreground flex shrink-0 items-center transition-colors [&>svg]:h-3.5 [&>svg]:w-3.5',
        className
      )}
    >
      {children}
    </span>
  )
}

export const TabPillLabel = React.forwardRef<
  HTMLSpanElement,
  React.HTMLAttributes<HTMLSpanElement> & { isActive?: boolean }
>(function TabPillLabel({ isActive, className, ...props }, ref) {
  return (
    <span
      ref={ref}
      className={cn(
        'text-ql-12 min-w-0 truncate font-medium',
        isActive ? 'text-foreground' : 'text-muted',
        className
      )}
      {...props}
    />
  )
})

// Div variant for drag/rename states where button nesting is not allowed (input inside)
export function TabPillContainer({
  isActive,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { isActive?: boolean }) {
  return (
    <div
      role="tab"
      aria-selected={isActive}
      tabIndex={-1}
      className={cn(
        TAB_PILL_BASE,
        isActive ? TAB_PILL_ACTIVE : TAB_PILL_INACTIVE,
        'pr-10',
        className
      )}
      {...props}
    >
      {isActive && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-1.5 left-0 w-0.5 rounded-full"
          style={{ backgroundColor: 'var(--selection-color-source, var(--accent))' }}
        />
      )}
      {children}
    </div>
  )
}
