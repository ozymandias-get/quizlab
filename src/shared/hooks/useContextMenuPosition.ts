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
  menuRef: RefObject<HTMLDivElement | null>
): { left: number; top: number } | null {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  const positionMenu = useCallback(() => {
    const element = menuRef.current
    if (!contextMenu || !element) return
    setPosition(fitMenuElementToViewport(element, contextMenu.x, contextMenu.y))
  }, [contextMenu, menuRef])

  useLayoutEffect(positionMenu, [positionMenu])

  useEffect(() => {
    if (!contextMenu) return
    window.addEventListener('resize', positionMenu)
    return () => window.removeEventListener('resize', positionMenu)
  }, [contextMenu, positionMenu])

  return position
}
