import { cn } from '@shared/lib/uiUtils'

import { Label as HeroLabel } from '@heroui/react'
import * as React from 'react'

function Label({ className, ...props }: React.ComponentProps<typeof HeroLabel>) {
  return (
    <HeroLabel
      className={cn(
        'text-ql-13 flex items-center gap-2 leading-none font-medium select-none',
        className
      )}
      {...props}
    />
  )
}

export { Label }
