import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

interface SettingsRowProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Visual variant maps to the approved surface matrix. */
  variant?: 'default' | 'accent' | 'muted'
  interactive?: boolean
}

/**
 * Settings rows are raised off the section card by a single neutral fill:
 * `default` is the control surface, `muted` the idle/passive row and `accent`
 * the explicit selection highlight.
 */
const variantClasses: Record<NonNullable<SettingsRowProps['variant']>, string> = {
  default: 'border-border bg-default',
  muted: 'border-transparent bg-transparent',
  accent: 'border-accent/35 bg-default-soft'
}

export function SettingsRow({
  className,
  variant = 'default',
  interactive,
  children,
  ...props
}: SettingsRowProps) {
  return (
    <div
      className={cn(
        'rounded-xl border p-3.5',
        variantClasses[variant],
        interactive && 'hover:bg-default-hover cursor-pointer transition-colors',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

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
        'text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border',
        className
      )}
    >
      {children}
    </div>
  )
}

export function SettingsRowHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-w-0 grow', className)} {...props} />
}

export function SettingsRowTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h4
      className={cn('text-foreground text-ql-13 leading-tight font-semibold', className)}
      {...props}
    />
  )
}

export function SettingsRowDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-muted text-ql-12 mt-0.5 leading-relaxed', className)} {...props} />
}
