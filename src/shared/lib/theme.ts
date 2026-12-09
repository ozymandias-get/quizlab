import { resolveThemeMode, type ThemeMode } from '@shared/stores/appearanceStore'

/**
 * Applies the product theme to <html>.
 *
 * HeroUI switches on the `dark` / `light` class (and mirrors it through
 * `data-theme` for tooling). Doing this outside React keeps the theme stable
 * across the bootstrap phase and avoids a flash when a persisted light preference
 * is restored before the first render.
 */
export function applyThemeMode(mode: ThemeMode): void {
  if (typeof document === 'undefined') return
  const resolved = resolveThemeMode(mode)
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.classList.toggle('light', resolved === 'light')
  root.dataset.theme = resolved
}

/**
 * Subscribes to OS colour-scheme changes. Returns an unsubscribe function.
 * Only meaningful while the user picked `system`; callers re-read the mode.
 */
export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia('(prefers-color-scheme: light)')
  const handleSystemThemeChange = () => onChange()
  query.addEventListener('change', handleSystemThemeChange)
  return () => query.removeEventListener('change', handleSystemThemeChange)
}
