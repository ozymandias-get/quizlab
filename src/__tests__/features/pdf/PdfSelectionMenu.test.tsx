import PdfSelectionMenu from '@features/pdf/ui/components/PdfSelectionMenu'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}))

/**
 * A `translate(x, y)` value as numbers.
 *
 * The surface is positioned with `translate(${x}px, ${y}px)`. Reading it back goes
 * through the CSSOM, and the two jsdom generations this suite supports serialize the
 * same value differently: jsdom 30 keeps `translate(-180px, 0px)`, jsdom 31 drops the
 * explicit zero axis and answers `translate(-180px)`. The assertion is about the
 * nudge, not its notation, so both forms are compared as the same pair.
 */
function translateOf(transform: string): { x: number; y: number } | null {
  const match = /^translate\(\s*(-?\d+(?:\.\d+)?)px(?:,?\s*(-?\d+(?:\.\d+)?)px)?\s*\)$/.exec(
    transform.trim()
  )
  if (!match) return null
  return { x: Number(match[1]), y: Number(match[2] ?? 0) }
}

describe('PdfSelectionMenu', () => {
  it('renders both actions at once with no extra AI icon step', () => {
    render(<PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)
    expect(screen.getByTestId('pdf-selection-send')).toBeInTheDocument()
    expect(screen.getByTestId('pdf-selection-draft')).toBeInTheDocument()
    expect(screen.getByTestId('pdf-selection-menu')).toBeInTheDocument()
  })

  /**
   * Aşama 4: "Metinler kesilmeden okunmalı."
   *
   * Gerçek Electron ölçümünde 252px yüzeyde "AI'ye Gönder" ve "Taslağa Ekle"
   * üç nokta ile kırpılıyordu ("AI'ye Gö…"). Yüzey genişliği iki etiketi de
   * ikon + dolgu ile birlikte taşıyacak kadar olmalı ve render edilen genişlik
   * konumlandırmada kullanılan sabitle AYNI olmalı (kelepçeleme birebir).
   */
  it('keeps the actions as real buttons with keyboard focus', () => {
    render(<PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)
    expect(screen.getByTestId('pdf-selection-send').tagName).toBe('BUTTON')
    expect(screen.getByTestId('pdf-selection-draft').tagName).toBe('BUTTON')
    expect(screen.getByTestId('pdf-selection-menu')).toHaveAttribute('role', 'menu')
  })

  it('does not swallow the click that keeps the text selection alive', () => {
    // Menüde mousedown preventDefault: seçim kaybolmaz, yeni selectionchange
    // menüyü kapatmaz.
    render(<PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    screen.getByTestId('pdf-selection-menu').dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('fires direct send without touching the draft', () => {
    const onSendToAi = vi.fn()
    const onAddToDraft = vi.fn()
    render(
      <PdfSelectionMenu top={100} left={100} onSendToAi={onSendToAi} onAddToDraft={onAddToDraft} />
    )
    fireEvent.click(screen.getByTestId('pdf-selection-send'))
    expect(onSendToAi).toHaveBeenCalledTimes(1)
    expect(onAddToDraft).not.toHaveBeenCalled()
  })

  it('fires draft add without sending', () => {
    const onSendToAi = vi.fn()
    const onAddToDraft = vi.fn()
    render(
      <PdfSelectionMenu top={100} left={100} onSendToAi={onSendToAi} onAddToDraft={onAddToDraft} />
    )
    fireEvent.click(screen.getByTestId('pdf-selection-draft'))
    expect(onAddToDraft).toHaveBeenCalledTimes(1)
    expect(onSendToAi).not.toHaveBeenCalled()
  })

  it('shows inline error feedback', () => {
    render(
      <PdfSelectionMenu
        top={100}
        left={100}
        feedback="error"
        onSendToAi={vi.fn()}
        onAddToDraft={vi.fn()}
      />
    )
    expect(screen.getByTestId('pdf-selection-menu-feedback')).toBeInTheDocument()
  })

  // Success is silent: no added/sent/staged state exists, so the menu can only
  // ever show the two actions or an error. A confirmation row here would restate
  // what the draft badge and the AI site already show.
  it('never renders a success confirmation row', () => {
    render(<PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)
    expect(screen.queryByTestId('pdf-selection-menu-feedback')).not.toBeInTheDocument()
    expect(screen.getByTestId('pdf-selection-send')).toBeInTheDocument()
    expect(screen.getByTestId('pdf-selection-draft')).toBeInTheDocument()
  })

  /**
   * Kenar düzeltmesi gerçekten uygulanmalı.
   *
   * `useLayoutEffect` menüyü ölçüp taşmayı düzeltiyor, ama düzeltme `transform`
   * olarak yazılıyordu. Aynı özellik `motion.div`'in sahipliğinde olduğu için
   * motion her karede üstüne yazıyor, animasyon bitince de `transform: none`
   * basıyordu: düzeltme hiç görünmüyordu. Ölçüm taşmayı gösterdiğinde yüzeyin
   * `transform`'ında gerçekten kayma bulunmalı.
   */
  it('nudges itself back inside the viewport after measuring the real surface', () => {
    // Menü sağ kenarı 1196px'ye taşıyor; jsdom viewport'u 1024px.
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 144,
      left: 900,
      right: 1196,
      width: 296,
      height: 44,
      x: 900,
      y: 100,
      toJSON: () => ({})
    } as DOMRect)

    try {
      render(<PdfSelectionMenu top={100} left={900} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)

      expect(translateOf(screen.getByTestId('pdf-selection-menu').style.transform)).toEqual({
        x: -180,
        y: 0
      })
    } finally {
      rectSpy.mockRestore()
    }
  })

  it('leaves the surface untransformed when it already fits', () => {
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 144,
      left: 300,
      right: 596,
      width: 296,
      height: 44,
      x: 300,
      y: 100,
      toJSON: () => ({})
    } as DOMRect)

    try {
      render(<PdfSelectionMenu top={100} left={300} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)

      expect(screen.getByTestId('pdf-selection-menu').style.transform).toBe('')
    } finally {
      rectSpy.mockRestore()
    }
  })

  /**
   * Karar menüsü geçici bir yüzen yüzeydir: AI taslak dock'u `z-modal` (300),
   * odak katmanı da 300'de. `z-dropdown` (100) altında kalınca menü panelin
   * altına boyanır ve düğmeleri görünmez olur.
   */
  it('stacks above the draft dock and focus overlay', () => {
    render(<PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)

    expect(screen.getByTestId('pdf-selection-menu').className).toContain('z-tooltip')
    expect(screen.getByTestId('pdf-selection-menu').className).not.toContain('z-dropdown')
  })

  it('moves focus between the actions with arrow keys', () => {
    render(<PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)
    const send = screen.getByTestId('pdf-selection-send')
    const draft = screen.getByTestId('pdf-selection-draft')

    send.focus()
    fireEvent.keyDown(send, { key: 'ArrowRight' })
    expect(draft).toHaveFocus()

    fireEvent.keyDown(draft, { key: 'ArrowLeft' })
    expect(send).toHaveFocus()

    fireEvent.keyDown(send, { key: 'End' })
    expect(draft).toHaveFocus()

    fireEvent.keyDown(draft, { key: 'Home' })
    expect(send).toHaveFocus()
  })

  // While the page scrolls the surface is invisible (opacity-0) and
  // pointer-events-none; neither removes its buttons from the keyboard tab
  // order, so it has to be inert for the duration.
  it('is inert while the page scrolls under it', () => {
    const { rerender } = render(
      <PdfSelectionMenu top={100} left={100} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />
    )
    expect(screen.getByTestId('pdf-selection-menu')).not.toHaveAttribute('inert')

    rerender(
      <PdfSelectionMenu
        top={100}
        left={100}
        isScrolling
        onSendToAi={vi.fn()}
        onAddToDraft={vi.fn()}
      />
    )
    expect(screen.getByTestId('pdf-selection-menu')).toHaveAttribute('inert')
  })

  /**
   * The measured rect already includes the correction that is currently
   * applied. Re-clamping (window resize) must subtract it first, or the next
   * correction would be computed from a shifted box and the menu would jump.
   */
  it('re-clamps on resize without applying the previous correction twice', async () => {
    const base = { top: 100, bottom: 144, left: 900, right: 1196, width: 296, height: 44 }
    const rectSpy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const correction = translateOf((this as HTMLElement).style?.transform ?? '')
        const dx = correction?.x ?? 0
        const dy = correction?.y ?? 0
        return {
          ...base,
          top: base.top + dy,
          bottom: base.bottom + dy,
          left: base.left + dx,
          right: base.right + dx,
          x: base.left + dx,
          y: base.top + dy,
          toJSON: () => ({})
        } as DOMRect
      })

    try {
      render(<PdfSelectionMenu top={100} left={900} onSendToAi={vi.fn()} onAddToDraft={vi.fn()} />)
      const menu = screen.getByTestId('pdf-selection-menu')
      expect(translateOf(menu.style.transform)).toEqual({ x: -180, y: 0 })

      fireEvent(window, new Event('resize'))

      await waitFor(() => expect(translateOf(menu.style.transform)).toEqual({ x: -180, y: 0 }))
    } finally {
      rectSpy.mockRestore()
    }
  })
})
