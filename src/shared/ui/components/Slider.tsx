import { cn } from '@shared/lib/uiUtils'

import { Slider as HeroSlider } from '@heroui/react'
import { type ComponentPropsWithoutRef, forwardRef } from 'react'

type HeroSliderProps = ComponentPropsWithoutRef<typeof HeroSlider>

interface SliderProps extends Omit<
  HeroSliderProps,
  'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'
> {
  value?: number[]
  defaultValue?: number[]
  onValueChange?: (value: number[]) => void
  min?: number
  max?: number
  step?: number
  'aria-label'?: string
  'aria-labelledby'?: string
}

/**
 * Single-value slider on HeroUI's accessible slider primitive.
 *
 * The app's call sites were written against the Radix API (`value: number[]`,
 * `onValueChange(number[])`, `min`/`max`), so this adapter keeps that contract
 * while HeroUI owns the track, thumb, keyboard steps and ARIA wiring.
 */
const Slider = forwardRef<HTMLDivElement, SliderProps>(function Slider(
  { className, value, defaultValue, onValueChange, min, max, step, ...props },
  ref
) {
  // Radix modelled a single-value slider as `number[]`, but HeroUI's slider is
  // a scalar. Forward only one of the two value props: passing the default value
  // back as `value` on every render silently turns an uncontrolled call site
  // into a controlled one, so the thumb would snap back after every drag.
  const isControlled = value !== undefined && value.length > 0

  return (
    <HeroSlider
      ref={ref}
      className={cn('w-full', className)}
      {...(isControlled ? { value: value[0] } : { defaultValue: defaultValue?.[0] })}
      minValue={min}
      maxValue={max}
      step={step}
      onChange={(next) => {
        if (typeof next === 'number') onValueChange?.([next])
        else if (Array.isArray(next)) onValueChange?.(next)
      }}
      {...props}
    >
      <HeroSlider.Track>
        <HeroSlider.Fill />
        <HeroSlider.Thumb />
      </HeroSlider.Track>
    </HeroSlider>
  )
})

export default Slider
