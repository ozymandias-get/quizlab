import { cn } from '@shared/lib/uiUtils'

import type { ElementType } from 'react'

interface IconBadgeProps {
  icon: ElementType
  variant?: 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'ghost'
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
}

export const IconBadge = ({
  icon: Icon,
  variant = 'primary',
  size = 'md',
  className
}: IconBadgeProps) => {
  const sizeClasses = {
    sm: 'size-6 rounded-md',
    md: 'size-10 rounded-xl',
    lg: 'size-12 rounded-2xl',
    xl: 'size-16 rounded-2xl'
  }

  const iconSizeClasses = {
    sm: 'size-3.5',
    md: 'size-5',
    lg: 'size-6',
    xl: 'size-8'
  }

  const variantClasses = {
    primary: 'border-accent/25 bg-default-soft text-accent',
    // Text on a soft status fill uses the matching `*-soft-foreground` token:
    // the full status hue is a fill colour and measures below 4.5:1 as text on
    // its own 15% tint in the light theme.
    success: 'border-success/25 bg-success-soft text-success-soft-foreground',
    warning: 'border-warning/25 bg-warning-soft text-warning-soft-foreground',
    danger: 'border-danger/25 bg-danger-soft text-danger-soft-foreground',
    info: 'border-accent/25 bg-default-soft text-accent',
    ghost: 'border-border bg-default text-muted'
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center border',
        sizeClasses[size],
        variantClasses[variant],
        className
      )}
    >
      <Icon className={iconSizeClasses[size]} />
    </div>
  )
}
