/**
 * Shared `vi.mock('react-i18next', …)` factories for suites that only need
 * translation keys echoed back (identity `t`), which is most component
 * suites. Suites needing real translations, specific keys, or a `t` mock
 * they assert on keep their own inline mock.
 *
 * Usage — the import MUST come first in the test file, before any import
 * that (transitively) loads the mocked module:
 *
 * ```ts
 * import { reactI18nextMockFactory } from '../reactI18nextMock'
 *
 * vi.mock('react-i18next', () => reactI18nextMockFactory())
 * ```
 *
 * `vi.mock` registration is hoisted above the imports, so passing the
 * factory itself would fail with a TDZ ReferenceError; the lazy call
 * inside the factory body runs only after this module has been evaluated.
 * Moving the import below the subject-under-test import resurfaces that
 * error — the suite fails loudly rather than silently, but keep the order.
 * (Same constraint as `platform/electron/electronApiMock.ts`.)
 */
export function reactI18nextMockFactory(options?: { includeI18n?: boolean }) {
  return {
    useTranslation: () => ({
      t: (key: string) => key,
      ...(options?.includeI18n === false ? {} : { i18n: { language: 'en' } })
    })
  }
}

/**
 * Identity `t` that also surfaces interpolation params, for suites whose
 * assertions read the param values back out of the rendered text.
 */
export function reactI18nextParamsMockFactory() {
  return {
    useTranslation: () => ({
      t: (key: string, params?: Record<string, string>) =>
        params ? `${key} ${Object.values(params).join(' ')}` : key
    })
  }
}
