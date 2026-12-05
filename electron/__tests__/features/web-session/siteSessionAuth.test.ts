import { describe, expect, it } from 'vitest'

import {
  getSiteSessionAuthMode,
  listVerifiedSiteSessionAuthModes
} from '../../../../shared/constants/siteSessionAuth.js'
import { SITE_SESSION_COOKIE_DOMAINS } from '../../../../shared/constants/siteSessionCookieDomains.js'
import {
  getSiteSessionStorageKeys,
  isAllowedSiteSessionStorageKey
} from '../../../../shared/constants/siteSessionStorage.js'

describe('site session auth modes', () => {
  it('keeps the verified cookie sites on the cookie path', () => {
    expect(getSiteSessionAuthMode('google')).toBe('cookies')
    expect(getSiteSessionAuthMode('chatgpt')).toBe('cookies')
  })

  it('marks DeepSeek as a browser-storage site', () => {
    // DeepSeek keeps its sign-in in localStorage.userToken. A cookie import
    // must not be reported as a verified session for it.
    expect(getSiteSessionAuthMode('deepseek')).toBe('browser_storage')
  })

  it('returns unknown for every site that has not been verified', () => {
    const verified = new Set(Object.keys(listVerifiedSiteSessionAuthModes()))
    for (const siteId of Object.keys(SITE_SESSION_COOKIE_DOMAINS)) {
      if (verified.has(siteId)) continue
      expect(getSiteSessionAuthMode(siteId), siteId).toBe('unknown')
    }
    expect(getSiteSessionAuthMode('custom:wiki')).toBe('unknown')
  })

  it('does not resolve prototype-chain ids to a mode', () => {
    for (const siteId of ['constructor', '__proto__', 'toString', 'valueOf']) {
      expect(getSiteSessionAuthMode(siteId), siteId).toBe('unknown')
    }
  })

  it('allows only the configured storage keys of a site', () => {
    expect(getSiteSessionStorageKeys('deepseek')).toContain('userToken')
    expect(isAllowedSiteSessionStorageKey('deepseek', 'userToken')).toBe(true)
    expect(isAllowedSiteSessionStorageKey('deepseek', 'not-a-key')).toBe(false)
    expect(isAllowedSiteSessionStorageKey('deepseek', ' userToken ')).toBe(false)
    expect(isAllowedSiteSessionStorageKey('chatgpt', 'userToken')).toBe(false)
  })

  it('never allows a prototype key through the storage allowlist', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      expect(isAllowedSiteSessionStorageKey('deepseek', key), key).toBe(false)
    }
  })
})
