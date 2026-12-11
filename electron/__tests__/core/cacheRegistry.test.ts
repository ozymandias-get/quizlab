/**
 * Tests for electron/core/cacheRegistry.ts
 *
 * Covers cache rule generation, partition activity tracking,
 * protected file/path detection, and symlink safety checks.
 * All electron and AI-registry dependencies are mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetPath = vi.fn().mockReturnValue('/mock/user-data')

vi.mock('electron', () => ({
  app: {
    getPath: (...args: any[]) => mockGetPath(...args)
  }
}))

vi.mock('@electron/app/constants', () => ({
  APP_CONFIG: {
    PARTITIONS: {
      AI: 'persist:ai_session',
      PDF: 'persist:pdf_viewer'
    },
    CLEANUP: {
      SAFE_CACHE_DIRS: ['Cache', 'Code Cache', 'GPUCache'],
      TEMP_FILE_TTL_MS: 3600000,
      CACHE_FILE_TTL_MS: 604800000 // 7 days
    }
  }
}))

vi.mock('@electron/features/ai/aiManager', () => ({
  AI_REGISTRY: {
    gemini: { partition: 'persist:gemini' },
    chatgpt: { partition: 'persist:chatgpt' },
    google: { partition: 'persist:gemini_web_profile' }
  },
  INACTIVE_PLATFORMS: {
    old_platform: { partition: 'persist:old_platform' }
  }
}))

// Import after mocks are set up
const { getCacheRules, isManagedCachePartition, isProtectedPath, isSymlinkSafe } =
  await import('@electron/core/cacheRegistry')

beforeEach(() => {
  vi.clearAllMocks()
})

describe('cacheRegistry', () => {
  describe('getCacheRules', () => {
    it('returns base rules for root cache dirs', () => {
      const rules = getCacheRules()
      // Should include Cache, Code Cache, GPUCache
      const baseRules = rules.filter((r) => !r.relativePath.includes('Partitions'))
      expect(baseRules.length).toBeGreaterThanOrEqual(3)
      expect(baseRules.some((r) => r.relativePath === 'Cache')).toBe(true)
      expect(baseRules.some((r) => r.relativePath === 'Code Cache')).toBe(true)
      expect(baseRules.some((r) => r.relativePath === 'GPUCache')).toBe(true)
    })

    it('returns partition rules for AI partitions', () => {
      const rules = getCacheRules()
      const partitionRules = rules.filter((r) => r.relativePath.includes('Partitions'))
      // Should have rules for ai_session, gemini, chatgpt, old_platform
      expect(partitionRules.length).toBeGreaterThanOrEqual(4 * 3) // 4 partitions × 3 dirs
    })

    it('does not expose the shared Google session as one platform cache', () => {
      expect(isManagedCachePartition('persist:chatgpt')).toBe(true)
      expect(isManagedCachePartition('persist:ai_session')).toBe(true)
      expect(isManagedCachePartition('persist:gemini_web_profile')).toBe(false)
      expect(isManagedCachePartition('persist:pdf_viewer')).toBe(false)
    })
  })

  describe('protected files and dirs', () => {
    it.each([
      'window-state.json',
      'pdf-allowlist.json',
      // The files that hold state a cache sweep must never be able to delete:
      // the Magic Selector's saved selectors, the AI provider config, the
      // legacy API chat config (kept so old encrypted keys are not destroyed),
      // the per-site import switches and the legacy file they are migrated from.
      'ai_custom_selectors.json',
      'ai_custom_platforms.json',
      'api_chat_config.json',
      'site-sessions.json',
      'gemini-web-session.json'
    ])('protects %s', (file) => {
      expect(isProtectedPath(`/mock/user-data/${file}`, '/mock/user-data')).toBe(true)
    })

    it('protects gemini-web-profile directory', () => {
      expect(
        isProtectedPath('/mock/user-data/gemini-web-profile/cookies.db', '/mock/user-data')
      ).toBe(true)
    })
  })

  describe('isProtectedPath', () => {
    const userDataPath = '/mock/user-data'

    it('returns true for Partitions storage subdirectories', () => {
      // The storage subdirectory (parent of the actual file) must be a protected type
      expect(
        isProtectedPath(
          '/mock/user-data/Partitions/gemini/Local Storage/https_test.com',
          userDataPath
        )
      ).toBe(true)
      expect(
        isProtectedPath('/mock/user-data/Partitions/gemini/IndexedDB/https_test.com', userDataPath)
      ).toBe(true)
      expect(
        isProtectedPath(
          '/mock/user-data/Partitions/gemini/Session Storage/https_test.com',
          userDataPath
        )
      ).toBe(true)
      expect(isProtectedPath('/mock/user-data/Partitions/gemini/Local Storage', userDataPath)).toBe(
        true
      )
      expect(
        isProtectedPath(
          '/mock/user-data/Partitions/gemini/Local Storage/leveldb/000003.log',
          userDataPath
        )
      ).toBe(true)
    })

    it('returns false for regular cache files outside protected paths', () => {
      expect(isProtectedPath('/mock/user-data/Cache/some-file', userDataPath)).toBe(false)
    })

    it('returns true for paths outside userData', () => {
      expect(isProtectedPath('/etc/passwd', userDataPath)).toBe(true)
    })

    it('returns true when path is equal to userData', () => {
      expect(isProtectedPath('/mock/user-data', userDataPath)).toBe(true)
    })
  })

  describe('isSymlinkSafe', () => {
    it('returns true for paths inside userData', () => {
      mockGetPath.mockReturnValue('/mock/user-data')
      expect(isSymlinkSafe('/mock/user-data/Cache/file')).toBe(true)
    })

    it('returns false for paths outside userData', () => {
      mockGetPath.mockReturnValue('/mock/user-data')
      expect(isSymlinkSafe('/etc/passwd')).toBe(false)
      expect(isSymlinkSafe('/mock/user-data-evil/Cache/file')).toBe(false)
    })
  })
})
