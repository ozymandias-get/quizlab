import { useAppearance } from '@app/providers'
import { THEME_MODES, type ThemeMode } from '@shared/stores/appearanceStore'
import { SettingsSection } from '@shared/ui/components/primitives'

import { Monitor, Moon, Palette, Sun } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'

import { AppearanceModeToggleGroup } from './AppearanceModeToggleGroup'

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

  return (
    <SettingsSection
      icon={<Palette className="h-4 w-4" />}
      title={t('theme_mode')}
      detail={t('theme_mode_desc')}
    >
      <AppearanceModeToggleGroup
        modes={THEME_MODES}
        icons={THEME_ICONS}
        labelKeys={THEME_LABEL_KEYS}
        selectedMode={themeMode ?? 'dark'}
        onModeChange={(mode) => setThemeMode?.(mode)}
      />
    </SettingsSection>
  )
})

ThemeModeSettings.displayName = 'ThemeModeSettings'

export default ThemeModeSettings
