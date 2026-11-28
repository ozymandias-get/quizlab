import { cn } from '@shared/lib/uiUtils'

import { Button as HeroButton } from '@heroui/react'
import * as React from 'react'

/**
 * QuizLab button.
 *
 * HeroUI owns the interaction model (React Aria press/focus/disabled) and the
 * colour system. This wrapper only maps the app's historical variant/size names
 * onto HeroUI's and pins the compact control heights the desktop layout needs.
 * Anything HeroUI already does — focus ring, disabled semantics, pending state,
 * icon sizing — is deliberately not re-implemented here.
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

interface ButtonOwnProps {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Render the single child element instead of a <button>. */
  asChild?: boolean
  /** Passed straight through; kept for call sites that already use it. */
  type?: 'button' | 'submit' | 'reset'
}

type HeroButtonProps = React.ComponentProps<typeof HeroButton>

/** Native button attributes the desktop chrome relies on (disabled, tabIndex, title...). */
type NativeButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'color' | 'children'>

type ButtonProps = Omit<HeroButtonProps, 'variant' | 'size' | 'onClick'> &
  Omit<NativeButtonProps, 'onClick'> &
  ButtonOwnProps & {
    onClick?: React.MouseEventHandler<HTMLButtonElement>
  }

function isIconSize(size: ButtonSize): boolean {
  return size.startsWith('icon')
}

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  disabled,
  isDisabled,
  as: _ignoredAs,
  isIconOnly,
  onClick,
  ref: forwardedRef,
  children,
  ...props
}: ButtonProps & { as?: React.ElementType }) {
  const resolvedDisabled = isDisabled ?? disabled
  const iconOnly = isIconOnly ?? isIconSize(size)
  const innerRef = React.useRef<HTMLButtonElement | null>(null)

  /**
   * React Aria's button intentionally deletes the DOM `onClick` prop and only
   * exposes `onPress` (its press pipeline already covers pointer, keyboard and
   * assistive tech). The app was written against native `onClick` handlers that
   * call `stopPropagation`, inspect `currentTarget` and annotate their event as
   * `React.MouseEvent<HTMLButtonElement>`, so the natural click is forwarded
   * from the real DOM node instead of being rewritten into a synthetic object.
   */
  const runOnClick = React.useCallback(
    (event: MouseEvent) => {
      if (!onClick) return
      // Handlers were written against React's synthetic event: they call
      // `e.nativeEvent.stopImmediatePropagation()` and `e.persist()`. Every
      // other read (target, clientX, button, ...) is delegated to the real
      // event, and real methods are bound to it so jsdom's brand checks pass.
      const synthetic = new Proxy(
        {
          nativeEvent: event,
          persist: () => {},
          isPropagationStopped: () => false
        } as Record<string | symbol, unknown>,
        {
          get(target, property) {
            if (property in target) return target[property]
            const value = (event as unknown as Record<string | symbol, unknown>)[property]
            return typeof value === 'function' ? value.bind(event) : value
          }
        }
      )
      onClick(synthetic as unknown as React.MouseEvent<HTMLButtonElement>)
    },
    [onClick]
  )

  React.useEffect(() => {
    const node = innerRef.current
    if (!node || !onClick) return
    // Mouse, touch and assistive-technology activation all dispatch a click.
    const listener = (event: MouseEvent) => runOnClick(event)
    node.addEventListener('click', listener)
    return () => node.removeEventListener('click', listener)
  }, [onClick, runOnClick])

  /**
   * Keyboard activation (Enter/Space) never dispatches a DOM click: React Aria
   * reports it through `onPress` with `pointerType: 'keyboard'`. Bridge only
   * that case so the native click path above cannot double-fire.
   */
  const handlePress = React.useCallback(
    (event: { pointerType?: string; target?: Element }) => {
      if (!onClick) return
      if (event.pointerType !== 'keyboard') return
      const target = event.target ?? innerRef.current
      if (!target) return
      const fake = {
        target,
        currentTarget: target,
        button: 0,
        pointerType: 'keyboard',
        preventDefault: () => {},
        stopPropagation: () => {},
        stopImmediatePropagation: () => {},
        nativeEvent: {
          stopImmediatePropagation: () => {},
          stopPropagation: () => {},
          preventDefault: () => {}
        },
        persist: () => {},
        isPropagationStopped: () => false,
        defaultPrevented: false
      }
      onClick(fake as unknown as React.MouseEvent<HTMLButtonElement>)
    },
    [onClick]
  )

  /**
   * React Aria only forwards a small subset of ARIA attributes
   * (`aria-label`, `-labelledby`, `-describedby`, `-details`). Call sites use
   * `aria-busy`, `aria-current`, `aria-pressed`, ... on buttons, so those are
   * applied to the real DOM node in an effect.
   */
  React.useEffect(() => {
    const node = innerRef.current
    if (!node) return
    for (const [name, value] of Object.entries(props)) {
      if (!name.startsWith('aria-')) continue
      // ARIA booleans are strings: `aria-pressed={false}` must serialise as
      // "false", not disappear (unknown is `undefined`).
      if (value === undefined || value === null) node.removeAttribute(name)
      else node.setAttribute(name, value === true ? 'true' : String(value))
    }
  })

  const setRefs = React.useCallback(
    (node: HTMLButtonElement | null) => {
      innerRef.current = node
      if (typeof forwardedRef === 'function') forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef]
  )

  const classes = cn(
    // Density + radius. tailwind-merge removes HeroUI's rounded-3xl/h-10.
    'shrink-0 rounded-lg font-medium',
    SIZE_CLASS[size],
    variant === 'link' &&
      'px-0 text-accent underline-offset-4 hover:bg-transparent hover:underline',
    variant === 'toolbar' && 'text-muted hover:bg-default hover:text-foreground',
    className
  )

  const shared = {
    variant: VARIANT_MAP[variant],
    size: HERO_SIZE[size],
    isIconOnly: iconOnly,
    isDisabled: resolvedDisabled,
    className: classes
  }

  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>
    // The child is a real DOM element here, not a HeroUI button: keep its own
    // props (including onClick) and only add the shared styling/disabled state.
    const childProps = child.props as Record<string, unknown>
    return React.cloneElement(child, {
      ...childProps,
      ...props,
      onClick: onClick ?? (childProps.onClick as React.MouseEventHandler<HTMLButtonElement>),
      disabled: resolvedDisabled,
      className: cn(classes, childProps.className as string | undefined)
    })
  }

  return (
    <HeroButton ref={setRefs} {...shared} {...props} onPress={handlePress}>
      {children}
    </HeroButton>
  )
}

export { Button }
export type { ButtonProps, ButtonSize, ButtonVariant }
