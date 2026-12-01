import { cn } from '@shared/lib/uiUtils'

import React from 'react'

interface DockProps {
  className?: string
  style?: React.CSSProperties
  direction?: 'top' | 'middle' | 'bottom'
  /** Axis the rail runs along. Vertical docks are used by the reader rail. */
  orientation?: 'horizontal' | 'vertical'
  children: React.ReactNode
}

/**
 * Vertical/horizontal icon rail.
 *
 * The original implementation tracked the pointer with Motion values and
 * spring-scaled each icon. That cost a `requestAnimationFrame` subscription per
 * icon and made the rail slide as a whole. The rail is a desktop navigation
 * surface, not a showcase, so magnification is now a single CSS hover scale on
 * the icon glyph: interruptible, no layout work, and it respects the global
 * reduced-motion rule.
 */
const Dock = React.forwardRef<HTMLDivElement, DockProps>(function Dock(
  { className, children, direction = 'middle', orientation = 'horizontal', ...props },
  ref
) {
  return (
    <div
      ref={ref}
      data-orientation={orientation}
      {...props}
      className={cn(
        'flex w-max items-center justify-center gap-1',
        orientation === 'vertical' ? 'flex-col' : 'flex-row',
        direction === 'top' && 'items-start',
        direction === 'bottom' && 'items-end',
        className
      )}
    >
      {children}
    </div>
  )
})

Dock.displayName = 'Dock'

interface DockIconProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  size?: number
  className?: string
  children?: React.ReactNode
}

const DockIcon = React.forwardRef<HTMLDivElement, DockIconProps>(function DockIcon(
  { size = 40, className, children, ...props },
  forwardedRef
) {
  return (
    <div
      ref={forwardedRef}
      style={{ width: size, height: size }}
      className={cn(
        'group relative flex shrink-0 cursor-pointer items-center justify-center rounded-lg',
        'motion-normal transition-[background-color,color,box-shadow] ease-out',
        className
      )}
      {...props}
    >
      <span className="motion-normal pointer-events-none flex size-full items-center justify-center transition-transform ease-out group-hover:scale-105 group-active:scale-95">
        {children}
      </span>
    </div>
  )
})

DockIcon.displayName = 'DockIcon'

export { Dock, DockIcon }
