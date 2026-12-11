import type { CSSProperties } from 'react'

/**
 * Shared 3D floating-window frame for the side-by-side PDF and AI panes.
 *
 * Keeps both panels visually lifted off the deeper window canvas with a crisp
 * secondary hairline, a subtle surface step and `--panel-shadow` (ambient drop
 * shadow + top specular rim).
 */
export const WORKSPACE_PANEL_STYLE: CSSProperties = {
  border: '1px solid var(--border-secondary)',
  borderRadius: 'var(--radius-2xl)',
  backgroundColor: 'color-mix(in oklch, var(--background-secondary) 58%, var(--surface))',
  boxShadow: 'var(--panel-shadow)'
}
