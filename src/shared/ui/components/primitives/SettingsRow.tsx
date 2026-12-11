import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

/**
 * Leading icon tile for a settings row. Same 32px box, hairline and fill as the
 * section header chip, so every leading icon in the modal sits on one scale.
 */
export function SettingsRowIcon({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      aria-hidden
      className={cn(
        'text-muted border-border/80 bg-surface-secondary flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors',
        className
      )}
    >
      {children}
    </div>
  )
}
