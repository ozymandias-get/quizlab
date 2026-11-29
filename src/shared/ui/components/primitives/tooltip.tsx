import { cn } from '@shared/lib/uiUtils'

import { Tooltip as HeroTooltip } from '@heroui/react'
import { mergeProps } from '@react-aria/utils'
import * as React from 'react'

/**
 * Tooltip layer.
 *
 * HeroUI's tooltip owns placement, delay, focus/hover wiring and the accessible
 * `role="tooltip"` relationship. This wrapper adds the two things the Electron
 * app needs on top:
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
 *
 * The trigger deliberately renders HeroUI's own `Tooltip.Trigger`: React Aria
 * registers the anchor and hands out the hover/focus handlers through that
 * component. Cloning the button on our own skipped that registration, so the
 * bubble never opened. `render` keeps the trigger as the real button element
 * (no extra wrapper, no nested interactive element) and lets React Aria's
 * handlers merge with the button's own.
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

/**
 * HeroUI v3 has no tooltip provider, but the app still mounts one globally.
 * It carries the default delay so a single `delayDuration` on the provider
 * keeps working exactly like the Radix-era API.
 */
const TooltipDelayContext = React.createContext<number | undefined>(undefined)

function TooltipProvider({
  children,
  delayDuration
}: {
  children: React.ReactNode
  delayDuration?: number
}) {
  return <TooltipDelayContext value={delayDuration}>{children}</TooltipDelayContext>
}

interface TooltipTriggerProps extends React.HTMLAttributes<HTMLElement> {
  asChild?: boolean
  children?: React.ReactNode
}

/**
 * Marks the tooltip trigger. With `asChild` the single child stays the trigger
 * element (React Aria clones its handlers onto it); otherwise the trigger is
 * HeroUI's own span, so a bare-text trigger keeps the compound API working.
 * Either branch merges React Aria's anchor ref with the caller's ref.
 */
const TooltipTrigger = React.forwardRef<HTMLElement, TooltipTriggerProps>(function TooltipTrigger(
  { asChild = false, className, children, ...props },
  ref
) {
  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>
    return (
      <HeroTooltip.Trigger
        className={className}
        {...props}
        render={(domProps) => {
          // `domProps.children` is the trigger element itself; passing it on
          // would replace the button's content with a recursive clone.
          // `domProps.className` includes HeroUI's `.tooltip__trigger`
          // (`display: inline-block`), which overrides `inline-flex` on child
          // buttons/toggles and shifts their icons off-center.
          const {
            children: _ignoredChildren,
            className: _triggerClassName,
            // React Aria adds `role="button"` to the anchor it creates. The
            // caller's real element already owns its semantics (a tab pill is
            // `role="tab"`, a dock icon is a button); cloning that role over a
            // component's own role made the tab strips announce as buttons and
            // left `aria-selected` on an element where it is invalid.
            role: _triggerRole,
            ...triggerProps
          } = domProps as Record<string, unknown>
          // React Aria's anchor ref, the button's own handlers and the caller's
          // ref all have to survive. `mergeProps` composes event handlers,
          // classNames and refs; the child wins for plain values such as its
          // roving `tabIndex`, so a tab pill stays out of the normal tab order.
          return React.cloneElement(
            child,
            mergeProps(triggerProps, child.props, ref ? { ref } : undefined, {
              'data-app-tooltip-trigger': ''
            })
          )
        }}
      />
    )
  }

  return (
    <HeroTooltip.Trigger
      className={cn('inline-flex', className)}
      {...props}
      render={(domProps) => (
        <span {...mergeProps(domProps, ref ? { ref } : undefined)} data-app-tooltip-trigger="" />
      )}
    >
      {children}
    </HeroTooltip.Trigger>
  )
})

interface TooltipContentProps extends React.HTMLAttributes<HTMLDivElement> {
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  /** Radix-era name for React Aria's `shouldFlip`. */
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

function resolvePlacement(
  side: TooltipContentProps['side'],
  align: NonNullable<TooltipContentProps['align']>
): React.ComponentProps<typeof HeroTooltip.Content>['placement'] {
  if (!side) return undefined
  if (align === 'center') return side
  // React Aria names the cross-axis ends differently for horizontal placements
  // ("left top" / "left bottom") than for vertical ones ("top start").
  if (side === 'left' || side === 'right') {
    return `${side} ${align === 'start' ? 'top' : 'bottom'}`
  }
  return `${side} ${align}`
}

function Tooltip({
  children,
  disabled = false,
  defaultOpen,
  delayDuration,
  open: openProp,
  onOpenChange
}: TooltipProps) {
  const providerDelay = React.use(TooltipDelayContext)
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

  const {
    side,
    align = 'center',
    sideOffset,
    avoidCollisions = true,
    className,
    children: contentChildren,
    ...contentProps
  } = content.props

  return (
    <HeroTooltip
      delay={delayDuration ?? providerDelay ?? 0}
      isDisabled={disabled}
      isOpen={isOpen}
      onOpenChange={setOpen}
    >
      {trigger}
      <HeroTooltip.Content
        {...contentProps}
        data-app-tooltip-content=""
        // React Aria supports cross-axis alignment in the placement string,
        // which is what keeps the dock bubble from spilling onto the native
        // WebContentsView on the AI side.
        placement={resolvePlacement(side, align)}
        offset={sideOffset}
        shouldFlip={avoidCollisions}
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
