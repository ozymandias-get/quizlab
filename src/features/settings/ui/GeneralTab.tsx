import { useAppearance } from '@app/providers'
import { SettingsTabIcon, SettingsTabIntro } from '@shared/ui/components/primitives'

import { Settings } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'

import PanelLayoutSettings from './appearance/PanelLayoutSettings'
import SelectionColorSettings from './appearance/SelectionColorSettings'
import ThemeModeSettings from './appearance/ThemeModeSettings'
import LanguageSettings from './general/LanguageSettings'

const GENERAL_ICON = (
  <SettingsTabIcon>
    <Settings className="h-5 w-5" />
  </SettingsTabIcon>
)

/**
 * The single preferences screen: appearance, panel layout, selection colour
 * and language. Each block still owns its own store subscription, so merging
 * the former Appearance and Language tabs did not move any persistence here.
 */
const GeneralTab = memo(() => {
  const { selectionColor, setSelectionColor } = useAppearance(
    useShallow((s) => ({
      selectionColor: s.selectionColor,
      setSelectionColor: s.setSelectionColor
    }))
  )

  const { t } = useTranslation()

  return (
    <div className="space-y-4">
      <SettingsTabIntro icon={GENERAL_ICON} description={t('general_description')} />

      <div className="space-y-4">
        <ThemeModeSettings />

        <PanelLayoutSettings />

        <SelectionColorSettings
          selectionColor={selectionColor}
          setSelectionColor={setSelectionColor}
          t={t}
        />

        <LanguageSettings />
      </div>
    </div>
  )
})

GeneralTab.displayName = 'GeneralTab'

export default GeneralTab
