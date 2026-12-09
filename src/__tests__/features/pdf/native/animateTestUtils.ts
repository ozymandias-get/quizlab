import { vi } from 'vitest'

export interface RecordedAnimateCall {
  element: Element
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions | number | undefined
  cancel: ReturnType<typeof vi.fn>
}

/**
 * Installs a recorder in place of the Web Animations API and returns the
 * restore function (capturing the original at install time).
 *
 * jsdom does not implement `Element.animate`, which is the same situation
 * `playNativePdfPageTransition` treats as "no presentation", so this stands
 * in for the browser without pretending to interpolate anything. One
 * `cancel` mock per call, so "the previous turn was dropped" is assertable
 * without attributing a shared mock's call count to the wrong animation.
 */
export function installAnimateRecorder(onCall: (call: RecordedAnimateCall) => void): () => void {
  const originalAnimate = Element.prototype.animate
  Element.prototype.animate = function animate(
    this: Element,
    keyframes: Keyframe[],
    options?: KeyframeAnimationOptions | number
  ) {
    const cancel = vi.fn()
    onCall({ element: this, keyframes, options, cancel })
    return { cancel, finished: Promise.resolve(this) } as unknown as Animation
  } as Element['animate']
  return () => {
    if (originalAnimate) {
      Element.prototype.animate = originalAnimate
    } else {
      delete (Element.prototype as { animate?: Element['animate'] }).animate
    }
  }
}
