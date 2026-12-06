import {
  getDockModelCapacity,
  getDockModelListHeight,
  getDockModelListViewportHeight
} from '@app/ui/BottomBar/dockCapacity'

import { describe, expect, it } from 'vitest'

describe('dockCapacity', () => {
  it('reports one row for the minimum full-row height', () => {
    expect(getDockModelCapacity(40)).toBe(1)
    expect(getDockModelListHeight(1)).toBe(40)
    expect(getDockModelListViewportHeight(40)).toBe(40)
  })

  it('grows with the measured height', () => {
    expect(getDockModelCapacity(76)).toBe(2)
    expect(getDockModelCapacity(112)).toBe(3)
    expect(getDockModelCapacity(148)).toBe(4)
  })

  it('never reports a partial row as capacity', () => {
    expect(getDockModelCapacity(75)).toBe(1)
    expect(getDockModelCapacity(39)).toBe(0)
    expect(getDockModelCapacity(0)).toBe(0)
    expect(getDockModelCapacity(-20)).toBe(0)
    expect(getDockModelCapacity(Number.NaN)).toBe(0)
  })

  it('keeps the raw space scrollable when less than one row fits', () => {
    expect(getDockModelListViewportHeight(20)).toBe(20)
  })

  it('rounds the viewport down to whole rows', () => {
    expect(getDockModelListViewportHeight(100)).toBe(76)
  })
})
