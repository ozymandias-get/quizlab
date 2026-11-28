import PdfRecentListItem from '@features/pdf/ui/components/pdfPlaceholder/PdfRecentListItem'
import type { RecentItemView } from '@features/pdf/ui/components/pdfPlaceholder/types'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

function makeItem(overrides: Partial<RecentItemView> = {}): RecentItemView {
  return {
    name: 'Math Book.pdf',
    path: '/path/math.pdf',
    page: 42,
    totalPages: 200,
    lastOpenedAt: Date.now() - 3600e3,
    originalIndex: 0,
    ...overrides
  }
}

const t = (key: string) => key

interface RenderOptions {
  isInvalid?: boolean
  canClear?: boolean
  onRelink?: () => void
}

function renderItem(options: RenderOptions = {}) {
  const { isInvalid = false, canClear = true } = options
  const onResume = vi.fn().mockResolvedValue(undefined)
  const onRelink = vi.fn().mockResolvedValue(true)
  const onRemove = vi.fn()

  const view = render(
    <TooltipProvider>
      <PdfRecentListItem
        item={makeItem()}
        activePdfPath={undefined}
        isInvalid={isInvalid}
        t={t}
        language="en"
        onResume={onResume}
        onRelink={onRelink}
        onRemove={onRemove}
        canClear={canClear}
      />
    </TooltipProvider>
  )

  return { onResume, onRelink, onRemove, view }
}

describe('PdfRecentListItem', () => {
  it('resume button click resumes exactly once', () => {
    const { onResume } = renderItem()

    fireEvent.click(screen.getByRole('button', { name: 'continue_reading' }))

    expect(onResume).toHaveBeenCalledTimes(1)
  })

  it('card body click resumes once', () => {
    const { onResume, view } = renderItem()

    fireEvent.click(screen.getByRole('button', { name: 'continue_reading: Math Book.pdf' }))
    expect(onResume).toHaveBeenCalledTimes(1)

    fireEvent.click(view.container.querySelector('.pdf-recent-item') as HTMLElement)
    expect(onResume).toHaveBeenCalledTimes(2)
  })

  it('relink button click relinks once and never resumes', () => {
    const { onResume, onRelink } = renderItem({ isInvalid: true })

    fireEvent.click(screen.getByRole('button', { name: 'choose_new_location' }))

    expect(onRelink).toHaveBeenCalledTimes(1)
    expect(onResume).not.toHaveBeenCalled()
  })

  it('remove button click removes once and never resumes', () => {
    const { onResume, onRemove } = renderItem()

    fireEvent.click(screen.getByRole('button', { name: 'remove_from_history' }))

    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onResume).not.toHaveBeenCalled()
  })

  it('does not resume on a bare Space keydown', () => {
    const { onResume } = renderItem()
    const resumeButton = screen.getByRole('button', { name: 'continue_reading' })

    // React Aria activates on the Space key-up, matching the native button.
    // A keydown on its own must not run the action. The click path is covered
    // by the dedicated "click resumes exactly once" case above.
    fireEvent.keyDown(resumeButton, { key: ' ' })

    expect(onResume).not.toHaveBeenCalled()
  })

  it('resume button does not remove on Delete keydown', () => {
    const { onRemove } = renderItem()
    const resumeButton = screen.getByRole('button', { name: 'continue_reading' })

    fireEvent.keyDown(resumeButton, { key: 'Delete' })

    expect(onRemove).not.toHaveBeenCalled()
  })

  describe('valid item keyboard behavior', () => {
    it('Enter on the card resumes once', () => {
      const { onResume } = renderItem()
      const card = screen.getByRole('button', { name: 'continue_reading: Math Book.pdf' })

      fireEvent.keyDown(card, { key: 'Enter' })

      expect(onResume).toHaveBeenCalledTimes(1)
    })

    it('Space on the card resumes once', () => {
      const { onResume } = renderItem()
      const card = screen.getByRole('button', { name: 'continue_reading: Math Book.pdf' })

      fireEvent.keyDown(card, { key: ' ' })

      expect(onResume).toHaveBeenCalledTimes(1)
    })

    it('Delete on the card removes once and does not resume', () => {
      const { onResume, onRemove } = renderItem()
      const card = screen.getByRole('button', { name: 'continue_reading: Math Book.pdf' })

      fireEvent.keyDown(card, { key: 'Delete' })

      expect(onRemove).toHaveBeenCalledTimes(1)
      expect(onResume).not.toHaveBeenCalled()
    })
  })

  describe('hover hierarchy', () => {
    const outerCard = (container: HTMLElement) =>
      container.querySelector('[class*="group/magic"]') as HTMLElement
    const innerCard = (container: HTMLElement) => container.querySelector('.group') as HTMLElement

    it('lets the outer card own the single hover surface and border', () => {
      const { view } = renderItem()

      const outer = outerCard(view.container)
      const inner = innerCard(view.container)

      expect(outer.className).toContain('hover:bg-surface-secondary')
      expect(outer.className).toContain('hover:border-border-secondary')
      expect(outer.className).toContain('motion-normal')

      // The inner wrapper must not paint a second, brighter hover fill on top
      // of the outer card (dark `default` is lighter than `surface-secondary`).
      expect(inner.className.split(' ')).not.toContain('hover:bg-default')
      expect(inner.className).toContain('bg-transparent')
    })

    it('emphasises the resume and delete controls on card hover or focus', () => {
      renderItem()

      const resume = screen.getByRole('button', { name: 'continue_reading' })
      expect(resume.className).toContain('group-hover:text-foreground')
      expect(resume.className).toContain('group-focus-within:text-foreground')

      const remove = screen.getByRole('button', { name: 'remove_from_history' })
      expect(remove.className).toContain('group-hover:opacity-100')
      expect(remove.className).toContain('group-focus-within:opacity-100')
      // Danger belongs to the control's own hover only.
      expect(remove.className).toContain('hover:text-danger')
      expect(remove.className).not.toContain('md:opacity-60')
    })

    it('keeps the invalid card tinted and uses semantic success tokens for relink', () => {
      const { view } = renderItem({ isInvalid: true })

      const inner = innerCard(view.container)
      expect(inner.className).toContain('bg-danger/5')
      expect(inner.className).not.toContain('hover:bg-default')

      const relink = screen.getByRole('button', { name: 'choose_new_location' })
      expect(relink.className).toContain('hover:text-success')
      expect(relink.className).not.toContain('emerald')
    })
  })

  describe('invalid item interaction', () => {
    it('card is not a button and not keyboard focusable', () => {
      const { view } = renderItem({ isInvalid: true })
      const card = view.container.querySelector('.pdf-recent-item') as HTMLElement

      expect(card.getAttribute('role')).toBeNull()
      expect(card.getAttribute('tabindex')).toBeNull()
    })

    it('clicking the card does not resume', () => {
      const { onResume, view } = renderItem({ isInvalid: true })
      const card = view.container.querySelector('.pdf-recent-item') as HTMLElement

      fireEvent.click(card)

      expect(onResume).not.toHaveBeenCalled()
    })

    it('Enter, Space, and Delete on the card do not resume or remove', () => {
      const { onResume, onRemove, view } = renderItem({ isInvalid: true })
      const card = view.container.querySelector('.pdf-recent-item') as HTMLElement

      fireEvent.keyDown(card, { key: 'Enter' })
      fireEvent.keyDown(card, { key: ' ' })
      fireEvent.keyDown(card, { key: 'Delete' })

      expect(onResume).not.toHaveBeenCalled()
      expect(onRemove).not.toHaveBeenCalled()
    })
  })
})
