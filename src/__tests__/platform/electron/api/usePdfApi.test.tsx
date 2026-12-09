import { electronApiMockFactory } from '../electronApiMock'

import type { ElectronApi } from '@shared-core/types/ipcContract'

import { getDroppedFilePath } from '@platform/electron/api/usePdfApi'

import { getElectronApi } from '@shared/lib/electronApi'

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/lib/electronApi', () => electronApiMockFactory())

vi.mock('@shared/stores/toastStore', () => ({
  useToastActions: () => ({
    showError: vi.fn()
  })
}))

type DroppedFile = File & { path?: string }

function droppedFile(legacyPath?: string): DroppedFile {
  const file = new File(['pdf'], 'dropped.pdf', { type: 'application/pdf' }) as DroppedFile
  if (legacyPath !== undefined) file.path = legacyPath
  return file
}

describe('getDroppedFilePath', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('prefers the bridge-resolved path over the legacy File.path', () => {
    const getPathForFile = vi.fn(() => '/bridge/dropped.pdf')
    vi.mocked(getElectronApi).mockReturnValue({ getPathForFile } as unknown as ElectronApi)

    const file = droppedFile('/legacy/dropped.pdf')
    expect(getDroppedFilePath(file)).toBe('/bridge/dropped.pdf')
    expect(getPathForFile).toHaveBeenCalledWith(file)
  })

  it('falls back to File.path when the bridge returns nothing', () => {
    vi.mocked(getElectronApi).mockReturnValue({
      getPathForFile: () => undefined
    } as unknown as ElectronApi)

    expect(getDroppedFilePath(droppedFile('/legacy/dropped.pdf'))).toBe('/legacy/dropped.pdf')
  })

  it('falls back to File.path when the bridge has no getPathForFile', () => {
    vi.mocked(getElectronApi).mockReturnValue({} as unknown as ElectronApi)

    expect(getDroppedFilePath(droppedFile('/legacy/dropped.pdf'))).toBe('/legacy/dropped.pdf')
  })

  it('returns an empty string when neither bridge nor legacy path exists', () => {
    vi.mocked(getElectronApi).mockReturnValue(undefined as unknown as ElectronApi)

    expect(getDroppedFilePath(droppedFile())).toBe('')
  })
})
