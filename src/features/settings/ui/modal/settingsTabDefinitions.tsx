import type { LucideIcon } from 'lucide-react'
import {
  Activity,
  Bot,
  HardDrive,
  Info,
  Languages,
  Palette,
  PanelBottom,
  WandSparkles
} from 'lucide-react'

export const SETTINGS_SIDEBAR_GROUP_ORDER = [
  'workspace',
  'integration',
  'preferences',
  'app'
] as const

type SettingsTabGroup = (typeof SETTINGS_SIDEBAR_GROUP_ORDER)[number]

interface SettingsTabMeta {
  id: string
  group: SettingsTabGroup
  labelKey: string
  descriptionKey: string
  icon: LucideIcon
  accent: string
  glow: string
}

export const SETTINGS_TABS = [
  {
    id: 'prompts',
    group: 'workspace',
    labelKey: 'prompts',
    descriptionKey: 'prompts_description',
    icon: WandSparkles,
    accent: 'from-amber-300/28 via-orange-200/12 to-transparent',
    glow: '#f59e0b'
  },
  {
    id: 'models',
    group: 'workspace',
    labelKey: 'ai_platforms',
    descriptionKey: 'ai_platforms_description',
    icon: Bot,
    accent: 'from-sky-300/28 via-cyan-200/12 to-transparent',
    glow: '#38bdf8'
  },
  {
    id: 'ai-lifecycle',
    group: 'workspace',
    labelKey: 'ai_lifecycle',
    descriptionKey: 'ai_lifecycle_description',
    icon: Activity,
    accent: 'from-violet-300/28 via-purple-200/12 to-transparent',
    glow: '#8b5cf6'
  },
  {
    id: 'appearance',
    group: 'preferences',
    labelKey: 'appearance',
    descriptionKey: 'appearance_description',
    icon: Palette,
    accent: 'from-rose-300/28 via-red-200/10 to-transparent',
    glow: '#fb7185'
  },
  {
    id: 'bottom-bar',
    group: 'preferences',
    labelKey: 'bottom_bar',
    descriptionKey: 'bottom_bar_description',
    icon: PanelBottom,
    accent: 'from-sky-300/28 via-cyan-200/12 to-transparent',
    glow: '#38bdf8'
  },
  {
    id: 'language',
    group: 'preferences',
    labelKey: 'language',
    descriptionKey: 'language_description',
    icon: Languages,
    accent: 'from-lime-300/24 via-emerald-200/10 to-transparent',
    glow: '#84cc16'
  },
  {
    id: 'about',
    group: 'app',
    labelKey: 'about',
    descriptionKey: 'configure_settings',
    icon: Info,
    accent: 'from-foreground/20 via-border to-transparent',
    glow: '#94a3b8'
  },
  {
    id: 'storage',
    group: 'app',
    labelKey: 'storage',
    descriptionKey: 'storage_description',
    icon: HardDrive,
    accent: 'from-cyan-300/28 via-teal-200/12 to-transparent',
    glow: '#22d3ee'
  }
] as const satisfies readonly SettingsTabMeta[]

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id']

export interface SettingsContext {
  onClose: () => void
  setActiveTab?: (id: string) => void
}

export interface TabDef {
  id: SettingsTabId
  group: SettingsTabGroup
  label: string
  description: string
  icon: (typeof SETTINGS_TABS)[number]['icon']
  accent: string
  glow: string
}

export interface SettingsSidebarSection {
  id: SettingsTabGroup
  label: string
  tabs: TabDef[]
}

export const SETTINGS_MODAL_MAIN_PANEL_ID = 'settings-modal-main-panel'

/**
 * Tab ids that used to be separate screens.
 *
 * Selectors and session import now live inside AI Platforms. A persisted id or
 * an external deep link from an older build still has to land somewhere useful
 * instead of opening an empty panel.
 */
const LEGACY_SETTINGS_TAB_IDS: Readonly<Record<string, SettingsTabId>> = {
  selectors: 'models',
  'site-sessions': 'models'
}

export function toSettingsTabId(value?: string): SettingsTabId | null {
  if (!value) return null
  const matchedTab = SETTINGS_TABS.find((tab) => tab.id === value)
  if (matchedTab) return matchedTab.id
  // `in` and plain indexing would also answer for Object.prototype keys
  // (`constructor`, `toString`, `__proto__`). A persisted value is untrusted,
  // so only an own key may map to a tab.
  return Object.hasOwn(LEGACY_SETTINGS_TAB_IDS, value) ? LEGACY_SETTINGS_TAB_IDS[value] : null
}
