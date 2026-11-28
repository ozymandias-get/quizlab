import { cn } from '@shared/lib/uiUtils'

import { Input as HeroInput } from '@heroui/react'
import * as React from 'react'

type HeroInputProps = React.ComponentProps<typeof HeroInput>

interface InputProps extends Omit<HeroInputProps, 'size'> {
  size?: 'default' | 'sm'
}

/**
 * Text field. HeroUI owns the field surface, placeholder, invalid and disabled
 * states; this wrapper only pins the compact heights the desktop layout uses.
 */
function Input({ className, size = 'default', ...props }: InputProps) {
  return (
    <HeroInput
      className={cn(
        'w-full min-w-0 rounded-lg',
        'text-ql-14 h-8.5 px-3',
        size === 'sm' && 'text-ql-12 h-7 rounded-md px-2.5',
        className
      )}
      {...props}
    />
  )
}

export { Input }
