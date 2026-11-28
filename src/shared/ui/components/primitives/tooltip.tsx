import { cn } from '@shared/lib/uiUtils'

import { Tooltip as HeroTooltip } from '@heroui/react'
import * as React from 'react'

/**
 * Tooltip layer.
 *
 * HeroUI's tooltip owns placement, delay and the accessible `role="tooltip"`
 * wiring. This wrapper adds the two things the Electron app needs on top:
 *
 *  1. A global dismissal net. A tooltip trigger can disappear (tab close, an
 *     LRU-evicted native panel, a re-layout) without ever delivering
 *     `pointerleave`, and a native `WebContentsView` composites above the DOM
 *     so the pointer can cross into it and never come back. Every open tooltip
 *     therefore registers a closer and one shared set of document listeners
 *     closes them on the next real interaction.
 *  2. The historical compound API (`Tooltip` + `TooltipTrigger` +
 *     `TooltipContent`) used across ~90 call sites, so the component swap stayed
 *     mechanical instead of rewriting every toolbar.
 */

const openTooltipClosers = new Set<() => void>()
let isGlobalDismissAttached = false

function closeAllTooltips(): void {
  for (const close of openTooltipClosers) close()
}

/** Both the trigger and its bubble keep a tooltip open while hovered. */
const OPEN_TOOLTIP_SELECTOR = '[data-app-tooltip-trigger], [data-app-tooltip-content]'

function isInsideOpenTooltip(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest(OPEN_TOOLTIP_SELECTOR) !== null
}

const handlePointerMove = (event: PointerEvent): void => {
  if (!isInsideOpenTooltip(event.target)) closeAllTooltips()
}

/**
 * A pointer that leaves the document (`relatedTarget === null`) will never
 * produce the follow-up `pointermove` the containment check relies on. That is
 * exactly what happens at a window edge or when the cursor crosses into an
 * overlaid native `WebContentsView`.
 */
const handlePointerOut = (event: PointerEvent): void => {
  if (!event.relatedTarget) closeAllTooltips()
}

const handlePointerDown = (): void => closeAllTooltips()
const handleScroll = (): void => closeAllTooltips()
const handleDragStart = (): void => closeAllTooltips()

const handleKeyDown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') closeAllTooltips()
}

const handleWindowBlur = (): void => closeAllTooltips()

const handleVisibilityChange = (): void => {
  if (document.visibilityState === 'hidden') closeAllTooltips()
}

function attachGlobalDismiss(): void {
  if (isGlobalDismissAttached) return
  isGlobalDismissAttached = true
  document.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true })
  document.addEventListener('pointerout', handlePointerOut, true)
  document.addEventListener('pointerdown', handlePointerDown, true)
  document.addEventListener('scroll', handleScroll, true)
  document.addEventListener('dragstart', handleDragStart, true)
  document.addEventListener('keydown', handleKeyDown, true)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('blur', handleWindowBlur)
}

function detachGlobalDismiss(): void {
  if (!isGlobalDismissAttached) return
  isGlobalDismissAttached = false
  document.removeEventListener('pointermove', handlePointerMove, true)
  document.removeEventListener('pointerout', handlePointerOut, true)
  document.removeEventListener('pointerdown', handlePointerDown, true)
  document.removeEventListener('scroll', handleScroll, true)
  document.removeEventListener('dragstart', handleDragStart, true)
  document.removeEventListener('keydown', handleKeyDown, true)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('blur', handleWindowBlur)
}

/** HeroUI v3 does not need a tooltip provider; kept for the existing API. */
function TooltipProvider({ children }: { children: React.ReactNode; delayDuration?: number }) {
  return <>{children}</>
}

interface TooltipTriggerProps extends React.HTMLAttributes<HTMLElement> {
  asChild?: boolean
  children?: React.ReactNode
}

/**
 * Marks the tooltip trigger. When `asChild` is set the single child becomes the
 * trigger (React Aria clones props onto it); otherwise a focusable span is used
 * so a bare text trigger still works.
 */
const TooltipTrigger = React.forwardRef<HTMLElement, TooltipTriggerProps>(function TooltipTrigger(
  { asChild = false, className, children, ...props },
  ref
) {
  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>
    // React Aria clones the trigger with its own press plumbing. `onClick` may
    // arrive as an internal object, which is not a valid DOM handler; the
    // button's own `onClick` must survive untouched.
    const { onClick: _ignoredClick, ...rest } = props as Record<string, unknown>
    // Compose, do not replace: the call site often keeps its own ref on the
    // button (menu positioning, focus restore), and React Aria's trigger also
    // needs the same node. Replacing the child ref silently broke every
    // menu-anchored or focus-restoring trigger.
    // React 19 moved `ref` into props; reading `element.ref` warns and will stop
    // working.
    const childRef = (child.props as { ref?: React.Ref<unknown> }).ref
    const setRefs = (node: unknown) => {
      if (typeof childRef === 'function') childRef(node)
      else if (childRef && typeof childRef === 'object') {
        ;(childRef as React.RefObject<unknown>).current = node
      }
      if (typeof ref === 'function') ref(node as HTMLElement)
      else if (ref && typeof ref === 'object') {
        ;(ref as React.RefObject<HTMLElement | null>).current = node as HTMLElement
      }
    }
    return React.cloneElement(child, {
      ...rest,
      ref: setRefs,
      className: cn(className, child.props.className as string | undefined),
      'data-app-tooltip-trigger': ''
    })
  }

  const { onClick: _ignoredClick, ...rest } = props as Record<string, unknown>

  return (
    <span ref={ref} data-app-tooltip-trigger="" className={cn('inline-flex', className)} {...rest}>
      {children}
    </span>
  )
})

interface TooltipContentProps extends React.HTMLAttributes<HTMLDivElement> {
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  avoidCollisions?: boolean
  children?: React.ReactNode
}

/**
 * Content descriptor. The parent `Tooltip` renders the real HeroUI content, so
 * this component intentionally renders nothing on its own.
 */
function TooltipContent(_props: TooltipContentProps): null {
  return null
}

interface TooltipProps {
  children: React.ReactNode
  disabled?: boolean
  defaultOpen?: boolean
  delayDuration?: number
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

function isTriggerElement(node: React.ReactNode): node is React.ReactElement<TooltipTriggerProps> {
  return React.isValidElement(node) && node.type === TooltipTrigger
}

function isContentElement(node: React.ReactNode): node is React.ReactElement<TooltipContentProps> {
  return React.isValidElement(node) && node.type === TooltipContent
}

function Tooltip({
  children,
  disabled = false,
  defaultOpen,
  delayDuration = 0,
  open: openProp,
  onOpenChange
}: TooltipProps) {
  const isControlled = openProp !== undefined
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen ?? false)
  const rawOpen = isControlled ? openProp : uncontrolledOpen
  const isOpen = !disabled && rawOpen

  const setOpen = React.useCallback(
    (next: boolean) => {
      const effective = !disabled && next
      if (!isControlled) setUncontrolledOpen(effective)
      onOpenChange?.(effective)
    },
    [disabled, isControlled, onOpenChange]
  )

  // Reset the stored state, not just the derived one: a tooltip that was open
  // when its trigger got disabled must not pop back up on re-enable.
  React.useEffect(() => {
    if (disabled && rawOpen) setOpen(false)
  }, [disabled, rawOpen, setOpen])

  React.useEffect(() => {
    if (!isOpen) return
    const close = () => setOpen(false)
    openTooltipClosers.add(close)
    attachGlobalDismiss()
    return () => {
      openTooltipClosers.delete(close)
      if (openTooltipClosers.size === 0) detachGlobalDismiss()
    }
  }, [isOpen, setOpen])

  const items = React.Children.toArray(children)
  const trigger = items.find(isTriggerElement)
  const content = items.find(isContentElement)

  if (!trigger || !content) return null

  const { side, sideOffset, className, children: contentChildren } = content.props

  return (
    <HeroTooltip delay={delayDuration} isDisabled={disabled} isOpen={isOpen} onOpenChange={setOpen}>
      {trigger}
      <HeroTooltip.Content
        data-app-tooltip-content=""
        placement={side}
        offset={sideOffset}
        showArrow={false}
        className={cn('text-ql-11 max-w-64', className)}
      >
        {contentChildren}
      </HeroTooltip.Content>
    </HeroTooltip>
  )
}

function WithTooltip({
  label,
  children,
  contentClassName
}: {
  label?: string
  children: React.ReactElement
  contentClassName?: string
}) {
  if (!label) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className={contentClassName}>{label}</TooltipContent>
    </Tooltip>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WithTooltip }
