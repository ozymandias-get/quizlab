import { cn } from '@shared/lib/uiUtils'
import { WithTooltip } from '@shared/ui/components/primitives'

import { memo } from 'react'

interface SettingsNavItemProps {
  label: string
  icon: React.ElementType
  /** Tab this row switches to; paired with a stable `onSelect` keeps memo effective. */
  tabId: string
  isActive: boolean
  onSelect: (tabId: string) => void
  /** Icon-only rail used when the settings window is too narrow. */
  compact?: boolean
}

const SettingsNavItem = memo(function SettingsNavItem({
  label,
  icon: Icon,
  tabId,
  isActive,
  onSelect,
  compact = false
}: SettingsNavItemProps) {
  const item = (
    <button
      type="button"
      aria-current={isActive ? 'page' : undefined}
      onClick={() => onSelect(tabId)}
      className={`group focus-visible:ring-focus motion-normal ease-standard relative flex min-h-9 w-full items-center rounded-lg border border-transparent py-2 text-left transition-colors outline-none focus-visible:ring-2 ${
        compact ? 'justify-center px-0' : 'gap-2.5 px-3'
      } ${
        isActive
          ? 'bg-default text-foreground'
          : 'text-muted hover:text-foreground hover:bg-surface-secondary'
      }`}
    >
      {isActive && (
        <span
          aria-hidden
          style={{ backgroundColor: 'var(--selection-color-source, var(--focus))' }}
          className="bg-focus pointer-events-none absolute inset-y-1.5 left-0 w-0.5 rounded-full"
        />
      )}
      {/* One icon contract for the whole rail: same 18px box, same 1.75
          stroke. The active glyph takes the user's selection colour — the same
          source as the tab-intro chip and the sliders — while the fill and
          label weight stay quiet. */}
      <div
        className="flex size-[18px] shrink-0 items-center justify-center rounded-md transition-colors"
        style={isActive ? { color: 'var(--selection-color-source, var(--accent))' } : undefined}
      >
        <Icon
          strokeWidth={1.75}
          className={cn(
            'size-[18px] transition-colors',
            isActive ? '' : 'text-muted group-hover:text-foreground'
          )}
        />
      </div>
      <span
        className={
          compact
            ? 'sr-only'
            : `motion-normal tracking-ql-label text-ql-12 min-w-0 truncate transition-colors ${
                isActive
                  ? 'text-foreground font-semibold'
                  : 'text-muted group-hover:text-foreground font-medium'
              }`
        }
      >
        {label}
      </span>
    </button>
  )

  // The expanded rail truncates long localised labels, so the bubble is the
  // only way to read one that does not fit; the compact rail has no visible
  // label at all. Both therefore keep the tooltip.
  return <WithTooltip label={label}>{item}</WithTooltip>
})

export default SettingsNavItem
