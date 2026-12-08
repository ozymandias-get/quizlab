import { ToggleButton, ToggleButtonGroup } from '@heroui/react'
import type { LucideIcon } from 'lucide-react'
import { type Key, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

interface AppearanceModeToggleGroupProps<Mode extends string> {
  modes: readonly Mode[]
  icons: Record<Mode, LucideIcon>
  labelKeys: Record<Mode, string>
  selectedMode: Mode
  onModeChange: (mode: Mode) => void
}

/**
 * Single-select icon+label toggle row shared by the theme and panel-layout
 * settings, so both validate the pressed key against their mode list the
 * same way instead of keeping two copies of the selection handler.
 */
export function AppearanceModeToggleGroup<Mode extends string>({
  modes,
  icons,
  labelKeys,
  selectedMode,
  onModeChange
}: AppearanceModeToggleGroupProps<Mode>) {
  const { t } = useTranslation()

  const handleSelectionChange = useCallback(
    (keys: 'all' | Set<Key>) => {
      if (keys === 'all') return
      const next = [...keys][0]
      if (typeof next === 'string' && (modes as readonly string[]).includes(next)) {
        onModeChange(next as Mode)
      }
    },
    [modes, onModeChange]
  )

  return (
    <ToggleButtonGroup
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[selectedMode]}
      onSelectionChange={handleSelectionChange}
      className="w-full"
      size="sm"
    >
      {modes.map((mode) => {
        const Icon: LucideIcon = icons[mode]
        const labelKey: string = labelKeys[mode]
        return (
          <ToggleButton
            key={mode}
            id={mode}
            aria-label={t(labelKey)}
            className="flex-1 justify-center gap-1.5"
          >
            <Icon className="size-3.5" />
            <span className="text-ql-12">{t(labelKey)}</span>
          </ToggleButton>
        )
      })}
    </ToggleButtonGroup>
  )
}
