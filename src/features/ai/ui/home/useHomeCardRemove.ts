import { type MouseEvent, type RefObject, useCallback } from 'react'

/**
 * Removes a home card while keeping keyboard focus inside the grid.
 *
 * A mouse click leaves focus where the user clicked. A keyboard activation
 * (Enter/Space on the remove button) unmounts that button, so focus has to move
 * to the next card — or to the section toggle when the removed card was the
 * last one. The section toggle is captured before `onRemove` unmounts the last
 * item.
 */
export function useHomeCardRemove(
  gridRef: RefObject<HTMLDivElement | null>,
  openAttribute: 'data-pinned-open' | 'data-recent-open',
  onRemove: (id: string) => void
): (event: MouseEvent<HTMLButtonElement>, id: string, index: number) => void {
  return useCallback(
    (event: MouseEvent<HTMLButtonElement>, id: string, index: number) => {
      if (event.detail !== 0) {
        onRemove(id)
        return
      }

      const sectionToggle =
        gridRef.current
          ?.closest('section')
          ?.querySelector<HTMLButtonElement>('button[aria-expanded]') ?? null
      onRemove(id)
      requestAnimationFrame(() => {
        const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>(`[${openAttribute}]`)
        if (buttons && buttons.length > 0) {
          buttons[Math.min(index, buttons.length - 1)]?.focus()
          return
        }
        if (sectionToggle?.isConnected) {
          sectionToggle.focus()
        }
      })
    },
    [gridRef, onRemove, openAttribute]
  )
}
