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
    let isHovered = false
    let isFocused = false
    let isPaused = false

    const publish = () => {
      const isPauseRequested = isHovered || isFocused
      if (isPauseRequested === isPaused) return
      isPaused = isPauseRequested
      api.interaction(isPauseRequested)
    }
    const handlePointerEnter = () => {
      isHovered = true
      publish()
    }
    const handlePointerLeave = () => {
      isHovered = false
      publish()
    }
    const handleFocusIn = () => {
      isFocused = true
      publish()
    }
    const handleFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && regionElement.contains(event.relatedTarget)) return
      isFocused = false
      publish()
    }

    regionElement.addEventListener('pointerenter', handlePointerEnter)
    regionElement.addEventListener('pointerleave', handlePointerLeave)
    regionElement.addEventListener('focusin', handleFocusIn)
    regionElement.addEventListener('focusout', handleFocusOut)
    return () => {
      isHovered = false
      isFocused = false
      publish()
      regionElement.removeEventListener('pointerenter', handlePointerEnter)
      regionElement.removeEventListener('pointerleave', handlePointerLeave)
      regionElement.removeEventListener('focusin', handleFocusIn)
      regionElement.removeEventListener('focusout', handleFocusOut)
    }
  }, [api, regionElement])
}
