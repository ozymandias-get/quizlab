import {
  parseToastOverlayHeight,
  parseToastOverlayIntent,
  parseToastOverlayState
} from '../../../features/toast-overlay/toastOverlayContract.js'
import { describe, expect, it } from 'vitest'

const VALID_STATE = {
  language: 'tr',
  theme: 'dark',
  toasts: [
    {
      id: 'toast-1',
      type: 'error',
      message: 'toast_message',
      title: 'toast_title',
      params: { file: 'a.pdf' },
      actionLabel: 'retry'
    }
  ]
} as const

describe('toast overlay contract', () => {
  it('accepts a well formed snapshot and keeps the presentation fields', () => {
    expect(parseToastOverlayState(VALID_STATE)).toEqual(VALID_STATE)
  })

  it('rejects unknown toast types, duplicate ids and too many rows', () => {
    expect(
      parseToastOverlayState({
        ...VALID_STATE,
        toasts: [{ ...VALID_STATE.toasts[0], type: 'nope' }]
      })
    ).toBeNull()
    expect(
      parseToastOverlayState({
        ...VALID_STATE,
        toasts: [VALID_STATE.toasts[0], { ...VALID_STATE.toasts[0] }]
      })
    ).toBeNull()
    expect(
      parseToastOverlayState({
        ...VALID_STATE,
        toasts: Array.from({ length: 4 }, (_, index) => ({
          ...VALID_STATE.toasts[0],
          id: `toast-${index}`
        }))
      })
    ).toBeNull()
  })

  it('refuses prototype-polluting params and non-string values', () => {
    expect(
      parseToastOverlayState({
        ...VALID_STATE,
        toasts: [
          {
            ...VALID_STATE.toasts[0],
            // A literal `__proto__` key changes the prototype instead of
            // creating an own property, so build the hostile shape explicitly.
            params: JSON.parse('{"__proto__":"x"}') as Record<string, string>
          }
        ]
      })
    ).toBeNull()
    expect(
      parseToastOverlayState({
        ...VALID_STATE,
        toasts: [{ ...VALID_STATE.toasts[0], params: { count: 3 } }]
      })
    ).toBeNull()
  })

  it('normalises the measured height into a bounded integer', () => {
    expect(parseToastOverlayHeight(123.6)).toBe(124)
    expect(parseToastOverlayHeight(-40)).toBe(0)
    expect(parseToastOverlayHeight(Number.POSITIVE_INFINITY)).toBeNull()
    expect(parseToastOverlayHeight('120')).toBeNull()
    expect(parseToastOverlayHeight(99_999)).toBe(4096)
  })

  it('accepts only the two store decisions', () => {
    expect(parseToastOverlayIntent({ id: 'toast-1', decision: 'close' })).toEqual({
      id: 'toast-1',
      decision: 'close'
    })
    expect(parseToastOverlayIntent({ id: 'toast-1', decision: 'action' })).toEqual({
      id: 'toast-1',
      decision: 'action'
    })
    expect(parseToastOverlayIntent({ id: 'toast-1', decision: 'delete' })).toBeNull()
    expect(parseToastOverlayIntent({ decision: 'close' })).toBeNull()
  })

  it('accepts a link intent only with an http(s) URL', () => {
    expect(
      parseToastOverlayIntent({
        id: 'toast-1',
        decision: 'link',
        url: 'https://example.com/a?b=1'
      })
    ).toEqual({ id: 'toast-1', decision: 'link', url: 'https://example.com/a?b=1' })
    expect(
      parseToastOverlayIntent({ id: 'toast-1', decision: 'link', url: 'file:///etc/passwd' })
    ).toBeNull()
    expect(parseToastOverlayIntent({ id: 'toast-1', decision: 'link' })).toBeNull()
  })
})
