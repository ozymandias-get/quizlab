import { useIsAnyAiViewOccluded, useIsAnyDialogOpen, useNativeViewOcclusion } from '@shared/hooks'

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

function Probe({ scope, active }: { scope: 'all' | 'ai'; active: boolean }) {
  useNativeViewOcclusion(active, scope)
  return (
    <span data-testid="probe">
      {String(useIsAnyDialogOpen())}|{String(useIsAnyAiViewOccluded())}
    </span>
  )
}

describe('useNativeViewOcclusion', () => {
  it('keeps a targeted AI popup from blanking the other native pane', () => {
    const { rerender, unmount } = render(<Probe scope="ai" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false')

    rerender(<Probe scope="ai" active />)
    // The AI surface steps aside; the global dialog snapshot (read by the
    // Google Drive panel) stays false.
    expect(screen.getByTestId('probe')).toHaveTextContent('false|true')

    unmount()
    render(<Probe scope="ai" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false')
  })

  it('reports a full-window occluder to both surfaces', () => {
    const { rerender } = render(<Probe scope="all" active />)
    expect(screen.getByTestId('probe')).toHaveTextContent('true|true')

    rerender(<Probe scope="all" active={false} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('false|false')
  })
})
