import { cn } from '@shared/lib/uiUtils'

import { Switch as HeroSwitch } from '@heroui/react'
import * as React from 'react'

type HeroSwitchProps = React.ComponentProps<typeof HeroSwitch>

interface SwitchProps extends Omit<
  HeroSwitchProps,
  'size' | 'isSelected' | 'defaultSelected' | 'onChange' | 'isDisabled'
> {
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  size?: 'sm' | 'default'
  disabled?: boolean
}

/**
 * Boolean toggle. HeroUI's switch provides the accessible checkbox semantics,
 * the thumb transition and the keyboard behaviour; this wrapper maps the app's
 * `checked` / `onCheckedChange` / `disabled` prop names.
 *
 * `id` and the checked state are mirrored onto the real hidden input so a
 * `<label htmlFor>` still points at the switch.
 */
const Switch = React.forwardRef<HTMLDivElement, SwitchProps>(function Switch(
  {
    className,
    checked: isCheckedProp,
    onCheckedChange,
    size = 'default',
    disabled: isDisabled,
    id,
    ...props
  },
  forwardedRef
) {
  const rootRef = React.useRef<HTMLDivElement | null>(null)

  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node
      if (typeof forwardedRef === 'function') forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef]
  )

  const isChecked = isCheckedProp ?? false

  const handleChange = React.useCallback(
    (isCheckedNext: boolean) => {
      if (isDisabled) return
      onCheckedChange?.(isCheckedNext)
    },
    [isDisabled, onCheckedChange]
  )

  React.useEffect(() => {
    const input = rootRef.current?.querySelector<HTMLInputElement>('input[role="switch"], input')
    if (!input) return
    if (id) input.id = id
    input.setAttribute('aria-checked', String(isChecked))
  }, [id, isChecked])

  return (
    <HeroSwitch
      ref={setRefs}
      isSelected={isCheckedProp}
      onChange={handleChange}
      isDisabled={isDisabled}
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
})

export { Switch }
