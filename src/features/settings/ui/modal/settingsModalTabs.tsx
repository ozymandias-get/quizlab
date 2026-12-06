import {
  SETTINGS_SIDEBAR_GROUP_ORDER,
  SETTINGS_TABS,
  type SettingsSidebarSection,
  type TabDef
} from './settingsTabDefinitions'

export function buildSettingsTabDefs(t: (key: string) => string): TabDef[] {
  return SETTINGS_TABS.map((tab) => ({
    id: tab.id,
    group: tab.group,
    label: t(tab.labelKey),
    description: t(tab.descriptionKey),
    icon: tab.icon,
    accent: tab.accent,
    glow: tab.glow
  }))
}

export function buildSettingsSidebarSections(
  t: (key: string) => string,
  tabDefs: TabDef[] = buildSettingsTabDefs(t)
): SettingsSidebarSection[] {
  return SETTINGS_SIDEBAR_GROUP_ORDER.map((groupId) => ({
    id: groupId,
    label: t(`settings_group_${groupId}`),
    tabs: tabDefs.filter((tab) => tab.group === groupId)
  })).filter((section) => section.tabs.length > 0)
}
