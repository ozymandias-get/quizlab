import {
  useDialogBehavior,
  useIsAnyAiViewOccluded,
  useIsAnyDialogOpen,
  useIsAnyPdfViewOccluded,
  useNativeViewOcclusion
} from '@shared/hooks'

import { render, screen } from '@testing-library/react'
import { StrictMode, useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

function Probe({ scope, active }: { scope: 'all' | 'ai' | 'pdf'; active: boolean }) {
  useNativeViewOcclusion(active, scope)
  return (
    <span data-testid="probe">
      {String(useIsAnyDialogOpen())}|{String(useIsAnyAiViewOccluded())}|
      {String(useIsAnyPdfViewOccluded())}
    </span>
  )
}

function Dialog({ isOpen }: { isOpen: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogBehavior({ isOpen, onClose: vi.fn(), dialogRef })
  return isOpen ? <div ref={dialogRef} data-testid="dialog" /> : null
}

function Layer({
  all = false,
  ai = false,
  pdf = false
}: {
  all?: boolean
  ai?: boolean
  pdf?: boolean
}) {
  useNativeViewOcclusion(all, 'all')
  useNativeViewOcclusion(ai, 'ai')
  useNativeViewOcclusion(pdf, 'pdf')
  return null
}

const probe = () => screen.getByTestId('probe')

describe('useNativeViewOcclusion', () => {
  beforeEach(() => {
    document.body.style.overflow = ''
  })

  it('keeps a targeted AI popup from blanking the other native pane', () => {
    const { rerender, unmount } = render(<Probe scope="ai" active={false} />)
    expect(probe()).toHaveTextContent('false|false|false')

    rerender(<Probe scope="ai" active />)
    // The AI surface steps aside; the global and PDF snapshots stay false.
    expect(probe()).toHaveTextContent('false|true|false')

    unmount()
    render(<Probe scope="ai" active={false} />)
    expect(probe()).toHaveTextContent('false|false|false')
  })

  it('keeps a PDF popup from blanking the AI pane', () => {
    const { rerender } = render(<Probe scope="pdf" active />)
    expect(probe()).toHaveTextContent('false|false|true')

    rerender(<Probe scope="pdf" active={false} />)
    expect(probe()).toHaveTextContent('false|false|false')
  })

  it('reports a full-window occluder to every surface', () => {
    const { rerender } = render(<Probe scope="all" active />)
    expect(probe()).toHaveTextContent('true|true|true')

    rerender(<Probe scope="all" active={false} />)
    expect(probe()).toHaveTextContent('false|false|false')
  })

  it('does not create a body scroll lock on its own', () => {
    document.body.style.overflow = 'auto'
    const { rerender } = render(<Probe scope="all" active />)

    expect(document.body.style.overflow).toBe('auto')

    rerender(<Probe scope="all" active={false} />)
    expect(document.body.style.overflow).toBe('auto')
  })

  it('does not lock body scroll for panel-scoped occluders', () => {
    document.body.style.overflow = 'scroll'
    const { rerender } = render(<Probe scope="ai" active />)
    expect(document.body.style.overflow).toBe('scroll')

    rerender(<Probe scope="pdf" active />)
    expect(document.body.style.overflow).toBe('scroll')
  })

  it.each(['', 'auto', 'scroll', 'hidden'])(
    'restores the real dialog body overflow (%s) with a full-window occluder open',
    (initialOverflow) => {
      document.body.style.overflow = initialOverflow
      const { rerender } = render(
        <>
          <Layer all />
          <Dialog isOpen />
        </>
      )

      expect(document.body.style.overflow).toBe('hidden')

      rerender(
        <>
          <Layer all />
          <Dialog isOpen={false} />
        </>
      )
      expect(document.body.style.overflow).toBe(initialOverflow)

      rerender(
        <>
          <Layer all={false} />
          <Dialog isOpen={false} />
        </>
      )
      expect(document.body.style.overflow).toBe(initialOverflow)
    }
  )

  it('keeps the dialog scroll lock while the full-window occluder opens and closes', () => {
    document.body.style.overflow = 'auto'
    const { rerender } = render(
      <>
        <Layer />
        <Dialog isOpen />
      </>
    )
    expect(document.body.style.overflow).toBe('hidden')

    rerender(
      <>
        <Layer all />
        <Dialog isOpen />
      </>
    )
    expect(document.body.style.overflow).toBe('hidden')

    rerender(
      <>
        <Layer all={false} />
        <Dialog isOpen />
      </>
    )
    expect(document.body.style.overflow).toBe('hidden')

    rerender(
      <>
        <Layer all={false} />
        <Dialog isOpen={false} />
      </>
    )
    expect(document.body.style.overflow).toBe('auto')
  })

  it('does not leak ownership under StrictMode mount and cleanup', () => {
    document.body.style.overflow = 'scroll'
    const { unmount } = render(
      <StrictMode>
        <Probe scope="all" active />
        <Dialog isOpen />
      </StrictMode>
    )

    expect(probe()).toHaveTextContent('true|true|true')
    expect(document.body.style.overflow).toBe('hidden')

    unmount()
    expect(document.body.style.overflow).toBe('scroll')
    render(<Probe scope="all" active={false} />)
    expect(probe()).toHaveTextContent('false|false|false')
  })
})
