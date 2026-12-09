import { fitMenuElementToViewport } from '@shared/lib/menuPosition'

import { type RefObject, useCallback, useEffect, useLayoutEffect, useState } from 'react'

/**
 * Keeps a portalled context menu inside the viewport.
 *
 * The real menu is measured instead of assuming a fixed width/height, and it is
 * re-clamped when the window shrinks while the menu stays open.
 */
export function useContextMenuPosition(
  contextMenu: { x: number; y: number } | null,
  menuRef: RefObject<HTMLDivElement | null>,
  /**
   * Opens the menu above the pointer instead of at it.
   *
   * The AI tab strip sits directly on top of a managed `WebContentsView`; a menu
   * that opens downward at the cursor immediately falls under the native page.
   * The opposite direction keeps the same menu in the DOM tab-strip band.
   */
  shouldPreferAbove = false
): { left: number; top: number } | null {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  const handleMenuPosition = useCallback(() => {
    const element = menuRef.current
    if (!contextMenu || !element) return
    const anchorY = shouldPreferAbove ? contextMenu.y - element.offsetHeight - 4 : contextMenu.y
    setPosition(fitMenuElementToViewport(element, contextMenu.x, anchorY))
  }, [contextMenu, menuRef, shouldPreferAbove])

  useLayoutEffect(handleMenuPosition, [handleMenuPosition])

  useEffect(() => {
    if (!contextMenu) return
    window.addEventListener('resize', handleMenuPosition)
    return () => window.removeEventListener('resize', handleMenuPosition)
  }, [contextMenu, handleMenuPosition])

  return position
}
