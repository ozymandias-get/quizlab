import { useEffect } from 'react'

interface OverlayInteractionApi {
  interaction: (paused: boolean) => void
}

/**
 * Relays the native overlay's hover/focus state as one queue pause.
 *
 * The two inputs are independent: a user can leave with the pointer while a
 * button still has keyboard focus, or tab away while the pointer rests on the
 * stack. Only the combined state may resume the queue, and moving focus between
 * the toast's own controls is not a focus exit.
 */
export function useToastOverlayPause(
  regionElement: HTMLElement | null,
  api: OverlayInteractionApi | null
): void {
  useEffect(() => {
    if (!api || !regionElement) return
    let hovered = false
    let focused = false
    let paused = false

    const publish = () => {
      const next = hovered || focused
      if (next === paused) return
      paused = next
      api.interaction(next)
    }
    const handlePointerEnter = () => {
      hovered = true
      publish()
    }
    const handlePointerLeave = () => {
      hovered = false
      publish()
    }
    const handleFocusIn = () => {
      focused = true
      publish()
    }
    const handleFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && regionElement.contains(event.relatedTarget)) return
      focused = false
      publish()
    }

    regionElement.addEventListener('pointerenter', handlePointerEnter)
    regionElement.addEventListener('pointerleave', handlePointerLeave)
    regionElement.addEventListener('focusin', handleFocusIn)
    regionElement.addEventListener('focusout', handleFocusOut)
    return () => {
      hovered = false
      focused = false
      publish()
      regionElement.removeEventListener('pointerenter', handlePointerEnter)
      regionElement.removeEventListener('pointerleave', handlePointerLeave)
      regionElement.removeEventListener('focusin', handleFocusIn)
      regionElement.removeEventListener('focusout', handleFocusOut)
    }
  }, [api, regionElement])
}
