import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * Placement and focus restoration shared by the PDF and AI tab overflow menus.
 *
 * The menu opens inside a narrow strip near the bottom of the window, so it
 * prefers to open upward, flips below only when there is more room there, and
 * caps its height to the chosen side. Focus moves to the first enabled item on
 * open and returns to the trigger only when the user has not moved focus
 * somewhere else while the menu closed.
 */
export function useTabOverflowMenu(isOpen: boolean) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const wasOpenRef = useRef(false)
  const [menuPlacement, setMenuPlacement] = useState<'top' | 'bottom'>('bottom')
  const [menuMaxHeight, setMenuMaxHeight] = useState(224)

  useEffect(() => {
    if (!isOpen) return
    surfaceRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
  }, [isOpen])

  // Keep the panel inside the visible band: prefer below, flip above when the
  // trigger sits near the bottom, and cap the height to the chosen side.
  useLayoutEffect(() => {
    if (!isOpen) return
    const trigger = triggerRef.current
    const menu = surfaceRef.current
    if (!trigger || !menu || window.innerHeight <= 0) return

    const rect = trigger.getBoundingClientRect()
    const margin = 8
    const desired = Math.min(menu.scrollHeight || 224, 224)
    const spaceBelow = window.innerHeight - rect.bottom - margin
    const spaceAbove = rect.top - margin
    const shouldOpenUp = spaceBelow < desired && spaceAbove > spaceBelow

    setMenuPlacement(shouldOpenUp ? 'top' : 'bottom')
    setMenuMaxHeight(Math.max(96, Math.min(224, shouldOpenUp ? spaceAbove : spaceBelow)))
  }, [isOpen])

  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true
      return
    }
    if (!wasOpenRef.current) return
    wasOpenRef.current = false
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected) {
      triggerRef.current?.focus()
    }
  }, [isOpen])

  return { surfaceRef, triggerRef, menuPlacement, menuMaxHeight }
}
