import { useToastOverlayPause } from '@app/toast-overlay/useToastOverlayPause'

import { fireEvent, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

function makeRegion() {
  const region = document.createElement('div')
  const first = document.createElement('button')
  const second = document.createElement('button')
  region.append(first, second)
  document.body.append(region)
  return { region, first, second }
}

describe('useToastOverlayPause', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('stays paused when hover ends but keyboard focus remains', () => {
    const { region } = makeRegion()
    const interaction = vi.fn()
    renderHook(() => useToastOverlayPause(region, { interaction }))

    fireEvent.pointerEnter(region)
    fireEvent.focusIn(region)
    fireEvent.pointerLeave(region)

    expect(interaction).toHaveBeenCalledTimes(1)
    expect(interaction).toHaveBeenLastCalledWith(true)

    fireEvent.focusOut(region)

    expect(interaction).toHaveBeenCalledTimes(2)
    expect(interaction).toHaveBeenLastCalledWith(false)
  })

  it('stays paused when focus leaves but the pointer remains', () => {
    const { region } = makeRegion()
    const interaction = vi.fn()
    renderHook(() => useToastOverlayPause(region, { interaction }))

    fireEvent.focusIn(region)
    fireEvent.pointerEnter(region)
    fireEvent.focusOut(region)

    expect(interaction.mock.calls).toEqual([[true]])

    fireEvent.pointerLeave(region)
    expect(interaction.mock.calls).toEqual([[true], [false]])
  })

  it('does not resume while focus moves between the toast controls', () => {
    const { region, first, second } = makeRegion()
    const interaction = vi.fn()
    renderHook(() => useToastOverlayPause(region, { interaction }))

    fireEvent.focusIn(region)
    fireEvent.focusOut(first, { relatedTarget: second })

    expect(interaction.mock.calls).toEqual([[true]])
  })

  it('clears the pause when the overlay unmounts', () => {
    const { region } = makeRegion()
    const interaction = vi.fn()
    const { unmount } = renderHook(() => useToastOverlayPause(region, { interaction }))

    fireEvent.focusIn(region)
    unmount()

    expect(interaction.mock.calls).toEqual([[true], [false]])
  })
})
