import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface TabContextMenuShellProps {
  /** Open state + anchor point, owned by the strip component. */
  contextMenu: { x: number; y: number } | null
  /** Viewport-clamped position from `useContextMenuPosition` in the owner. */
  position: { left: number; top: number } | null
  /**
   * Callback ref from `useMenuKeyboardNavigation` in the owner. That hook
   * lives in the app layer, so the keyboard handling stays with the owner
   * and this shell only attaches the ref it hands back.
   */
  setMenuRef: (element: HTMLDivElement | null) => void
  /** DOM id for owners that look the menu up by id; omit otherwise. */
  id?: string
  /**
   * The surface element and its items, built by the owner. The surface
   * component (MenuSurface) lives in the app layer above shared, so this
   * shell owns only the portal and fixed-position chrome around it.
   */
  children: ReactNode
}

/**
 * Controlled shell for a tab context menu: renders the single-item surface
 * into a body portal at the clamped anchor point. Menu state, keyboard
 * navigation, viewport clamping, the surface itself and the item actions
 * stay with the owner (AI and PDF strips), because those parts live in
 * different layers or genuinely differ between the two.
 */
export function TabContextMenuShell({
  contextMenu,
  position,
  setMenuRef,
  id,
  children
}: TabContextMenuShellProps) {
  if (!contextMenu) return null

  return createPortal(
    <div
      ref={setMenuRef}
      id={id}
      className="z-dropdown fixed"
      style={{
        left: position?.left ?? contextMenu.x,
        top: position?.top ?? contextMenu.y
      }}
    >
      {children}
    </div>,
    document.body
  )
}
