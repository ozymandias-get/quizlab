import type { AiViewBounds } from '@shared-core/types/aiView'

import { useCallback, useEffect, useRef, useState } from 'react'

import { getAiViewClient } from './aiViewClient'
import {
  type HostSnapshot,
  isSnapshotEqual,
  resolveClipRadius,
  toBounds
} from './aiViewHostGeometry'

/**
 * Keeps a main-process `WebContentsView` aligned with a React host placeholder.
 *
 * A native view is not in the DOM, so its geometry has to be mirrored from
 * `getBoundingClientRect()`. Four rules keep this cheap and deterministic:
 *
 * 1. Exactly one host writes. `isHostOwner` is true only for the host that
 *    currently owns the view (active surface + active tab), so a placeholder
 *    that is still mounted behind a focus-mode animation never fights the one
 *    in front.
 * 2. Updates are coalesced into a single animation frame, so a resize drag
 *    cannot flood IPC.
 * 3. Identical messages are dropped, so React re-renders that do not change the
 *    host produce no traffic at all. Everything the main process would act on —
 *    rectangle, corner radius, visibility — is part of that identity.
 * 4. Every source of movement is observed, not just size. `ResizeObserver`,
 *    `resize` and `scroll` all miss a host that is *translated*: a layout swap
 *    flips a class on `main`, and a JS-driven transform animation rewrites an
 *    ancestor's inline style every frame, while the host's border box keeps its
 *    width and height and no scroll or resize happens. The host therefore
 *    watches its ancestor chain for class/style mutations and the document for
 *    CSS animation/transition events, and re-measures on the next frame.
 *
 *    A CSS transition is the one case neither of those sees per frame: the
 *    browser interpolates the computed value while the attributes stay put. Its
 *    two events therefore bracket a *bounded* per-frame follow ({@link
 *    MOTION_WATCH_MAX_FRAMES} frames at most), which stops on the end event or
 *    on the budget, whichever comes first. Nothing runs between changes, and the
 *    dedupe above means a watched frame that measures the same rectangle still
 *    sends nothing.
 */

const MOTION_START_EVENTS = ['transitionrun', 'animationstart'] as const
const MOTION_END_EVENTS = [
  'transitionend',
  'transitioncancel',
  'animationend',
  'animationcancel'
] as const

interface UseAiViewHostOptions {
  viewId: string
  /** Identity of this host. Only the current owner may move the view. */
  hostToken: string
  /** Whether this host is the single writer for the view. */
  isHostOwner: boolean
  /** Whether the native view should currently be on screen. */
  visible: boolean
}

interface UseAiViewHostResult {
  setHostElement: (element: HTMLDivElement | null) => void
  /** Pushes the current rectangle immediately, bypassing frame coalescing. */
  flush: () => void
  /**
   * Pushes the current rectangle on the next animation frame even when it is
   * identical to the last one that was sent, re-asserting it over the next
   * {@link REASSERT_FRAMES} frames.
   *
   * Geometry is fire-and-forget and the host dedupes its own sends, which is what
   * keeps a re-render from producing traffic — but it also means the host cannot
   * learn that the main process *dropped* a message: `syncAiViewHost` rejects one
   * naming a view it does not own yet, or one whose token belongs to a host that
   * is gone. Re-sending unconditionally is therefore the only way to guarantee the
   * main process holds a rectangle from this host once it starts owning the view.
   *
   * Deferred by a frame so React has committed whatever state prompted the call,
   * and it reads its inputs at send time, so it can only ever be newer than what
   * was already sent.
   */
  republish: () => void
}

const requestFrame = (callback: () => void): number =>
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(callback)
    : window.setTimeout(callback, 16)

const cancelFrame = (handle: number): void => {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
  else window.clearTimeout(handle)
}

/**
 * Frames a re-assertion spans.
 *
 * The main process drops a sync naming a view it does not own yet and never
 * acknowledges the ones it keeps, so a re-assertion gets exactly one chance per
 * frame and no way to learn whether the message landed. A single frame was
 * enough whenever the attach that would have made it deliverable had already
 * resolved — and not otherwise: attach awaits its target resolution first, so
 * the very first rectangle a host publishes is also the one most likely to be
 * judged against a view that does not exist yet, or against a token left behind
 * by a renderer that no longer does. Spreading the re-assertion over a few
 * frames costs a handful of no-op messages per attach and closes that window.
 */
const REASSERT_FRAMES = 3

/**
 * Frames a running CSS transition or animation is followed for.
 *
 * A transition moves the host without mutating its attributes: the browser
 * interpolates the computed value and only `transitionrun` / `transitionend`
 * report it. Without a per-frame measurement the native view stays at the
 * transition's start rectangle until it ends — visibly behind the panel for the
 * whole animation. The watch below therefore measures once per frame while the
 * animation runs, and stops on its end event.
 *
 * This is a *bounded* follow, not a loop: {@link MOTION_WATCH_MAX_FRAMES} is the
 * safety cap for an animation that never reports an end (an infinite keyframe
 * animation, a transition cancelled without an event). Nothing starts it except
 * an actual motion event, and the snapshot dedupe still drops every frame that
 * measures the same rectangle.
 */
const MOTION_WATCH_MAX_FRAMES = 180

export function useAiViewHost({
  viewId,
  hostToken,
  isHostOwner,
  visible: isVisible
}: UseAiViewHostOptions): UseAiViewHostResult {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const lastSentRef = useRef<HostSnapshot | null>(null)

  useEffect(() => {
    lastSentRef.current = null
  }, [viewId, hostToken])
  const frameRef = useRef<number | null>(null)
  const reassertFramesRef = useRef(0)
  const isHostOwnerRef = useRef(isHostOwner)
  const visibleRef = useRef(isVisible)
  isHostOwnerRef.current = isHostOwner
  visibleRef.current = isVisible

  /**
   * Motion watch state: one frame handle, a budget, and how many motion events
   * are still unaccounted for. Kept in refs so starting or stopping the watch
   * never re-renders the host.
   */
  const motionFrameRef = useRef<number | null>(null)
  const motionFramesLeftRef = useRef(0)
  const motionEventsRef = useRef(0)
  /**
   * True once this motion session has spent its budget. The session ends when
   * every started motion has reported its end, which is what allows the next one
   * to be followed with a fresh budget.
   */
  const motionExhaustedRef = useRef(false)

  const measure = useCallback((): AiViewBounds | null => {
    if (!element) return null
    return toBounds(element.getBoundingClientRect(), resolveClipRadius(element))
  }, [element])

  const publish = useCallback(
    (shouldForce: boolean): boolean => {
      if (!isHostOwnerRef.current) return false
      if (
        !shouldForce &&
        !visibleRef.current &&
        lastSentRef.current !== null &&
        !lastSentRef.current.visible
      ) {
        return false
      }
      const client = getAiViewClient()
      if (!client) return true
      const bounds = measure()
      // Nothing to measure means the placeholder is gone; no number of further
      // frames will produce a rectangle.
      if (!bounds) return false
      const snapshot: HostSnapshot = { bounds, visible: visibleRef.current }
      if (!shouldForce && isSnapshotEqual(lastSentRef.current, snapshot)) return false
      lastSentRef.current = snapshot
      client.syncHost({ viewId, hostToken, bounds, visible: snapshot.visible })
      return true
    },
    [hostToken, measure, viewId]
  )

  // Internal scheduler, not a resize handler: every movement source (both
  // observers, the scroll/motion handlers, `republish` and the frame callback's
  // own re-arm below) funnels through here to coalesce into one frame, and
  // `window` `resize` is only one of those triggers — hence no `handle*` name.
  const schedule = useCallback(() => {
    if (!isHostOwnerRef.current && reassertFramesRef.current <= 0) return
    if (frameRef.current !== null) return
    frameRef.current = requestFrame(() => {
      frameRef.current = null
      if (reassertFramesRef.current <= 0) {
        publish(false)
        return
      }
      reassertFramesRef.current -= 1
      // Re-arm only while frames remain and there is still something to measure,
      // so a re-assertion costs exactly `REASSERT_FRAMES` frames and an unmount
      // mid-flight ends it instead of looping.
      if (publish(true) && reassertFramesRef.current > 0) schedule()
    })
  }, [publish])

  const flush = useCallback(() => {
    if (frameRef.current !== null) {
      cancelFrame(frameRef.current)
      frameRef.current = null
    }
    publish(false)
  }, [publish])

  const republish = useCallback(() => {
    reassertFramesRef.current = REASSERT_FRAMES
    schedule()
  }, [schedule])

  /**
   * Measures once per frame while a transition or animation is moving the host.
   *
   * `publish(false)` is the same path a resize takes, so the corner radius,
   * visibility and dedupe rules are unchanged; the watch only decides *when* to
   * measure. The budget shrinks every tick and nothing re-arms it, so a motion
   * that never reports an end still costs at most {@link MOTION_WATCH_MAX_FRAMES}
   * frames and then stops for good.
   */
  const startMotionWatch = useCallback(() => {
    // A motion that begins while another is already being followed shares the
    // remaining budget instead of re-arming it. Resetting here let a stream of
    // overlapping events — one `transitionrun` per animated property, a class
    // toggled on a timer — keep the follow alive indefinitely, which is the one
    // thing the cap exists to prevent.
    if (motionFrameRef.current !== null) return
    // The budget is spent and the session has not ended yet: a later start event
    // is another property of the same motion, not a new session. Its end event
    // still publishes the settled rectangle.
    if (motionExhaustedRef.current) return
    motionFramesLeftRef.current = MOTION_WATCH_MAX_FRAMES
    const tick = () => {
      motionFrameRef.current = null
      if (motionFramesLeftRef.current <= 0) {
        motionExhaustedRef.current = true
        return
      }
      motionFramesLeftRef.current -= 1
      publish(false)
      if (motionFramesLeftRef.current === 0) {
        // The budget is spent. Cap the session only while motion is still
        // running; a motion that ended exactly here already reset the cap, and
        // the next one must be free to start.
        motionExhaustedRef.current = motionEventsRef.current > 0
        return
      }
      if (motionEventsRef.current > 0) motionFrameRef.current = requestFrame(tick)
    }
    motionFrameRef.current = requestFrame(tick)
  }, [publish])

  const stopMotionWatch = useCallback(() => {
    motionFramesLeftRef.current = 0
    if (motionFrameRef.current !== null) {
      cancelFrame(motionFrameRef.current)
      motionFrameRef.current = null
    }
  }, [])

  const setHostElement = useCallback((node: HTMLDivElement | null) => {
    setElement(node)
  }, [])

  useEffect(() => {
    // Only a host that can actually move the view needs to watch anything: the
    // owner of the view, while the view is on screen. Ten AI tabs stay mounted,
    // but nine of them are background tabs whose hosts publish nothing — they
    // take their observers when they become visible again, and the immediate
    // flush below reads the current rectangle at that moment. A hidden view
    // cannot lag visually, so nothing is lost by not measuring it.
    if (!element || !isHostOwner || !isVisible) return

    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null
    observer?.observe(element)

    /**
     * Moves that keep the host's size.
     *
     * A layout swap changes a class on `main` and a motion transform rewrites an
     * ancestor's inline style on every frame; neither resizes the host, so the
     * `ResizeObserver` above stays silent and the view would keep the rectangle
     * it happened to publish first. Watching the ancestor chain for `class` and
     * `style` turns both into one measurement on the next frame, and observes
     * nothing that is not already an ancestor of the host.
     *
     * `class` is in the filter on purpose: the swap is a single class flip, not
     * an animation, so there is no motion event to wait for.
     */
    const attributeObserver =
      typeof MutationObserver === 'function' ? new MutationObserver(() => schedule()) : null
    for (let node: Node | null = element; node; node = node.parentNode) {
      // A test double for the host is not a real `Node`; it has no ancestors to
      // watch, and `MutationObserver.observe` would reject it.
      if (node.nodeType === 1) {
        attributeObserver?.observe(node, { attributes: true, attributeFilter: ['class', 'style'] })
      }
    }

    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && !event.target.contains(element)) {
        return
      }
      schedule()
    }

    /**
     * CSS keyframe animations and transitions are not attribute mutations, so
     * they get their own signal. A transition is the one case no observer can
     * see frame by frame: the browser interpolates the computed value while the
     * element's attributes stay exactly as they are, and only `transitionrun`
     * and `transitionend` ever fire. So the event starts a bounded per-frame
     * measurement, and the matching end event stops it.
     *
     * The counter keeps overlapping transitions alive: `transitionrun` fires per
     * animated property, and the first `transitionend` must not stop a watch that
     * is still covering another one.
     */
    const handleMotionStart = (event: Event) => {
      if (event.target instanceof Node && !event.target.contains(element)) return
      motionEventsRef.current += 1
      startMotionWatch()
    }

    const handleMotionEnd = (event: Event) => {
      if (event.target instanceof Node && !event.target.contains(element)) return
      motionEventsRef.current = Math.max(0, motionEventsRef.current - 1)
      // Publish the settled rectangle on this frame even if the watch was
      // between ticks, then stop: motion never leaves a frame running.
      schedule()
      if (motionEventsRef.current === 0) {
        // Every motion this session started has ended; the next one gets a
        // fresh budget.
        motionExhaustedRef.current = false
        stopMotionWatch()
      }
    }

    window.addEventListener('resize', schedule)
    // Panels animate their bounds, so scroll/resize ancestors move the host
    // without firing a ResizeObserver entry on the host itself.
    window.addEventListener('scroll', handleScroll, true)
    for (const type of MOTION_START_EVENTS) {
      window.addEventListener(type, handleMotionStart, true)
    }
    for (const type of MOTION_END_EVENTS) {
      window.addEventListener(type, handleMotionEnd, true)
    }

    return () => {
      observer?.disconnect()
      attributeObserver?.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', handleScroll, true)
      for (const type of MOTION_START_EVENTS) {
        window.removeEventListener(type, handleMotionStart, true)
      }
      for (const type of MOTION_END_EVENTS) {
        window.removeEventListener(type, handleMotionEnd, true)
      }
      stopMotionWatch()
      motionEventsRef.current = 0
      motionExhaustedRef.current = false
      reassertFramesRef.current = 0
      if (frameRef.current !== null) {
        cancelFrame(frameRef.current)
        frameRef.current = null
      }
    }
  }, [element, isHostOwner, isVisible, schedule, startMotionWatch, stopMotionWatch])

  // Ownership change and visibility flips both need an immediate push: the
  // bounds may be unchanged while the required action is only show or hide.
  useEffect(() => {
    if (!isHostOwner || !element) return
    flush()
  }, [element, flush, isHostOwner, isVisible])

  return { setHostElement, flush, republish }
}
