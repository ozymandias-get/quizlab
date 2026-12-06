import type { SiteSessionView } from '@shared-core/types/siteSession'

import {
  buildPlatformSessionMap,
  findGoogleSessionView,
  findPlatformSessionView,
  isGoogleSharedSessionView
} from '@features/settings/ui/models/platformSessionMapping'

import { describe, expect, it } from 'vitest'

const GOOGLE_VIEW: SiteSessionView = {
  siteId: 'google',
  labelKey: 'ws_target_google',
  hostname: 'gemini.google.com, aistudio.google.com, drive.google.com, notebook.google.com',
  kind: 'google',
  memberAppIds: ['gemini', 'aistudio', 'gdrive', 'notebooklm'],
  enabled: true,
  status: 'imported_unverified',
  importedAt: null,
  lastError: null
}

const CHATGPT_VIEW: SiteSessionView = {
  siteId: 'chatgpt',
  labelKey: 'ws_target_chatgpt',
  hostname: 'chatgpt.com',
  kind: 'builtin',
  memberAppIds: ['chatgpt'],
  enabled: false,
  status: 'signed_out',
  importedAt: null,
  lastError: null
}

describe('platform session mapping', () => {
  it('maps built-in platforms by the member ids the service sends', () => {
    expect(findPlatformSessionView('chatgpt', [GOOGLE_VIEW, CHATGPT_VIEW])).toBe(CHATGPT_VIEW)
  })

  it('maps every Google app to the one shared row', () => {
    for (const appId of ['gemini', 'aistudio', 'gdrive', 'notebooklm']) {
      expect(findPlatformSessionView(appId, [GOOGLE_VIEW, CHATGPT_VIEW])).toBe(GOOGLE_VIEW)
    }
  })

  it('exposes the Google row exactly once', () => {
    const map = buildPlatformSessionMap([GOOGLE_VIEW, CHATGPT_VIEW])
    expect(map.get('gemini')).toBe(GOOGLE_VIEW)
    expect(map.get('gdrive')).toBe(GOOGLE_VIEW)
    expect(findGoogleSessionView([GOOGLE_VIEW, CHATGPT_VIEW])).toBe(GOOGLE_VIEW)
    expect(isGoogleSharedSessionView(GOOGLE_VIEW)).toBe(true)
  })

  it('returns no view for a custom platform instead of guessing one', () => {
    expect(findPlatformSessionView('custom-ai', [GOOGLE_VIEW, CHATGPT_VIEW])).toBeNull()
    expect(isGoogleSharedSessionView(null)).toBe(false)
  })
})
