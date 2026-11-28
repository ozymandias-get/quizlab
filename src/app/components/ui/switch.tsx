import { cn } from '@shared/lib/uiUtils'

import { Switch as HeroSwitch } from '@heroui/react'
import * as React from 'react'

type HeroSwitchProps = React.ComponentProps<typeof HeroSwitch>

interface SwitchProps extends Omit<
  HeroSwitchProps,
  'size' | 'isSelected' | 'defaultSelected' | 'onChange'
> {
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  size?: 'sm' | 'default'
  disabled?: boolean
}

/**
 * Boolean toggle. HeroUI's switch provides the accessible checkbox semantics,
 * the thumb transition and the keyboard behaviour; this wrapper maps the app's
 * Radix-era prop names (`checked` / `onCheckedChange` / `disabled`).
 */
function Switch({
  className,
  checked,
  defaultChecked,
  onCheckedChange,
  size = 'default',
  disabled,
  isDisabled,
  ...props
}: SwitchProps) {
  return (
    <HeroSwitch
      isSelected={checked}
      defaultSelected={defaultChecked}
      onChange={onCheckedChange}
      isDisabled={isDisabled ?? disabled}
      size={size === 'sm' ? 'sm' : 'md'}
      className={cn('shrink-0', className)}
      {...props}
    >
      <HeroSwitch.Content>
        <HeroSwitch.Control>
          <HeroSwitch.Thumb />
        </HeroSwitch.Control>
      </HeroSwitch.Content>
    </HeroSwitch>
  )
}

export { Switch }
