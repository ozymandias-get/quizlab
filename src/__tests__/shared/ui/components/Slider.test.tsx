import Slider from '@ui/components/Slider'

import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

/**
 * The adapter used to pass `defaultValue[0]` as `value` on every render, which
 * promoted an uncontrolled slider to a controlled one: HeroUI reported the new
 * value through onChange, but the thumb jumped back because the parent never
 * updated a prop it did not own. These tests pin the two contracts separately.
 */
describe('Slider adapter', () => {
  it('keeps an uncontrolled slider editable after the initial value', () => {
    const onValueChange = vi.fn()
    render(<Slider defaultValue={[20]} onValueChange={onValueChange} aria-label="Opacity" />)

    const thumb = screen.getByRole('slider', { name: 'Opacity' })
    expect(thumb).toHaveValue('20')

    fireEvent.keyDown(thumb, { key: 'ArrowRight' })

    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenCalledWith([21])
    // No controlled `value` prop was supplied, so HeroUI owns the state.
    expect(screen.getByRole('slider', { name: 'Opacity' })).toHaveValue('21')
  })

  it('follows the controlled value and reports updates without drifting', () => {
    const onValueChange = vi.fn()

    function ControlledHarness() {
      const [value, setValue] = useState([30])
      return (
        <Slider
          value={value}
          onValueChange={(next) => {
            onValueChange(next)
            setValue(next)
          }}
          aria-label="Scale"
        />
      )
    }

    render(<ControlledHarness />)
    const thumb = screen.getByRole('slider', { name: 'Scale' })

    fireEvent.keyDown(thumb, { key: 'ArrowRight' })

    expect(onValueChange).toHaveBeenCalledWith([31])
    expect(screen.getByRole('slider', { name: 'Scale' })).toHaveValue('31')
  })
})
