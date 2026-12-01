import { APP_CONSTANTS } from '@shared/constants/appConstants'

import { describe, expect, it } from 'vitest'

describe('APP_CONSTANTS', () => {
  it.each([
    ['GITHUB_RELEASES_URL', /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases/],
    ['GITHUB_REPO_URL', /^https:\/\/github\.com\/[^/]+\/[^/]+$/]
  ])('should have %s as a valid GitHub URL', (key, pattern) => {
    expect(APP_CONSTANTS[key as 'GITHUB_REPO_URL']).toMatch(pattern)
  })

  it('should expose complete, prefixed TOUR_TARGETS', () => {
    expect(APP_CONSTANTS.TOUR_TARGETS).toHaveProperty('TOOL_SWAP')
    expect(APP_CONSTANTS.TOUR_TARGETS).toHaveProperty('TOOL_SETTINGS')
    expect(APP_CONSTANTS.TOUR_TARGETS).toHaveProperty('TOOL_PDF_FOCUS')
    expect(APP_CONSTANTS.TOUR_TARGETS).toHaveProperty('TOOL_AI_FOCUS')

    Object.values(APP_CONSTANTS.TOUR_TARGETS).forEach((value) => {
      expect(value).toMatch(/^tour-target-/)
    })
  })
})
