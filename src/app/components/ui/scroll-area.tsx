import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

interface ScrollAreaProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode
}

/**
 * Vertical scroll viewport with the app scrollbar treatment.
 *
 * Radix's scroll-area was replaced by the native overflow container: the
 * settings panel only needs vertical scrolling, and native scrolling keeps
 * text selection, `scrollbar-gutter` stability and `content-visibility` hints
 * working without a JS-managed thumb.
 */
function ScrollArea({ className, children, ...props }: ScrollAreaProps) {
  return (
    <div className={cn('custom-scrollbar overflow-x-hidden overflow-y-auto', className)} {...props}>
      {children}
    </div>
  )
}

export { ScrollArea }
