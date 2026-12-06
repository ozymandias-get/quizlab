import { usePdfSelection } from '@features/pdf/hooks/usePdfSelection'
import { resetPdfTabStore } from '@features/pdf/store/usePdfTabStore'
import { resetReadingProgressStore } from '@features/pdf/hooks/useReadingProgressPersistence'

import { STORAGE_KEYS } from '@shared/constants/storageKeys'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockShowError = vi.fn()
const mockShowSuccess = vi.fn()
vi.mock('@shared/stores/toastStore', () => ({
  useToastStore: {
    getState: () => ({ addToast: vi.fn(() => 'toast-id') })
  },
  useToastActions: () => ({
    showError: mockShowError,
    showSuccess: mockShowSuccess
  })
}))

const mockT = vi.fn((key: string) => key)
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockT, i18n: { language: 'en' } })
}))

const mockSelectPdfMutate = vi.fn()
const mockRegisterPdfPathMutate = vi.fn()

vi.mock('@platform/electron/api/usePdfApi', () => ({
  useSelectPdf: () => ({
    mutateAsync: mockSelectPdfMutate
  }),
  useRegisterPdfPath: () => ({
    mutateAsync: mockRegisterPdfPathMutate
  }),
  // The test fixtures model the legacy `File.path`; production resolves it
  // through the preload bridge.
  getDroppedFilePath: (file: File & { path?: string }) => file.path ?? ''
}))

const localStorageMock = (function () {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value.toString()
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      store = {}
    })
  }
})()
vi.stubGlobal('localStorage', localStorageMock)

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('usePdfSelection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorageMock.clear()
    // The PDF state is now backed by zustand singleton stores. Reset them
    // so each test starts from a clean slate.
    resetPdfTabStore()
    resetReadingProgressStore()
  })

  it('should select PDF successfully', async () => {
    const mockPdfFile = { name: 'test.pdf', path: '/path/to/test.pdf' }
    mockSelectPdfMutate.mockResolvedValue(mockPdfFile)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handleSelectPdf()
    })

    await waitFor(() => {
      expect(result.current.pdfFile).toEqual(mockPdfFile)
    })

    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      STORAGE_KEYS.LAST_PDF_READING,
      expect.stringContaining('test.pdf')
    )
  })

  it('should handle PDF selection failure', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    mockSelectPdfMutate.mockRejectedValue(new Error('Selection cancelled'))
    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handleSelectPdf()
    })

    expect(result.current.pdfFile).toBeNull()
    // A rejected select is a load failure, not a silent no-op.
    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('error_pdf_load'))
    errorSpy.mockRestore()
  })

  it('tells the user when a dropped PDF has no resolvable path', async () => {
    const mockFile = { name: 'dropped.pdf', type: 'application/pdf' }
    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handlePdfDrop(mockFile as unknown as File)
    })

    expect(mockRegisterPdfPathMutate).not.toHaveBeenCalled()
    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith('error_pdf_load'))
  })

  it('reports a moved file only for a not_found resume error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const storedData = JSON.stringify([
      { name: 'moved.pdf', path: '/moved/path.pdf', page: 1, totalPages: 0 }
    ])
    localStorageMock.setItem(STORAGE_KEYS.LAST_PDF_READING, storedData)
    resetReadingProgressStore()
    const error = Object.assign(new Error('gone'), { code: 'not_found' })
    mockRegisterPdfPathMutate.mockRejectedValue(error)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })
    await act(async () => {
      await result.current.resumeLastPdf()
    })

    await waitFor(() =>
      expect(mockShowError).toHaveBeenCalledWith('error_pdf_moved', undefined, {
        fileName: 'moved.pdf'
      })
    )
    errorSpy.mockRestore()
  })

  it('should handle PDF drop successfully', async () => {
    const mockFile = { name: 'dropped.pdf', type: 'application/pdf', path: '/dropped/path.pdf' }
    const mockResult = { name: 'dropped.pdf', path: '/dropped/path.pdf' }
    mockRegisterPdfPathMutate.mockResolvedValue(mockResult)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handlePdfDrop(mockFile as unknown as File)
    })

    expect(mockRegisterPdfPathMutate).toHaveBeenCalledWith('/dropped/path.pdf')
    await waitFor(() => {
      expect(result.current.pdfFile).toEqual(mockResult)
    })
    // The opened PDF is the visible result; no duplicate success toast.
    expect(mockShowSuccess).not.toHaveBeenCalled()
  })

  it('should reject invalid file types on drop', async () => {
    const mockFile = { name: 'image.png', type: 'image/png', path: '/image.png' }
    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handlePdfDrop(mockFile as unknown as File)
    })

    expect(mockShowError).toHaveBeenCalledWith('error_invalid_pdf')
    expect(mockRegisterPdfPathMutate).not.toHaveBeenCalled()
  })

  it('should resume last PDF from localStorage', async () => {
    const storedData = JSON.stringify([
      { name: 'resumed.pdf', path: '/resume/path.pdf', page: 5, totalPages: 10 }
    ])
    localStorageMock.setItem(STORAGE_KEYS.LAST_PDF_READING, storedData)
    resetReadingProgressStore()

    const mockResult = { name: 'resumed.pdf', path: '/resume/path.pdf' }
    mockRegisterPdfPathMutate.mockResolvedValue(mockResult)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.resumeLastPdf()
    })

    await waitFor(() => {
      expect(mockRegisterPdfPathMutate).toHaveBeenCalledWith('/resume/path.pdf')
      expect(result.current.pdfFile).toEqual(mockResult)
    })
  })

  it('flushes debounced reading progress before resume so the latest page is kept', async () => {
    const pdfPath = '/resume/path.pdf'
    localStorageMock.setItem(
      STORAGE_KEYS.LAST_PDF_READING,
      JSON.stringify([{ name: 'resumed.pdf', path: pdfPath, page: 1, totalPages: 100 }])
    )

    const mockResult = { name: 'resumed.pdf', path: pdfPath, streamUrl: 'blob:x' }
    mockRegisterPdfPathMutate.mockResolvedValue(mockResult)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    act(() => {
      result.current.updateReadingProgress({ path: pdfPath, page: 9 })
    })

    await act(async () => {
      await result.current.resumeLastPdf()
    })

    expect(result.current.getRecentReadingInfo()[0]).toMatchObject({
      path: pdfPath,
      page: 9
    })
  })

  it('should handle resume failure (invalid path)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const storedData = JSON.stringify([
      { name: 'fail.pdf', path: '/fail/path.pdf', page: 1, totalPages: 0 }
    ])
    localStorageMock.setItem(STORAGE_KEYS.LAST_PDF_READING, storedData)
    resetReadingProgressStore()

    mockRegisterPdfPathMutate.mockRejectedValue(new Error('File not found'))

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.resumeLastPdf()
    })

    await waitFor(() => {
      expect(mockShowError).toHaveBeenCalledWith('error_pdf_load', undefined, {
        fileName: 'fail.pdf'
      })
    })

    expect(localStorageMock.removeItem).not.toHaveBeenCalledWith(STORAGE_KEYS.LAST_PDF_READING)
    errorSpy.mockRestore()
  })

  it('should retrieve last reading info', async () => {
    const data = { name: 'info.pdf', path: '/info.pdf', page: 10, totalPages: 20 }
    localStorageMock.setItem(STORAGE_KEYS.LAST_PDF_READING, JSON.stringify(data))
    resetReadingProgressStore()

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    const info = result.current.getLastReadingInfo()
    expect(info).toEqual(data)
  })

  it('should keep and order recent reading entries', async () => {
    const files = [
      { name: 'one.pdf', path: '/pdf/one.pdf', streamUrl: 'one-url' },
      { name: 'two.pdf', path: '/pdf/two.pdf', streamUrl: 'two-url' },
      { name: 'three.pdf', path: '/pdf/three.pdf', streamUrl: 'three-url' },
      { name: 'four.pdf', path: '/pdf/four.pdf', streamUrl: 'four-url' }
    ]

    mockSelectPdfMutate
      .mockResolvedValueOnce(files[0])
      .mockResolvedValueOnce(files[1])
      .mockResolvedValueOnce(files[2])
      .mockResolvedValueOnce(files[3])

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handleSelectPdf()
      await result.current.handleSelectPdf()
      await result.current.handleSelectPdf()
      await result.current.handleSelectPdf()
    })

    const recent = result.current.getRecentReadingInfo()
    expect(recent).toHaveLength(4)
    expect(recent.map((item) => item.path)).toEqual([
      '/pdf/four.pdf',
      '/pdf/three.pdf',
      '/pdf/two.pdf',
      '/pdf/one.pdf'
    ])
  })

  it('should manage multiple pdf tabs (open, switch, reorder, close)', async () => {
    const firstPdf = { name: 'first.pdf', path: '/path/first.pdf', streamUrl: 'first-url' }
    const secondPdf = { name: 'second.pdf', path: '/path/second.pdf', streamUrl: 'second-url' }
    mockSelectPdfMutate.mockResolvedValueOnce(firstPdf).mockResolvedValueOnce(secondPdf)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handleSelectPdf()
    })

    await act(async () => {
      await result.current.handleSelectPdf()
    })

    expect(result.current.pdfTabs).toHaveLength(2)
    expect(result.current.pdfFile?.name).toBe('second.pdf')

    const firstTabId = result.current.pdfTabs[0].id
    const secondTabId = result.current.pdfTabs[1].id

    act(() => {
      result.current.setActivePdfTab(firstTabId)
    })
    expect(result.current.activePdfTabId).toBe(firstTabId)
    expect(result.current.pdfFile?.name).toBe('first.pdf')

    act(() => {
      result.current.movePdfTab(secondTabId, firstTabId, false)
    })
    expect(result.current.pdfTabs.map((tab) => tab.id)).toEqual([secondTabId, firstTabId])

    act(() => {
      result.current.closePdfTab(firstTabId)
    })
    expect(result.current.pdfTabs).toHaveLength(1)
    expect(result.current.activePdfTabId).toBe(secondTabId)
  })

  it('should keep the latest reading page in state for tab restore and resume', async () => {
    const firstPdf = { name: 'first.pdf', path: '/path/first.pdf', streamUrl: 'first-url' }
    const secondPdf = { name: 'second.pdf', path: '/path/second.pdf', streamUrl: 'second-url' }
    mockSelectPdfMutate.mockResolvedValueOnce(firstPdf).mockResolvedValueOnce(secondPdf)

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    await act(async () => {
      await result.current.handleSelectPdf()
    })

    await act(async () => {
      await result.current.handleSelectPdf()
    })

    const firstTabId = result.current.pdfTabs[0].id
    const secondTabId = result.current.pdfTabs[1].id

    act(() => {
      result.current.setActivePdfTab(firstTabId)
    })

    act(() => {
      result.current.updateReadingProgress({
        path: firstPdf.path,
        page: 7,
        totalPages: 30,
        lastOpenedAt: 123456
      })
    })

    expect(result.current.getRecentReadingInfo()[0]).toMatchObject({
      path: firstPdf.path,
      page: 7,
      totalPages: 30,
      lastOpenedAt: 123456
    })
    expect(result.current.activeTabInitialPage).toBe(7)

    act(() => {
      result.current.setActivePdfTab(secondTabId)
    })
    act(() => {
      result.current.setActivePdfTab(firstTabId)
    })

    expect(result.current.activeTabInitialPage).toBe(7)
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      STORAGE_KEYS.LAST_PDF_READING,
      expect.stringContaining('"page":7')
    )
  })

  it('should not lose entries added via upsertLastReadingInfo when debounced progress is flushed', async () => {
    localStorageMock.setItem(
      STORAGE_KEYS.LAST_PDF_READING,
      JSON.stringify([
        { name: 'a.pdf', path: '/a.pdf', page: 3, totalPages: 10 },
        { name: 'b.pdf', path: '/b.pdf', page: 5, totalPages: 20 }
      ])
    )
    resetReadingProgressStore()

    // Mock registerPdfPath to reject so resumeLastPdf flushes the debounce
    // but does NOT call handleOpenPdfWithInfo (which would mask the bug)
    mockRegisterPdfPathMutate.mockRejectedValue(new Error('not found'))

    const { result } = renderHook(() => usePdfSelection(), { wrapper: createWrapper() })

    // Initial state: [A, B]
    expect(result.current.getRecentReadingInfo().map((r) => r.path)).toEqual(['/a.pdf', '/b.pdf'])

    // Step 1: Trigger a debounced page-only update for entry A.
    // This captures current=[A,B] inside applyPersist's closure.
    act(() => {
      result.current.updateReadingProgress({ path: '/a.pdf', page: 7 })
    })

    // Step 2: User opens a NEW PDF C while the debounce is pending.
    // upsertLastReadingInfo does NOT call clearDebounce, so the stale
    // applyPersist closure still references current=[A,B].
    act(() => {
      result.current.upsertLastReadingInfo({
        name: 'c.pdf',
        path: '/c.pdf',
        page: 1,
        totalPages: 0,
        lastOpenedAt: Date.now()
      })
    })

    // C is visible now
    expect(result.current.getRecentReadingInfo().map((r) => r.path)).toEqual([
      '/c.pdf',
      '/a.pdf',
      '/b.pdf'
    ])

    // Step 3: User triggers any action that flushes the debounce
    // (e.g., beforeunload, resume). The stale applyPersist runs with
    // current=[A,B], producing upsertRecentHistory([A,B], A') → [A', B].
    // C is silently dropped from history.
    await act(async () => {
      await result.current.resumeLastPdf('/a.pdf')
    })

    // C must NOT be lost
    const pathsAfterFlush = result.current.getRecentReadingInfo().map((r) => r.path)
    expect(pathsAfterFlush).toContain('/c.pdf')
  })
})
