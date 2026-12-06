/**
 * Tests for src/shared/stores/toastStore.ts
 *
 * Zustand store for toast notifications with deduplication and max count.
 * NOTE: useToastActions and useToastList are React hooks, so we use
 * renderHook to call them inside a valid React component context.
 */
import { useToastActions, useToastList, useToastStore } from '@shared/stores/toastStore'

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
})

afterEach(() => {
  vi.restoreAllMocks()
})

let testSeq = 0
function uniqueMessage(base = 'msg'): string {
  testSeq += 1
  return `${base}-${testSeq}`
}

describe('toastStore', () => {
  describe('addToast', () => {
    it('adds a toast and returns an id that the list holds', () => {
      const msg = uniqueMessage()
      const { result: list } = renderHook(() => useToastList())
      const { result: actions } = renderHook(() => useToastActions())

      let id = ''
      act(() => {
        id = actions.current.addToast({ message: msg, type: 'info' })
      })

      expect(typeof id).toBe('string')
      const found = list.current.toasts.find((t) => t.id === id)
      expect(found?.message).toBe(msg)
    })

    it('assigns the type it was given', () => {
      const msg = uniqueMessage()
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      let id = ''
      act(() => {
        id = actions.current.addToast({ message: msg, type: 'error' })
      })

      const toast = list.current.toasts.find((t) => t.id === id)
      expect(toast!.type).toBe('error')
      expect(toast!.createdAt).toBeGreaterThan(0)
    })

    it('fills the unspecified fields with the documented defaults', () => {
      const msg = uniqueMessage()
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({ message: msg })
      })

      const toast = list.current.toasts.find((t) => t.message === msg)
      expect(toast?.type).toBe('info')
      expect(toast?.params).toEqual({})
      expect(toast?.duration).toBe(5000)
    })
  })

  describe('deduplication', () => {
    it('deduplicates identical messages within 1s window', () => {
      const msg = uniqueMessage('dup')
      const { result: actions } = renderHook(() => useToastActions())

      let id1 = ''
      let id2 = ''
      act(() => {
        id1 = actions.current.addToast({ message: msg, type: 'info' })
        id2 = actions.current.addToast({ message: msg, type: 'info' })
      })
      expect(id1).toBeTruthy()
      expect(id2).toBe('')
    })

    it('allows same message with different type', () => {
      const msg = uniqueMessage('same')
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({ message: msg, type: 'info' })
        actions.current.addToast({ message: msg, type: 'error' })
      })

      const matching = list.current.toasts.filter((t) => t.message === msg)
      expect(matching).toHaveLength(2)
    })

    // A toast whose text never changes and never goes away is worse than one
    // that is repeated: the dedup window is the only thing that lets a genuinely
    // new failure surface after the first one.
    it('allows the same message again once the dedup window has passed', () => {
      vi.useFakeTimers()
      try {
        const msg = uniqueMessage('after-window')
        const { result: actions } = renderHook(() => useToastActions())
        const { result: list } = renderHook(() => useToastList())

        act(() => {
          actions.current.addToast({ message: msg, type: 'warning' })
        })
        act(() => {
          vi.advanceTimersByTime(1100)
        })
        act(() => {
          actions.current.addToast({ message: msg, type: 'warning' })
        })

        expect(list.current.toasts.filter((t) => t.message === msg)).toHaveLength(2)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('toast payload passthrough', () => {
    it.each([
      ['title', { title: 'Title' }, 'title', 'Title'],
      ['params', { params: { name: 'ChatGPT' } }, 'params', { name: 'ChatGPT' }]
    ])('carries %s through to the stored toast', (_case, payload, key, expected) => {
      const msg = uniqueMessage('payload')
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({ message: msg, type: 'info', ...payload })
      })

      const stored = list.current.toasts.find((t) => t.message === msg)
      expect(stored?.[key as 'title' | 'params']).toEqual(expected)
    })

    it('keeps the action label and callback that make an undo toast work', () => {
      const msg = uniqueMessage('action')
      const onAction = vi.fn()
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({
          message: msg,
          type: 'info',
          actionLabel: 'undo',
          onAction
        })
      })

      const stored = list.current.toasts.find((t) => t.message === msg)
      expect(stored?.actionLabel).toBe('undo')
      expect(stored?.onAction).toBe(onAction)
    })

    it('does not dedupe two action toasts for the same message', () => {
      // Two drafts removed within a second must each keep their own undo
      // handle; collapsing them would leave the second removal unrecoverable.
      const msg = uniqueMessage('action-dedupe')
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({
          message: msg,
          type: 'info',
          actionLabel: 'undo',
          onAction: vi.fn()
        })
        actions.current.addToast({
          message: msg,
          type: 'info',
          actionLabel: 'undo',
          onAction: vi.fn()
        })
      })

      expect(list.current.toasts.filter((t) => t.message === msg)).toHaveLength(2)
    })
  })

  describe('max toasts limit', () => {
    it('limits toasts to maximum 3', () => {
      const msgs = ['one', 'two', 'three', 'four'].map((m) => uniqueMessage(m))
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        msgs.forEach((m) => actions.current.addToast({ message: m, type: 'info' }))
      })

      expect(list.current.toasts.length).toBeLessThanOrEqual(3)
    })

    it('stays bounded through a long burst', () => {
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        for (let index = 0; index < 20; index += 1) {
          actions.current.addToast({ message: uniqueMessage(`burst-${index}`), type: 'info' })
        }
      })

      expect(list.current.toasts).toHaveLength(3)
    })

    it('drops an informational card before an undo handle', () => {
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())
      const undoMessage = uniqueMessage('undo')

      act(() => {
        actions.current.addToast({ message: uniqueMessage('before'), type: 'info' })
        actions.current.addToast({
          message: undoMessage,
          type: 'info',
          actionLabel: 'undo',
          onAction: vi.fn()
        })
        actions.current.addToast({ message: uniqueMessage('during'), type: 'info' })
        actions.current.addToast({ message: uniqueMessage('after'), type: 'info' })
      })

      expect(list.current.toasts).toHaveLength(3)
      expect(list.current.toasts.some((toast) => toast.message === undoMessage)).toBe(true)
    })
  })

  describe('removeToast', () => {
    it('removes a toast by id', () => {
      const msg = uniqueMessage()
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      let id = ''
      act(() => {
        id = actions.current.addToast({ message: msg, type: 'info' })
      })
      expect(list.current.toasts.find((t) => t.id === id)).toBeDefined()

      act(() => {
        actions.current.removeToast(id)
      })
      expect(list.current.toasts.find((t) => t.id === id)).toBeUndefined()
    })

    it('ignores a remove for an unknown id', () => {
      const msg = uniqueMessage()
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({ message: msg, type: 'info' })
      })
      const countBefore = list.current.toasts.length

      act(() => {
        actions.current.removeToast('non-existent')
      })
      expect(list.current.toasts.length).toBe(countBefore)
    })
  })

  describe('clearAll', () => {
    it('removes all toasts', () => {
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.addToast({ message: uniqueMessage(), type: 'info' })
      })
      expect(list.current.toasts.length).toBeGreaterThan(0)

      act(() => {
        actions.current.clearAll()
      })
      expect(list.current.toasts).toHaveLength(0)
    })
  })

  describe('convenience methods', () => {
    // Each convenience method is addToast with the type pre-filled and a fixed
    // default message, so the contract is that both survive the shorthand.
    it.each([
      ['showSuccess', 'success'],
      ['showError', 'error'],
      ['showWarning', 'warning'],
      ['showInfo', 'info']
    ])('%s adds a %s toast', (method, type) => {
      const message = uniqueMessage(type)
      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      let id = ''
      act(() => {
        id = actions.current[method as 'showError'](message)
      })

      const stored = list.current.toasts.find((t) => t.id === id)
      expect(stored).toMatchObject({ message, type })
    })
  })

  describe('legacy notification preferences', () => {
    // Older builds persisted a `notification-storage` record that could mute
    // error and warning categories. That store is gone; the old record must
    // stay inert so required notifications still appear.
    it('ignores a muted notification-storage profile from an older version', () => {
      window.localStorage.setItem(
        'notification-storage',
        JSON.stringify({
          state: {
            successEnabled: false,
            errorEnabled: false,
            warningEnabled: false,
            infoEnabled: false
          },
          version: 0
        })
      )

      const { result: actions } = renderHook(() => useToastActions())
      const { result: list } = renderHook(() => useToastList())

      act(() => {
        actions.current.showError(uniqueMessage('legacy-error'))
        actions.current.showWarning(uniqueMessage('legacy-warning'))
      })

      expect(list.current.toasts).toHaveLength(2)
      expect(list.current.toasts.map((toast) => toast.type)).toEqual(
        expect.arrayContaining(['error', 'warning'])
      )
    })
  })
})
