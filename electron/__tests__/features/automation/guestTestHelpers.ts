/**
 * Shared guest-DOM stubs for the automation generator suites.
 *
 * Only plain element factories live here — each suite's script-evaluation
 * harness (which globals the generated scripts see, how errors surface)
 * stays in its own file, because those surfaces deliberately differ.
 */

/** Stubs `getBoundingClientRect` with a fixed rect; jsdom reports zeros. */
export function stubRect(
  el: Element,
  top: number,
  left: number,
  width: number,
  height: number
): void {
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({})
    }) as DOMRect
}

/** A visible "Send message" button with a measurable size. */
export function makeInteractiveButton(doc: Document = document): HTMLButtonElement {
  const button = doc.createElement('button')
  button.setAttribute('aria-label', 'Send message')
  button.textContent = 'Send'
  Object.defineProperty(button, 'offsetWidth', { configurable: true, value: 120 })
  Object.defineProperty(button, 'offsetHeight', { configurable: true, value: 36 })
  return button
}
