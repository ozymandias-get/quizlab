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
  children,
  ...props
}: ButtonProps & { as?: React.ElementType }) {
  const resolvedDisabled = isDisabled ?? disabled
  const iconOnly = isIconOnly ?? isIconSize(size)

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
    className: classes,
    // React Aria types the handler against its FocusableElement union; the DOM
    // node is always the real <button>, which is what call sites annotate.
    onClick: onClick as unknown as React.ComponentProps<typeof HeroButton>['onClick']
  }

  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>
    return React.cloneElement(child, {
      ...shared,
      ...props,
      className: cn(classes, child.props.className as string | undefined)
    })
  }

  return (
    <HeroButton {...shared} {...props}>
      {children}
    </HeroButton>
  )
}

export { Button }
export type { ButtonProps, ButtonSize, ButtonVariant }
