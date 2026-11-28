import { Button, type ButtonProps } from './button'

export type IconButtonSize = 'compact' | 'default'

interface IconButtonProps extends Omit<ButtonProps, 'size' | 'isIconOnly'> {
  size?: IconButtonSize
}

/**
 * Square control used by toolbars and tab strips. This is still the shared
 * Button underneath - the icon-only layout is HeroUI's, not a second button.
 */
function IconButton({ size = 'default', ...props }: IconButtonProps) {
  return <Button isIconOnly size={size === 'compact' ? 'icon-sm' : 'icon'} {...props} />
}

export { IconButton }
export type { IconButtonProps }
