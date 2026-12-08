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
  { className, checked, onCheckedChange, size = 'default', disabled, id, ...props },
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

  const isChecked = checked ?? false

  const handleChange = React.useCallback(
    (next: boolean) => {
      if (disabled) return
      onCheckedChange?.(next)
    },
    [disabled, onCheckedChange]
  )

  React.useEffect(() => {
    const input = rootRef.current?.querySelector<HTMLInputElement>('input[role="switch"], input')
    if (!input) return
    if (id) input.id = id
    input.setAttribute('aria-checked', String(isChecked))
    input.setAttribute('data-state', isChecked ? 'checked' : 'unchecked')
  }, [id, isChecked])

  return (
    <HeroSwitch
      ref={setRefs}
      data-state={isChecked ? 'checked' : 'unchecked'}
      isSelected={checked}
      onChange={handleChange}
      isDisabled={disabled}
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
