import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { createElement, type ReactNode } from 'react'
import { vi } from 'vitest'

/**
 * Shared `vi.mock('@shared/lib/electronApi', …)` factory for the platform
 * API hook tests.
 *
 * Every suite under `platform/electron/` replaces the bridge with bare
 * `vi.fn()`s and then drives `getElectronApi` per test via
 * `vi.mocked(getElectronApi).mockReturnValue(…)`; `hasElectronApi` is pinned
 * to `true` because these suites exercise the Electron-present paths.
 * Each call builds fresh mocks, so suites never share call history.
 *
 * Usage — the import MUST come first in the test file, before any import
 * that (transitively) loads the mocked module:
 *
 * ```ts
 * import { electronApiMockFactory } from '../electronApiMock'
 *
 * vi.mock('@shared/lib/electronApi', () => electronApiMockFactory())
 * ```
 *
 * `vi.mock` registration is hoisted above the imports, so passing the
 * factory itself (`vi.mock(spec, electronApiMockFactory)`) fails with a
 * TDZ ReferenceError; the lazy call inside the factory body runs only
 * after this module has been evaluated. Moving the import below the
 * subject-under-test import resurfaces that error — the suite fails
 * loudly rather than silently, but keep the order.
 */
export function electronApiMockFactory() {
  return {
    getElectronApi: vi.fn(),
    hasElectronApi: vi.fn().mockReturnValue(true)
  }
}

/**
 * The no-retry `QueryClient` + provider wrapper every platform API suite
 * builds in its `beforeEach`. Suites keep their own `let queryClient` /
 * `let wrapper` declarations and assign from here, next to their usual
 * mock resets:
 *
 * ```ts
 * beforeEach(() => {
 *   vi.restoreAllMocks()
 *   ;({ queryClient, wrapper } = createQueryClientWrapper())
 * })
 * ```
 */
export function createQueryClientWrapper(): {
  queryClient: QueryClient
  wrapper: React.FC<{ children: ReactNode }>
} {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  })
  const wrapper: React.FC<{ children: ReactNode }> = ({ children }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
  return { queryClient, wrapper }
}
