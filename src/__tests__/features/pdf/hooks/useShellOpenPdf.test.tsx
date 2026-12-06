import { useShellOpenPdf } from '@features/pdf/hooks/useShellOpenPdf'
import {
  resetReadingProgressStore,
  useReadingProgressPersistence
} from '@features/pdf/hooks/useReadingProgressPersistence'
import { resetPdfTabStore, usePdfTabStore } from '@features/pdf/store/usePdfTabStore'
import { STORAGE_KEYS } from '@shared/constants/storageKeys'

import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockShowError = vi.fn()
const mockShowSuccess = vi.fn()
vi.mock('@shared/stores/toastStore', () => ({
  useToastActions: () => ({
    showError: mockShowError,
    showSuccess: mockShowSuccess
  })
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'tr' } })
}))

type ShellCallback = (filePath: string) => void
let capturedCallback: ShellCallback | null = null
const mockRegisterPdfPath = vi.fn()
const mockNotifyShellPdfReady = vi.fn()

function installElectronApi() {
  ;(window as any).electronAPI = {
    onShellOpenPdf: vi.fn((cb: ShellCallback) => {
      capturedCallback = cb
      return () => {
        capturedCallback = null
      }
    }),
    notifyShellPdfReady: mockNotifyShellPdfReady,
    registerPdfPath: mockRegisterPdfPath
  }
}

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

describe('useShellOpenPdf', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorageMock.clear()
    capturedCallback = null
    resetPdfTabStore()
    resetReadingProgressStore()
    installElectronApi()
  })

  it('opens the shell pdf in a new tab without a redundant success toast', async () => {
    mockRegisterPdfPath.mockResolvedValue({
      path: 'C:\\Docs\\a.pdf',
      name: 'a.pdf',
      size: 10,
      streamUrl: 'local-pdf://x'
    })

    renderHook(() => useShellOpenPdf())

    expect(capturedCallback).not.toBeNull()
    // Main queues Explorer paths until this listener exists.
    expect(mockNotifyShellPdfReady).toHaveBeenCalled()
    await act(async () => {
      capturedCallback?.('C:\\Docs\\a.pdf')
    })

    await waitFor(() => {
      expect(usePdfTabStore.getState().pdfTabs).toHaveLength(1)
    })
    expect(usePdfTabStore.getState().pdfTabs[0].file?.name).toBe('a.pdf')
    // The PDF tab opening is the visible result; a success toast adds nothing.
    expect(mockShowSuccess).not.toHaveBeenCalled()
  })

  it('shows an error toast when registration returns null', async () => {
    mockRegisterPdfPath.mockResolvedValue(null)

    renderHook(() => useShellOpenPdf())

    await act(async () => {
      capturedCallback?.('C:\\Docs\\missing.pdf')
    })

    await waitFor(() => {
      expect(mockShowError).toHaveBeenCalled()
    })
    expect(usePdfTabStore.getState().pdfTabs).toHaveLength(0)
  })

  it('keeps the stored page when Explorer opens the same PDF again', async () => {
    localStorageMock.setItem(
      STORAGE_KEYS.LAST_PDF_READING,
      JSON.stringify([
        {
          path: 'C:\\Docs\\a.pdf',
          name: 'a.pdf',
          page: 150,
          totalPages: 300,
          lastOpenedAt: 1
        }
      ])
    )
    resetReadingProgressStore()
    mockRegisterPdfPath.mockResolvedValue({
      path: 'C:\\Docs\\a.pdf',
      name: 'a.pdf',
      size: 10,
      streamUrl: 'local-pdf://x'
    })

    const progress = renderHook(() => useReadingProgressPersistence())
    renderHook(() => useShellOpenPdf())

    await act(async () => {
      capturedCallback?.('C:\\Docs\\a.pdf')
    })

    await waitFor(() => {
      expect(usePdfTabStore.getState().pdfTabs).toHaveLength(1)
    })
    expect(
      progress.result.current
        .getRecentReadingInfo()
        .find((entry) => entry.path === 'C:\\Docs\\a.pdf')?.page
    ).toBe(150)
  })

  it('ignores duplicate events for the same path while opening', async () => {
    let resolveRegister!: (v: unknown) => void
    mockRegisterPdfPath.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRegister = resolve
        })
    )

    renderHook(() => useShellOpenPdf())

    await act(async () => {
      capturedCallback?.('C:\\Docs\\dup.pdf')
      capturedCallback?.('C:\\Docs\\dup.pdf')
    })

    expect(mockRegisterPdfPath).toHaveBeenCalledTimes(1)

    // The reader moves to another tab while the first registration is still
    // running; the second Explorer request must bring the PDF back.
    await act(async () => {
      usePdfTabStore.getState().openPdfInTab({ path: 'C:\\Docs\\other.pdf', name: 'other.pdf' })
    })

    await act(async () => {
      resolveRegister({ path: 'C:\\Docs\\dup.pdf', name: 'dup.pdf', streamUrl: 'local-pdf://y' })
    })

    await waitFor(() => {
      const state = usePdfTabStore.getState()
      const active = state.pdfTabs.find((tab) => tab.id === state.activePdfTabId)
      expect(active?.file?.path).toBe('C:\\Docs\\dup.pdf')
    })
  })
})
