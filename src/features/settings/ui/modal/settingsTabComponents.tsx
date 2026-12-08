import { type ComponentType, lazy, memo } from 'react'

import { useSettings } from '../../hooks/useSettings'
import type { SettingsContext, SettingsTabId } from './settingsTabDefinitions'

const AboutTab = lazy(() => import('../AboutTab'))

const AboutTabWrapper = memo(function AboutTabWrapper() {
  const settings = useSettings()
  return (
    <AboutTab
      appVersion={settings.appVersion}
      updateStatus={settings.updateStatus}
      updateInfo={settings.updateInfo}
      checkForUpdates={settings.checkForUpdates}
      openReleasesPage={settings.openReleasesPage}
    />
  )
})

const GeneralTab = lazy(() => import('../GeneralTab'))
const ModelsTab = lazy(() => import('../ModelsTab'))
const PromptsTab = lazy(() => import('../PromptsTab'))
const AiLifecycleTab = lazy(() => import('../AiLifecycleTab'))

export const SETTINGS_TAB_COMPONENTS: Record<SettingsTabId, ComponentType<SettingsContext>> = {
  prompts: PromptsTab,
  models: ModelsTab,
  'ai-lifecycle': AiLifecycleTab,
  general: GeneralTab,
  about: AboutTabWrapper
}
