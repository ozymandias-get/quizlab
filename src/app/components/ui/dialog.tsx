import { useDialogBehavior } from '@shared/hooks'
import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'
import { createPortal } from 'react-dom'

/** Shared backdrop - single source of truth for every modal/dialog in the app. */
export function DialogBackdrop({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'z-modal fixed inset-0 flex items-center justify-center bg-[var(--backdrop)] p-4',
        className
      )}
      {...props}
    />
  )
}

type DialogPanelSize = 'sm' | 'md' | 'lg' | 'fullscreen'

const panelSizeClasses: Record<DialogPanelSize, string> = {
  sm: 'w-full max-w-sm rounded-2xl',
  md: 'w-full max-w-xl rounded-2xl',
  lg: 'w-full max-w-2xl rounded-2xl',
  fullscreen: 'h-full w-full rounded-none border-0'
}

export function DialogTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn('text-ql-15 text-foreground font-semibold', className)} {...props} />
}

export function DialogDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-ql-13 text-muted mt-2', className)} {...props} />
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-5 flex justify-end gap-2', className)} {...props} />
}

/**
 * Headless dialog wrapper that wires useDialogBehavior (Escape, focus trap,
 * body scroll lock, focus restore) and the standard backdrop + surface.
 *
 * The panel unmounts as soon as `isOpen` turns false. That is deliberate: the
 * dialog registry that gates native `WebContentsView` panels must be released
 * at the same moment the dialog stops being interactive, otherwise a native
 * panel could paint over a fading backdrop.
 */
interface DialogProps {
  isOpen: boolean
  onClose: () => void
  size?: DialogPanelSize
  role?: 'dialog' | 'alertdialog'
  ariaLabelledBy?: string
  ariaDescribedBy?: string
  children: React.ReactNode
  panelClassName?: string
}

export function Dialog({
  isOpen,
  onClose,
  size = 'sm',
  role = 'dialog',
  ariaLabelledBy,
  ariaDescribedBy,
  children,
  panelClassName
}: DialogProps) {
  const dialogRef = React.useRef<HTMLDivElement>(null)
  useDialogBehavior({ isOpen, onClose, dialogRef })

  if (!isOpen) return null

  return createPortal(
    <DialogBackdrop
      onClick={(event) => {
        // Only a click on the backdrop itself dismisses; clicks inside the panel
        // bubble up here and must not close it.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn(
          panelSizeClasses[size],
          'animate-surface-in border-border bg-overlay border',
          'shadow-[var(--overlay-shadow)]',
          size !== 'fullscreen' && 'max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl',
          panelClassName
        )}
      >
        {children}
      </div>
    </DialogBackdrop>,
    document.body
  )
}
