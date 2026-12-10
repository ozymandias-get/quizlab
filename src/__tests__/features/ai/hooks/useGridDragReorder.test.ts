/**
 * Tests for useGridDragReorder hook — pure drag-and-drop reorder logic
 * used by the AI models grid. Critical for UX: dropped items should
 * land in the right spot.
 */
import { act, renderHook } from '@testing-library/react'
import type { DragEvent as ReactDragEvent } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { useGridDragReorder } from '../../../../shared/hooks/useGridDragReorder'

// Build a minimal React synthetic DragEvent-like object. The hook only
// touches `preventDefault()` and `dataTransfer.dropEffect`, so a partial
// mock is enough. The `as unknown as React.DragEvent` cast sidesteps the
// React 19 / DOM DragEvent type drift that would otherwise require
// importing the full synthetic-event shim.
function makeDragEvent(overrides: Partial<ReactDragEvent> = {}): ReactDragEvent {
  return {
    preventDefault: vi.fn(),
    dataTransfer: { dropEffect: '' } as unknown as DataTransfer,
    ...overrides
  } as unknown as ReactDragEvent
}

describe('useGridDragReorder', () => {
  describe('when a drag starts', () => {
    it('stores the dragged item id in the ref', () => {
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], vi.fn()))
      act(() => {
        result.current.handleDragStart('a')
      })
      expect(result.current.dragItemRef.current).toBe('a')
    })

    it('drops the previous drop target when a new drag starts', () => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], onReorder))

      act(() => {
        result.current.handleDragStart('a')
        result.current.handleDragOver(makeDragEvent(), 'c')
        result.current.handleDragStart('b')
      })
      act(() => {
        result.current.handleDrop(makeDragEvent())
      })

      // The stale target 'c' must not turn the new drag into a reorder.
      expect(onReorder).not.toHaveBeenCalled()
      expect(result.current.dragItemRef.current).toBeNull()
    })
  })

  describe('when dragging over an item', () => {
    it('calls preventDefault and sets dropEffect to "move" when dragging a grid item', () => {
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], vi.fn()))
      const event = makeDragEvent()
      act(() => {
        result.current.handleDragStart('a')
        result.current.handleDragOver(event, 'b')
      })
      expect(event.preventDefault).toHaveBeenCalled()
      expect((event.dataTransfer as any).dropEffect).toBe('move')
    })

    it('ignores external or foreign drags without calling preventDefault', () => {
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], vi.fn()))
      const event = makeDragEvent()
      act(() => {
        result.current.handleDragOver(event, 'b')
      })
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect((event.dataTransfer as any).dropEffect).toBe('')
      expect(result.current.dragOverId).toBeNull()
    })
  })

  describe('on drop', () => {
    it('reorders items: moves "a" to where "c" is', () => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], onReorder))

      act(() => {
        result.current.handleDragStart('a')
      })
      act(() => {
        result.current.handleDragOver(makeDragEvent(), 'c')
      })
      act(() => {
        result.current.handleDrop(makeDragEvent())
      })

      // a is removed from index 0, then inserted at index 2 (where c was)
      expect(onReorder).toHaveBeenCalledWith(['b', 'c', 'a'])
    })

    it('clears refs after a successful drop', () => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(['a', 'b'], onReorder))

      act(() => {
        result.current.handleDragStart('a')
      })
      act(() => {
        result.current.handleDragOver(makeDragEvent(), 'b')
      })
      act(() => {
        result.current.handleDrop(makeDragEvent())
      })

      expect(result.current.dragItemRef.current).toBeNull()
    })

    // Every one of these must leave the order untouched: a drop is only valid
    // when a drag started AND the hover target is a real, different id.
    it.each([
      ['from === to', ['a', 'b', 'c'], 'a', 'a', true],
      ['no dragOver was recorded', ['a', 'b', 'c'], 'a', null, true],
      ['no dragStart happened', ['a', 'b', 'c'], null, 'c', true],
      ['the hover id is not in the order array', ['a', 'b', 'c'], 'a', 'unknown-id', true],
      ['the list has a single item', ['a'], 'a', 'a', true]
    ])('does not reorder when %s', (_case, order, from, to, doDragStart) => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(order, onReorder))

      if (doDragStart && from !== null) {
        act(() => {
          result.current.handleDragStart(from)
        })
      }
      if (to !== null) {
        act(() => {
          result.current.handleDragOver(makeDragEvent(), to)
        })
      }
      const dropEvent = makeDragEvent()
      act(() => {
        result.current.handleDrop(dropEvent)
      })

      expect(onReorder).not.toHaveBeenCalled()
      if (!doDragStart || from === null) {
        expect(dropEvent.preventDefault).not.toHaveBeenCalled()
      }
    })

    it('moves an item earlier in the list', () => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c', 'd'], onReorder))

      act(() => {
        result.current.handleDragStart('d')
      })
      act(() => {
        result.current.handleDragOver(makeDragEvent(), 'b')
      })
      act(() => {
        result.current.handleDrop(makeDragEvent())
      })

      // d removed from index 3, inserted at index 1 (where b was)
      expect(onReorder).toHaveBeenCalledWith(['a', 'd', 'b', 'c'])
    })
  })

  describe('when a drag ends', () => {
    it('clears refs on drag end', () => {
      const { result } = renderHook(() => useGridDragReorder(['a', 'b'], vi.fn()))

      act(() => {
        result.current.handleDragStart('a')
      })
      act(() => {
        result.current.handleDragEnd()
      })
      expect(result.current.dragItemRef.current).toBeNull()
    })
  })

  describe('order changes', () => {
    it('uses the latest order passed in (after re-render)', () => {
      const onReorder = vi.fn()
      const initial: string[] = ['a', 'b', 'c']
      const { result, rerender } = renderHook(({ order }) => useGridDragReorder(order, onReorder), {
        initialProps: { order: initial }
      })

      // Change the order
      const newOrder = ['c', 'a', 'b']
      rerender({ order: newOrder })

      act(() => {
        result.current.handleDragStart('c')
      })
      act(() => {
        result.current.handleDragOver(makeDragEvent(), 'b')
      })
      act(() => {
        result.current.handleDrop(makeDragEvent())
      })

      // Now operating on the new order
      // c is removed from index 0, then inserted at index 2
      expect(onReorder).toHaveBeenCalledWith(['a', 'b', 'c'])
    })

    it('clears stale drag state if the dragged item is removed from order mid-drag', () => {
      const { result, rerender } = renderHook(({ order }) => useGridDragReorder(order, vi.fn()), {
        initialProps: { order: ['a', 'b', 'c'] }
      })

      act(() => {
        result.current.handleDragStart('a')
        result.current.handleDragOver(makeDragEvent(), 'b')
      })
      expect(result.current.draggingId).toBe('a')
      expect(result.current.dragOverId).toBe('b')

      rerender({ order: ['b', 'c'] })

      expect(result.current.draggingId).toBeNull()
      expect(result.current.dragOverId).toBeNull()
      expect(result.current.dragItemRef.current).toBeNull()
    })
  })

  describe('drop target feedback and keyboard reorder', () => {
    it('tracks dragOverId only for other items during an active drag and clears on dragLeave', () => {
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], vi.fn()))

      act(() => {
        result.current.handleDragOver(makeDragEvent(), 'b')
      })
      expect(result.current.dragOverId).toBeNull()

      act(() => {
        result.current.handleDragStart('a')
        result.current.handleDragOver(makeDragEvent(), 'a')
      })
      expect(result.current.dragOverId).toBeNull()

      act(() => {
        result.current.handleDragOver(makeDragEvent(), 'b')
      })
      expect(result.current.dragOverId).toBe('b')

      act(() => {
        result.current.handleDragLeave(makeDragEvent(), 'b')
      })
      expect(result.current.dragOverId).toBeNull()
    })

    it('moves items with moveItem and ignores out-of-bounds steps', () => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(['a', 'b', 'c'], onReorder))

      act(() => {
        result.current.moveItem('a', -1)
        result.current.moveItem('c', 1)
        result.current.moveItem('missing', 1)
      })
      expect(onReorder).not.toHaveBeenCalled()

      act(() => {
        result.current.moveItem('a', 1)
      })
      expect(onReorder).toHaveBeenCalledWith(['b', 'a', 'c'])
    })

    it('moves across non-visible items when visibleOrder is provided', () => {
      const onReorder = vi.fn()
      const { result } = renderHook(() => useGridDragReorder(['a', 'hidden', 'b'], onReorder))

      act(() => {
        result.current.moveItem('a', 1, ['a', 'b'])
      })
      expect(onReorder).toHaveBeenCalledWith(['hidden', 'b', 'a'])
    })
  })
})
