import { cn } from '@shared/lib/uiUtils'

import { Button as HeroButton } from '@heroui/react'
import * as React from 'react'

/**
 * QuizLab button.
 *
 * HeroUI owns the interaction model (React Aria press/focus/disabled) and the
 * colour system. This wrapper only maps the app's historical variant/size names
 * onto HeroUI's and pins the compact control heights the desktop layout needs.
 * Focus ring, disabled semantics, pending state and icon sizing stay HeroUI's.
 *
 * Legacy `onClick` handlers are forwarded to HeroUI's button unchanged: React
 * Aria pipes `onClick` through the same press pipeline as `onPress`, so
 * pointer, Enter/Space and assistive-technology activation all resolve to
 * exactly one call and the handler still receives a React mouse event. Handlers
 * that need the raw DOM node keep using `onContextMenu`, `onPointerDown`, etc.,
 * which are forwarded untouched.
 */

type ButtonVariant =
  | 'default'
  | 'outline'
  | 'secondary'
  | 'ghost'
  | 'destructive'
  | 'destructive-outline'
  | 'link'
  | 'toolbar'

type ButtonSize = 'default' | 'xs' | 'sm' | 'lg' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg'

type HeroVariant =
  'primary' | 'secondary' | 'tertiary' | 'outline' | 'ghost' | 'danger' | 'danger-soft'
type HeroSize = 'sm' | 'md' | 'lg'

const VARIANT_MAP: Record<ButtonVariant, HeroVariant> = {
  default: 'primary',
  outline: 'outline',
  secondary: 'secondary',
  ghost: 'ghost',
  destructive: 'danger',
  'destructive-outline': 'danger-soft',
  link: 'ghost',
  toolbar: 'ghost'
}

/** Control heights: xs 24, sm 28, default 34, lg 36, icon 32. */
const SIZE_CLASS: Record<ButtonSize, string> = {
  default: 'h-8.5 gap-1.5 px-3 text-ql-14 md:h-8.5',
  xs: 'h-6 gap-1 rounded-md px-2 text-ql-12',
  sm: 'h-7 gap-1 rounded-md px-2.5 text-ql-12',
  lg: 'h-9 gap-1.5 px-4 text-ql-14',
  icon: 'size-8 rounded-lg',
  'icon-xs': 'size-6 rounded-md',
  'icon-sm': 'size-7 rounded-md',
  'icon-lg': 'size-9 rounded-lg'
}

const HERO_SIZE: Record<ButtonSize, HeroSize> = {
  default: 'sm',
  xs: 'sm',
  sm: 'sm',
  lg: 'md',
  icon: 'sm',
  'icon-xs': 'sm',
  'icon-sm': 'sm',
  'icon-lg': 'md'
}

type HeroButtonProps = React.ComponentProps<typeof HeroButton>

interface ButtonOwnProps {
  variant?: ButtonVariant
  size?: ButtonSize
}

/** Native button attributes the desktop chrome relies on (disabled, tabIndex, title...). */
type NativeButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'color' | 'children'>

type ButtonProps = Omit<HeroButtonProps, 'variant' | 'size' | 'onClick'> &
  Omit<NativeButtonProps, 'color' | 'children'> &
  ButtonOwnProps

function isIconSize(size: ButtonSize): boolean {
  return size.startsWith('icon')
}

/**
 * React Aria forwards only the labelling ARIA props to the DOM; state props
 * (`aria-busy`, `aria-current`, `aria-expanded`, `aria-controls`, ...) are
 * filtered out. The app sets those on real buttons, so the wrapper mirrors them
 * onto the node and removes any it no longer receives. Labelling props are left
 * to React, which already applies and clears them.
 */
const REACT_ARIA_PROPS = new Set([
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-details'
])

function Button({
  className,
  variant = 'default',
  size = 'default',
  disabled,
  isDisabled,
  isIconOnly,
  onClick,
  tabIndex,
  ref: forwardedRef,
  children,
  ...props
}: ButtonProps) {
  const resolvedDisabled = isDisabled ?? disabled
  const iconOnly = isIconOnly ?? isIconSize(size)
  // React Aria computes `tabIndex` from focusability and never reads the prop
  // through `filterDOMProps`, so writing the attribute by hand used to be the
  // only way to keep a roving tab stop at -1. Its own `excludeFromTabOrder`
  // option is that same behaviour, owned by React Aria: -1 while the button is
  // focusable, absent while it is disabled, and restored on the next render.
  // Plain `tabIndex={0}` needs nothing because that is already the default.
  const excludeFromTabOrder = tabIndex !== undefined && tabIndex < 0

  const innerRef = React.useRef<HTMLButtonElement | null>(null)
  const appliedAriaRef = React.useRef<Set<string>>(new Set())

  const setRefs = React.useCallback(
    (node: HTMLButtonElement | null) => {
      innerRef.current = node
      if (typeof forwardedRef === 'function') forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef]
  )

  React.useLayoutEffect(() => {
    const node = innerRef.current
    if (!node) return
    const applied = appliedAriaRef.current
    const next = new Set<string>()
    for (const [name, value] of Object.entries(props)) {
      if (!name.startsWith('aria-') || REACT_ARIA_PROPS.has(name)) continue
      next.add(name)
      if (value === undefined || value === null) node.removeAttribute(name)
      else node.setAttribute(name, value === true ? 'true' : String(value))
    }
    // React Aria derives `tabIndex` from focusability rather than reading the
    // prop, so a roving tab stop (-1) would silently become 0. The wrapper
    // therefore forwards `tabIndex < 0` as React Aria's own
    // `excludeFromTabOrder`, which lets the library keep ownership of the
    // attribute. `tabIndex >= 0` is already the default.
    for (const name of applied) {
      if (!next.has(name)) node.removeAttribute(name)
    }
    appliedAriaRef.current = next
  })

  const classes = cn(
    // Density + radius. tailwind-merge removes HeroUI's rounded-3xl/h-10.
    'shrink-0 rounded-lg font-medium',
    SIZE_CLASS[size],
    variant === 'link' &&
      'px-0 text-accent underline-offset-4 hover:bg-transparent hover:underline',
    variant === 'toolbar' && 'text-muted hover:bg-default hover:text-foreground',
    className
  )

  // React Aria types `onClick` against its generic FocusableElement because the
  // same press pipeline serves links and other roles. A button click always
  // targets the DOM button, so the narrower handler type the call sites use is
  // accurate; this is the one boundary where the two views meet.
  const handleClick: React.ComponentProps<typeof HeroButton>['onClick'] = onClick
    ? (event) => onClick(event as unknown as React.MouseEvent<HTMLButtonElement>)
    : undefined

  return (
    <HeroButton
      {...props}
      ref={setRefs}
      variant={VARIANT_MAP[variant]}
      size={HERO_SIZE[size]}
      isIconOnly={iconOnly}
      isDisabled={resolvedDisabled}
      excludeFromTabOrder={excludeFromTabOrder || undefined}
      className={classes}
      onClick={handleClick}
    >
      {children}
    </HeroButton>
  )
}

export { Button }
export type { ButtonProps }
