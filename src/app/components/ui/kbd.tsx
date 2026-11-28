import { cn } from '@shared/lib/uiUtils'

import { Kbd as HeroKbd } from '@heroui/react'
import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'

const kbdVariants = cva(
  'inline-flex items-center justify-center gap-0.5 rounded-md border border-border bg-default font-mono font-medium text-muted select-none pointer-events-none transition-colors',
  {
    variants: {
      variant: {
        default: 'text-muted',
        outline: 'border-border-secondary bg-transparent text-foreground'
      },
      size: {
        xs: 'text-ql-10 h-4 min-w-4 rounded-sm px-1 leading-none',
        sm: 'text-ql-11 h-5 min-w-5 rounded-md px-1.5 leading-none',
        default: 'text-ql-12 h-5.5 min-w-5.5 rounded-md px-2 leading-none'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

interface KbdProps
  extends Omit<React.ComponentProps<'kbd'>, 'children'>, VariantProps<typeof kbdVariants> {
  children: React.ReactNode
}

function Kbd({ className, variant, size, ...props }: KbdProps) {
  return <HeroKbd className={cn(kbdVariants({ variant, size, className }))} {...props} />
}

export { Kbd }
