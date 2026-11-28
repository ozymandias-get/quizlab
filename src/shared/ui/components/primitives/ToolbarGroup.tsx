import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

/**
 * One group inside a toolbar row: controls sit on a shared subtle surface so a
 * cluster of 28px buttons reads as one unit. Callers only add layout classes.
 */
export function ToolbarGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'border-border bg-surface-secondary flex items-center gap-0.5 rounded-lg border p-0.5',
        className
      )}
      {...props}
    />
  )
}

export function ToolbarSeparator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div role="separator" className={cn('bg-border h-4 w-px shrink-0', className)} {...props} />
  )
}
