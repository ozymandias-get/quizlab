import { MoreHorizontal } from 'lucide-react'
import type { ComponentProps, ReactNode, RefObject } from 'react'

import { ToolbarButton } from './ToolbarButton'

interface TabOverflowMenuShellProps {
  /** Controlled open state; the owner keeps the source of truth. */
  isOpen: boolean
  onToggleOpen: () => void
  /** Trigger tooltip text; owners reuse the same string as the dialog aria-label. */
  label: string
  triggerRef: RefObject<HTMLButtonElement | null>
  /** Wrapper row element, for the owner's outside-click detection. */
  wrapperRef?: RefObject<HTMLDivElement | null>
  /** Placement decided by `useTabOverflowMenu` in the owner. */
  placement: 'top' | 'bottom'
  triggerSize?: ComponentProps<typeof ToolbarButton>['size']
  tooltipSide?: ComponentProps<typeof ToolbarButton>['tooltipSide']
  /**
   * The open surface element, built by the owner. The surface component
   * (MenuSurface) lives in the app layer above shared, so this shell owns
   * only the trigger and placement chrome around it, never the surface
   * recipe, width, or surface-specific keyboard handling.
   */
  children: ReactNode
}

/**
 * Controlled shell for a tab-strip overflow menu: the "more tabs" trigger
 * and the surface placement below/above the strip. Open-state ownership,
 * outside-click/Escape handling, native-view occlusion, the surface itself
 * and the tab rows stay with the owner (AI and PDF strips), because those
 * parts genuinely differ between the two.
 */
export function TabOverflowMenuShell({
  isOpen,
  onToggleOpen,
  label,
  triggerRef,
  wrapperRef,
  placement,
  triggerSize,
  tooltipSide,
  children
}: TabOverflowMenuShellProps) {
  return (
    <div ref={wrapperRef} className="relative ml-auto shrink-0">
      <ToolbarButton
        ref={triggerRef}
        icon={MoreHorizontal}
        size={triggerSize}
        tooltip={label}
        tooltipSide={tooltipSide}
        isActive={isOpen}
        onClick={onToggleOpen}
      />

      {isOpen && (
        <div
          className={`z-dropdown absolute right-0 ${
            placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          {children}
        </div>
      )}
    </div>
  )
}
