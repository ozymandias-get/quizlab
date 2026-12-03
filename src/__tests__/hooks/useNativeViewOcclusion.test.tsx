import {
  useIsAnyAiViewOccluded,
  useIsAnyDialogOpen,
  useIsAnyPdfViewOccluded,
  useNativeViewOcclusion
} from '@shared/hooks'

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

function Probe({ scope, active }: { scope: 'all' | 'ai' | 'pdf'; active: boolean }) {
  useNativeViewOcclusion(active, scope)
  return (
    <span data-testid="probe">
      {String(useIsAnyDialogOpen())}|{String(useIsAnyAiViewOccluded())}|
      {String(useIsAnyPdfViewOccluded())}
    </span>
  )
}

describe('useNativeViewOcclusion', () => {
  it('keeps a targeted AI popup from blanking the other native pane', () => {
    const { rerender, unmount } = render(<Probe scope="ai" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false|false')

    rerender(<Probe scope="ai" active />)
    // The AI surface steps aside; the global and PDF snapshots stay false.
    expect(screen.getByTestId('probe')).toHaveTextContent('false|true|false')

    unmount()
    render(<Probe scope="ai" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false|false')
  })

  it('keeps a PDF popup from blanking the AI pane', () => {
    const { rerender } = render(<Probe scope="pdf" active />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false|true')

    rerender(<Probe scope="pdf" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false|false')
  })

  it('reports a full-window occluder to every surface', () => {
    const { rerender } = render(<Probe scope="all" active />)
    expect(screen.getByTestId('probe')).toHaveTextContent('true|true|true')

    rerender(<Probe scope="all" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false|false')
  })
})
