/** A DOMRect stand-in with every field zeroed unless overridden. */
export function makeRect(partial: Partial<DOMRect>): DOMRect {
  const rect = {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON: () => ({})
  }
  Object.assign(rect, partial)
  return rect as DOMRect
}
