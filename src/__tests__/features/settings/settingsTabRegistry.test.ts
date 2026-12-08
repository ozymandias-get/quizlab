import { SETTINGS_TAB_COMPONENTS } from '@features/settings/ui/modal/settingsTabComponents'
import { SETTINGS_TABS, toSettingsTabId } from '@features/settings/ui/modal/settingsTabDefinitions'

import { describe, expect, it } from 'vitest'

/**
 * The usage-guide / guided-tour feature was deleted along with its settings
 * tab and its i18n bundles. These two tests are what remains of that removal
 * audit, and both are live invariants rather than tombstones:
 *
 * 1. every tab the sidebar offers must have a component registered to render
 *    it — a mismatch renders an empty modal panel with no error;
 * 2. an unrecognised tab id (including a stale `'tutorial'` preference saved by
 *    an older build) must degrade to "no tab" rather than throwing.
 */
describe('settings tab registry', () => {
  it('maps every registered tab to a component', () => {
    for (const tab of SETTINGS_TABS) {
      expect(SETTINGS_TAB_COMPONENTS[tab.id], `missing component for tab "${tab.id}"`).toBeDefined()
    }
  })

  it.each([
    ['the removed tutorial tab', 'tutorial'],
    ['the removed Sites tab', 'sites'],
    ['the removed Notifications tab', 'notifications'],
    ['an unknown tab id', 'not-a-real-tab'],
    ['an empty string', ''],
    ['undefined', undefined],
    ['the Object constructor', 'constructor'],
    ['the Object toString method', 'toString'],
    ['the Object prototype key', '__proto__']
  ])('treats %s as unknown', (_label, value) => {
    expect(toSettingsTabId(value)).toBeNull()
  })

  it('keeps every valid tab id addressable by its own value', () => {
    for (const tab of SETTINGS_TABS) {
      expect(toSettingsTabId(tab.id)).toBe(tab.id)
    }
  })

  it('offers exactly the five consolidated tabs in order', () => {
    expect(SETTINGS_TABS.map((tab) => tab.id)).toEqual([
      'prompts',
      'models',
      'ai-lifecycle',
      'general',
      'about'
    ])
  })

  it('offers no separate Sites tab', () => {
    expect(SETTINGS_TABS.map((tab) => tab.id)).not.toContain('sites')
  })

  it('offers no Notifications tab', () => {
    expect(SETTINGS_TABS.map((tab) => tab.id)).not.toContain('notifications')
  })

  it('no longer offers Selectors or Session Import as separate tabs', () => {
    const ids = SETTINGS_TABS.map((tab) => tab.id)
    expect(ids).not.toContain('selectors')
    expect(ids).not.toContain('site-sessions')
  })

  it('no longer offers the removed Hub, Appearance, Language or Storage tabs', () => {
    const ids = SETTINGS_TABS.map((tab) => tab.id)
    expect(ids).not.toContain('bottom-bar')
    expect(ids).not.toContain('appearance')
    expect(ids).not.toContain('language')
    expect(ids).not.toContain('storage')
  })

  it.each([
    ['Selectors', 'selectors', 'models'],
    ['Session Import', 'site-sessions', 'models'],
    ['Appearance', 'appearance', 'general'],
    ['Language', 'language', 'general'],
    ['Storage', 'storage', 'about'],
    ['the removed Hub tab', 'bottom-bar', 'general']
  ])('routes %s to its consolidated tab', (_label, legacyId, expectedId) => {
    expect(toSettingsTabId(legacyId)).toBe(expectedId)
  })
})
