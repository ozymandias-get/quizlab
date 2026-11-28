import { cn } from '@shared/lib/uiUtils'

import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'

const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-md border px-2 py-0.5 text-ql-11 font-medium whitespace-nowrap transition-colors select-none [&>svg]:pointer-events-none [&>svg]:size-3',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-default text-accent-foreground',
        secondary: 'border-transparent bg-default text-foreground',
        destructive: 'border-danger/25 bg-danger-soft text-danger-soft-foreground',
        outline: 'border-border bg-transparent text-foreground',
        success: 'border-success/25 bg-success-soft text-success-soft-foreground',
        accent: 'border-accent/25 bg-default-soft text-accent',
        muted: 'border-border bg-default text-muted'
      },
      size: {
        default: 'h-5 px-2 text-ql-11',
        sm: 'text-ql-10 h-4 rounded-sm px-1.5',
        lg: 'text-ql-12 h-6 px-2.5'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

interface BadgeProps extends React.ComponentProps<'span'>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Badge }
