import { memo, type ReactNode } from 'react'

interface SettingsTabIconProps {
  children: ReactNode
  className?: string
}

/**
 * Canonical icon chip for a settings tab intro. The tile is tinted with the
 * user's selection colour so personalisation reaches the settings modal without
 * a per-tab colour decision.
 */
function SettingsTabIcon({ children, className = '' }: SettingsTabIconProps) {
  return (
    <span
      aria-hidden
      className={`flex size-10 shrink-0 items-center justify-center rounded-xl border ${className}`}
      style={{
        color: 'var(--selection-color-source, var(--accent))',
        backgroundColor:
          'color-mix(in srgb, var(--selection-color-source, var(--accent)) 12%, transparent)',
        borderColor:
          'color-mix(in srgb, var(--selection-color-source, var(--accent)) 24%, transparent)'
      }}
    >
      {children}
    </span>
  )
}

export default memo(SettingsTabIcon)
