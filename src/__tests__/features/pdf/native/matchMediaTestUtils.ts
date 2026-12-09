import { vi } from 'vitest'

/**
 * Stubs `window.matchMedia` with the full `MediaQueryList` shape (jsdom has
 * none). `matches` is either a constant answer or a per-query predicate.
 * Returns the spy so suites can `mockRestore()` it themselves.
 */
export function stubMatchMedia(matches: boolean | ((query: string) => boolean)) {
  const resolve = typeof matches === 'function' ? matches : () => matches
  return vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: resolve(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }) as unknown as MediaQueryList
  )
}
