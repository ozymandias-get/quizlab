import { cn } from '@shared/lib/uiUtils'

import { Separator as HeroSeparator } from '@heroui/react'
import * as React from 'react'

type HeroSeparatorProps = React.ComponentProps<typeof HeroSeparator>

function Separator({
  className,
  orientation = 'horizontal',
  ...props
}: HeroSeparatorProps & { orientation?: 'horizontal' | 'vertical' }) {
  return (
    <HeroSeparator
      orientation={orientation}
      className={cn(
        'bg-border shrink-0',
        orientation === 'horizontal' ? 'h-px w-full' : 'w-px self-stretch',
        className
      )}
      {...props}
    />
  )
}

export { Separator }
