import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useScreenshotPipeline } from '@app/providers/app-tool/useScreenshotPipeline'

vi.mock('@features/screenshot/hooks/useScreenshot', () => ({
  useScreenshot: (onSendToAI?: (data: string, rect: unknown) => Promise<unknown>) => ({
    isScreenshotMode: false,
    startScreenshot: vi.fn(),
    closeScreenshot: vi.fn(),
    handleCapture: async (data: string, rect: unknown) => onSendToAI?.(data, rect)
  })
}))

const revokeObjectURL = vi.fn()

describe('useScreenshotPipeline — full-page capture decision', () => {
  const queueImageForAi = vi.fn(() => true)
  const queueTextForAi = vi.fn(() => true)

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL
    })
  })

  function setup() {
    return renderHook(() => useScreenshotPipeline({ queueImageForAi, queueTextForAi }))
  }

  // Tam sayfa GÖRSELİ'nin parklanması ve "Taslağa Ekle" ile kuyruğa devri
  // `useScreenshotPipeline.test.tsx` içinde aynı sözleşmeyi alan yakalamayla
  // sınar; buradaki kalan testler tek sahiplik + iptal davranışını korur.

  // ── Tam sayfa metni: görsellerle AYNI sözleşme ──────────────────────────
  // Öncesi: "Bu Sayfanın Metnini AI'ye Ekle" doğrudan `queueTextForAi` çağırıyordu;
  // kullanıcının yalnızca "Taslağa Ekle" seçeneği vardı ve görsel yolun menüsüyle
  // tutarsızdı.
  it('parks page text for the choice menu instead of queueing it', () => {
    const { result } = setup()

    act(() => {
      result.current.offerFullPageText('sayfa metni', {
        source: {
          docId: 'doc',
          page: 13,
          totalPages: 59,
          captureKind: 'full-page-text',
          createdAt: 1
        }
      })
    })

    expect(queueTextForAi).not.toHaveBeenCalled()
    expect(result.current.pendingFullPageTextCapture?.text).toBe('sayfa metni')
    expect(result.current.pendingFullPageTextCapture?.meta?.source?.page).toBe(13)
  })

  it('queues the text only after the user picks "Taslağa Ekle"', () => {
    const { result } = setup()

    act(() => {
      result.current.offerFullPageText('sayfa metni', null)
    })
    act(() => {
      result.current.confirmPendingFullPageTextAsDraft()
    })

    expect(queueTextForAi).toHaveBeenCalledWith('sayfa metni', undefined)
    expect(result.current.pendingFullPageTextCapture).toBeNull()
  })

  it('keeps the text pending when the queue rejects it, so the content is never lost', () => {
    // Görsellerle aynı sözleşme: kuyruk yalnız kabul ederse sahiplik devreder.
    // Reddedilirse kullanıcı elemanlarını azaltıp yeniden deneyebilir.
    queueTextForAi.mockReturnValueOnce(false)
    const { result } = setup()

    act(() => {
      result.current.offerFullPageText('sayfa metni', null)
    })
    let accepted = true
    act(() => {
      accepted = result.current.confirmPendingFullPageTextAsDraft()
    })

    expect(accepted).toBe(false)
    expect(result.current.pendingFullPageTextCapture?.text).toBe('sayfa metni')
  })

  it('never opens a menu for empty page text', () => {
    // Çıkarım başarısız olduğunda `onNoTextFound` uyarısı zaten gösteriliyor;
    // boş bir yakalama menü açmak yanıltıcı olurdu.
    const { result } = setup()

    act(() => {
      result.current.offerFullPageText('   ', null)
    })

    expect(result.current.pendingFullPageTextCapture).toBeNull()
  })

  type Pipeline = ReturnType<typeof useScreenshotPipeline>

  it.each([
    {
      label: 'page text supersedes a pending image capture',
      seed: (r: Pipeline) =>
        r.offerFullPageCapture('blob:page-13', { page: 13, captureKind: 'full-page' }),
      offer: (r: Pipeline) => r.offerFullPageText('sayfa metni', null),
      superseded: (r: Pipeline) => r.pendingFullPageCapture,
      surviving: (r: Pipeline) => r.pendingFullPageTextCapture?.text,
      expected: 'sayfa metni',
      revoked: 'blob:page-13'
    },
    {
      label: 'a new image capture supersedes pending page text',
      seed: (r: Pipeline) => r.offerFullPageText('sayfa metni', null),
      offer: (r: Pipeline) =>
        r.offerFullPageCapture('blob:page-13', { page: 13, captureKind: 'full-page' }),
      superseded: (r: Pipeline) => r.pendingFullPageTextCapture,
      surviving: (r: Pipeline) => r.pendingFullPageCapture?.dataUrl,
      expected: 'blob:page-13',
      revoked: null
    }
  ])(
    'enforces single ownership: $label',
    ({ seed, offer, superseded, surviving, expected, revoked }) => {
      const { result } = setup()

      act(() => {
        seed(result.current)
      })
      act(() => {
        offer(result.current)
      })

      expect(superseded(result.current)).toBeNull()
      expect(surviving(result.current)).toBe(expected)
      // Görsel kaynağı iptal edilir (blob sızmasın).
      if (revoked) expect(revokeObjectURL).toHaveBeenCalledWith(revoked)
    }
  )

  it('revokes a dismissed capture and never queues it', () => {
    const { result } = setup()

    act(() => {
      result.current.offerFullPageCapture('blob:page-13', { page: 13, captureKind: 'full-page' })
    })
    act(() => {
      result.current.dismissPendingFullPage()
    })

    expect(queueImageForAi).not.toHaveBeenCalled()
    expect(result.current.pendingFullPageCapture).toBeNull()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:page-13')
  })

  it('revokes the previous pending capture when a newer one supersedes it', () => {
    const { result } = setup()

    act(() => {
      result.current.offerFullPageCapture('blob:page-11', { page: 11, captureKind: 'full-page' })
    })
    act(() => {
      result.current.offerFullPageCapture('blob:page-12', { page: 12, captureKind: 'full-page' })
    })

    expect(result.current.pendingFullPageCapture?.dataUrl).toBe('blob:page-12')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:page-11')
    expect(queueImageForAi).not.toHaveBeenCalled()
  })
})
