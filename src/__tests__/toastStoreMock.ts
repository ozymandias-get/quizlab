import { vi } from 'vitest'

/**
 * Shared `vi.mock('@shared/stores/toastStore', …)` factory for suites that
 * only need to observe `showSuccess` / `showError` / `showWarning` calls.
 *
 * The spies live here (module level) so suites drive the same
 * instances the factory hands out:
 *
 * ```ts
 * import {
 *   showErrorMock,
 *   showSuccessMock,
 *   showWarningMock,
 *   toastStoreMockFactory
 * } from '../toastStoreMock'
 *
 * vi.mock('@shared/stores/toastStore', () => toastStoreMockFactory())
 * ```
 *
 * The import MUST come first in the test file, before any import that
 * (transitively) loads the mocked store — `vi.mock` registration is
 * hoisted above the imports, and the lazy call inside the factory body
 * is what keeps this from a TDZ ReferenceError (see
 * `reactI18nextMock.ts`). Vitest isolates test files, so the shared
 * spies are never shared across suites; reset them in `beforeEach` as
 * the suites already do.
 */
export const showSuccessMock = vi.fn()
export const showErrorMock = vi.fn()
export const showWarningMock = vi.fn()

export function toastStoreMockFactory() {
  return {
    useToastActions: () => ({
      showSuccess: showSuccessMock,
      showError: showErrorMock,
      showWarning: showWarningMock
    })
  }
}
