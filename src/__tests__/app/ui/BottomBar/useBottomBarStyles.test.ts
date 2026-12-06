import { useBottomBarStyles } from '@app/ui/BottomBar/useBottomBarStyles'

import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

describe('useBottomBarStyles', () => {
  it('uses the fixed rail width', () => {
    const { result } = renderHook(() => useBottomBarStyles())

    expect(result.current.shellStyle.width).toBe(48)
    expect(result.current.shellStyle.minWidth).toBe(48)
    expect(result.current.shellStyle.maxWidth).toBe(48)
    expect(result.current.shellStyle.background).toBe('transparent')
  })

  it('does not expose user opacity or scale factors', () => {
    const { result } = renderHook(() => useBottomBarStyles())
    const shell = result.current.shellStyle as Record<string, unknown>

    expect(shell).not.toHaveProperty('--bar-opacity-factor')
    expect(shell).not.toHaveProperty('--bar-scale-factor')
    expect(result.current.stackStyle).not.toHaveProperty('transform')
  })

  it('keeps the stack above the workspace at the same fixed width', () => {
    const { result } = renderHook(() => useBottomBarStyles())

    expect(result.current.stackStyle.zIndex).toBe(50)
    expect(result.current.stackStyle.width).toBe(48)
  })
})
