import FocusCloseButton from '@app/ui/focus/FocusCloseButton'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

describe('FocusCloseButton', () => {
  it('shows its label as a visual tooltip, not only as an aria-label', async () => {
    render(<FocusCloseButton label="Exit focus mode" onClick={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Exit focus mode' })

    fireEvent.pointerDown(document.body)
    fireEvent.pointerEnter(button)

    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Exit focus mode'))
  })
})
