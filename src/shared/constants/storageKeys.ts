export const STORAGE_KEYS = {
  LEFT_PANEL_WIDTH: 'leftPanelWidth',
  LAST_SELECTED_AI: 'lastSelectedAI',
  AUTO_SEND_ENABLED: 'autoSendEnabled',
  ENABLED_MODELS: 'enabledModels',
  FAVORITE_AI_MODELS: 'favoriteAiModels',
  DEFAULT_AI_MODEL: 'defaultAiModel',
  // Legacy key name: this used to hold only pinned tabs. It now stores every
  // open AI tab in strip order so a drag-reordered strip survives a restart.
  AI_TABS: 'pinnedAiTabs',
  APP_LANGUAGE: 'appLanguage',
  APP_LANGUAGE_ONBOARDING_DONE: 'app-language-onboarding-done',
  CUSTOM_PROMPTS: 'customPrompts',
  SELECTED_PROMPT_ID: 'selectedPromptId',
  LAST_PDF_READING: 'lastPdfReading',
  AI_MAX_ALIVE_TABS: 'aiMaxAliveTabs',
  AI_SLEEP_TIMEOUT_MS: 'aiSleepTimeoutMs',
  AI_NEVER_SLEEP_SITES: 'aiNeverSleepSites',
  RECENT_AI_WORK: 'recentAiWork',
  PINNED_AI_PROJECTS: 'pinnedAiProjects',
  TEXT_INPUT_MODE: 'textInputMode',
  TYPING_SPEED: 'typingSpeed',
  QUICK_AI_PRESETS: 'quickAiPresets',
  /** API chat transcripts; read/written by the AI store, not a `useLocalStorage` preference. */
  API_CHAT_SESSIONS: 'quizlab_api_chat_sessions_v2'
} as const
