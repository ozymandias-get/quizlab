import { useAppearance } from '@app/providers'
import type { ThemeMode } from '@shared/stores/appearanceStore'
import { SettingsSection } from '@shared/ui/components/primitives'

import { ToggleButton, ToggleButtonGroup } from '@heroui/react'
import { Monitor, Moon, Palette, Sun } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'

const THEME_MODES: readonly ThemeMode[] = ['dark', 'light', 'system']

const THEME_ICONS: Record<ThemeMode, typeof Sun> = {
  dark: Moon,
  light: Sun,
  system: Monitor
}

const THEME_LABEL_KEYS: Record<ThemeMode, string> = {
  dark: 'theme_dark',
  light: 'theme_light',
  system: 'theme_system'
}

/**
 * Theme switch. `system` follows the OS; `dark` is the product default and the
 * value new installs start with, so an existing dark-only user sees no change
 * until they pick another mode.
 */
const ThemeModeSettings = memo(function ThemeModeSettings() {
  const { themeMode, setThemeMode } = useAppearance(
    useShallow((s) => ({
      themeMode: s.themeMode,
      setThemeMode: s.setThemeMode
    }))
  )
  const { t } = useTranslation()

  const handleSelectionChange = (keys: 'all' | Set<React.Key>) => {
    if (keys === 'all') return
    const next = [...keys][0]
    if (typeof next === 'string' && (THEME_MODES as readonly string[]).includes(next)) {
      setThemeMode?.(next as ThemeMode)
    }
  }

  return (
    <SettingsSection
      icon={<Palette className="h-4 w-4" />}
      title={t('theme_mode')}
      detail={t('theme_mode_desc')}
    >
      <ToggleButtonGroup
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[themeMode ?? 'dark']}
        onSelectionChange={handleSelectionChange}
        className="w-full"
        size="sm"
      >
        {THEME_MODES.map((mode) => {
          const Icon = THEME_ICONS[mode]
          return (
            <ToggleButton
              key={mode}
              id={mode}
              aria-label={t(THEME_LABEL_KEYS[mode])}
              className="flex-1 justify-center gap-1.5"
            >
              <Icon className="size-3.5" />
              <span className="text-ql-12">{t(THEME_LABEL_KEYS[mode])}</span>
            </ToggleButton>
          )
        })}
      </ToggleButtonGroup>
    </SettingsSection>
  )
})

ThemeModeSettings.displayName = 'ThemeModeSettings'

export default ThemeModeSettings
