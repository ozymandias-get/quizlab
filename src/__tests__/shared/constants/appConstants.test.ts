import { APP_CONSTANTS } from '@shared/constants/appConstants'

import { describe, expect, it } from 'vitest'

describe('APP_CONSTANTS', () => {
  it.each([
    ['GITHUB_RELEASES_URL', /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases/],
    ['GITHUB_REPO_URL', /^https:\/\/github\.com\/[^/]+\/[^/]+$/]
  ])('should have %s as a valid GitHub URL', (key, pattern) => {
    expect(APP_CONSTANTS[key as 'GITHUB_REPO_URL']).toMatch(pattern)
  })
})
