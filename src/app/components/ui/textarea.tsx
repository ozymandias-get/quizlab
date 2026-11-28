import { cn } from '@shared/lib/uiUtils'

import { TextArea } from '@heroui/react'
import * as React from 'react'

type HeroTextAreaProps = React.ComponentProps<typeof TextArea>

interface TextareaProps extends Omit<HeroTextAreaProps, 'size'> {
  size?: 'default' | 'sm'
}

/**
 * Multi-line field. Same surface contract as `Input`: HeroUI's field tokens,
 * compact density, and a single focus ring.
 */
function Textarea({ className, size = 'default', ...props }: TextareaProps) {
  return (
    <TextArea
      className={cn(
        'min-h-16 w-full resize-none rounded-lg px-2.5 py-2',
        size === 'sm' ? 'text-ql-12' : 'text-ql-14 max-md:text-ql-16',
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
