import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

export function PanelHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'border-border bg-surface flex shrink-0 items-center justify-between border-b px-5 py-3.5',
        className
      )}
      {...props}
    />
  )
}

export function PanelHeaderIcon({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'border-accent/20 bg-default text-accent flex h-8 w-8 items-center justify-center rounded-lg border shadow-[var(--surface-shadow)]',
        className
      )}
    >
      {children}
    </div>
  )
}

export function PanelHeaderTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('text-ql-13 text-foreground font-semibold', className)} {...props} />
}

export function PanelHeaderSubtitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-ql-11 text-muted', className)} {...props} />
}
