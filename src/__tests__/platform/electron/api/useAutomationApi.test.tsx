/**
 * Tests for src/platform/electron/api/useAutomationApi.ts
 *
 * Covers script generation mutations for automation.
 */
import { createQueryClientWrapper, electronApiMockFactory } from '../electronApiMock'

import {
  useGenerateAutoSendScript,
  useGenerateFocusScript
} from '@platform/electron/api/useAutomationApi'

import { getElectronApi } from '@shared/lib/electronApi'

import { renderHook } from '@testing-library/react'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/lib/electronApi', () => electronApiMockFactory())

describe('useAutomationApi', () => {
  let wrapper: React.FC<{ children: React.ReactNode }>
  let mockAutomation: any

  beforeEach(() => {
    vi.restoreAllMocks()

    wrapper = createQueryClientWrapper().wrapper

    mockAutomation = {
      generateFocusScript: vi.fn().mockResolvedValue('console.log("focus")'),
      generateAutoSendScript: vi.fn().mockResolvedValue('console.log("autoSend")')
    }

    vi.mocked(getElectronApi).mockReturnValue({
      automation: mockAutomation
    } as any)
  })

  const mockConfig = {
    inputFingerprint: { tag: 'textarea', localPath: ['body'] },
    buttonFingerprint: { tag: 'button', text: 'Send' }
  }

  it('useGenerateAutoSendScript generates auto-send script with text and optional params', async () => {
    const { result } = renderHook(() => useGenerateAutoSendScript(), { wrapper })
    const params = {
      config: mockConfig as any,
      text: 'Hello',
      submit: true,
      append: true
    }
    const script = await result.current.mutateAsync(params)
    expect(mockAutomation.generateAutoSendScript).toHaveBeenCalledWith(
      mockConfig,
      'Hello',
      true,
      true
    )
    expect(script).toBe('console.log("autoSend")')

    mockAutomation.generateAutoSendScript.mockClear()
    const minimal = {
      config: mockConfig as any,
      text: 'Hi',
      submit: false
    }
    await result.current.mutateAsync(minimal as any)
    // append === true evaluates to false when append is undefined
    expect(mockAutomation.generateAutoSendScript).toHaveBeenCalledWith(
      mockConfig,
      'Hi',
      false,
      false
    )
  })

  it('returns null when Electron API returns null', async () => {
    mockAutomation.generateFocusScript.mockResolvedValueOnce(null)
    const { result } = renderHook(() => useGenerateFocusScript(), { wrapper })
    const script = await result.current.mutateAsync(mockConfig as any)
    expect(script).toBeNull()
  })
})
