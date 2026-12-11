/**
 * Preference keys mirrored between renderer `localStorage` and main-process
 * `app_settings.json`. Kept in `shared/` so both `settingsSync.ts` (renderer)
 * and `appSettingsHandlers.ts` (main) enforce the exact same allowlist.
 */
export const APP_SETTINGS_SYNC_KEYS = [
  // Appearance (zustand persist under `appearance-storage`)
  'appearance-storage',
  // Prompt templates
  'customPrompts',
  'selectedPromptId',
  // Selector / AI lifecycle preferences
  'lastSelectedAI',
  'enabledModels',
  'favoriteAiModels',
  'defaultAiModel',
  'autoSendEnabled',
  'pinnedAiTabs',
  'pinnedAiProjects',
  'quickAiPresets',
  'aiMaxAliveTabs',
  'aiSleepTimeoutMs',
  'aiNeverSleepSites',
  // UI layout + misc
  'leftPanelWidth',
  'appLanguage',
  'app-language-onboarding-done',
  'lastPdfReading'
] as const
