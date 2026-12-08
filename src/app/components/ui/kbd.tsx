import { cn } from '@shared/lib/uiUtils'

import { Kbd as HeroKbd } from '@heroui/react'
import * as React from 'react'

const BASE_CLASSES =
  'inline-flex items-center justify-center gap-0.5 rounded-md border border-border bg-default font-mono font-medium text-muted select-none pointer-events-none transition-colors'

const VARIANT_CLASSES = {
  default: 'text-muted',
  outline: 'border-border-secondary bg-transparent text-foreground'
} as const

const SIZE_CLASSES = {
  xs: 'text-ql-10 h-4 min-w-4 rounded-sm px-1 leading-none',
  sm: 'text-ql-11 h-5 min-w-5 rounded-md px-1.5 leading-none',
  default: 'text-ql-12 h-5.5 min-w-5.5 rounded-md px-2 leading-none'
} as const

interface KbdProps extends Omit<React.ComponentProps<'kbd'>, 'children'> {
  children: React.ReactNode
  variant?: keyof typeof VARIANT_CLASSES
  size?: keyof typeof SIZE_CLASSES
}

function Kbd({ className, variant = 'default', size = 'default', ...props }: KbdProps) {
  return (
    <HeroKbd
      className={cn(BASE_CLASSES, VARIANT_CLASSES[variant], SIZE_CLASSES[size], className)}
      {...props}
    />
  )
}

export { Kbd }
