import { AI_DRAFT_DRIVE_SLOT_ID } from '@features/pdf'
import GoogleDrivePanel from '@features/pdf/ui/components/GoogleDrivePanel'
import { subscribeDomSlot } from '@shared/lib/domSlot'

import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const useManagedContentView = vi.hoisted(() => vi.fn())
const useIsAnyPdfViewOccluded = vi.hoisted(() => vi.fn(() => false))

vi.mock('@shared/hooks/aiContent/useManagedContentView', () => ({ useManagedContentView }))
vi.mock('@shared/hooks', () => ({ useIsAnyPdfViewOccluded }))

const baseProps = {
  tabId: 'pdf-1',
  webviewUrl: 'https://drive.google.com/drive/my-drive',
  title: 'Google Drive',
  description: 'Pick a file',
  reloadLabel: 'Reload',
  isInteractionBlocked: false
}

describe('GoogleDrivePanel', () => {
  beforeEach(() => {
    useManagedContentView.mockReset()
    useManagedContentView.mockReturnValue({ setHostElement: vi.fn(), reload: vi.fn() })
    useIsAnyPdfViewOccluded.mockReturnValue(false)
  })

  const lastOptions = () => useManagedContentView.mock.calls.at(-1)?.[0]

  it('hosts the managed view on a namespaced id with the google target', () => {
    render(<GoogleDrivePanel {...baseProps} />)

    expect(lastOptions()).toMatchObject({
      viewId: 'gdrive:pdf-1',
      source: { kind: 'google-web-app', appId: 'gdrive' }
    })
    expect(screen.getByTestId('drive-host')).toBeInTheDocument()
  })

  it('registers the Drive draft footer as its own DOM slot', () => {
    let resolved: HTMLElement | null = null
    const unsubscribe = subscribeDomSlot(AI_DRAFT_DRIVE_SLOT_ID, (element) => {
      resolved = element
    })
    render(<GoogleDrivePanel {...baseProps} />)

    expect(resolved).toBe(screen.getByTestId('drive-ai-draft-slot'))
    expect(resolved).toHaveClass('shrink-0')
    unsubscribe()
  })

  it('stays visible while the divider is being dragged', () => {
    // Regression guard: visibility used to follow `isInteractionBlocked` for the
    // old dock hover too — crossing the divider blanked the whole panel. The
    // resize block only needs the transparent shield over the content; the
    // native view itself stays visible.
    render(<GoogleDrivePanel {...baseProps} isInteractionBlocked />)
    expect(lastOptions().visible).toBe(true)
  })

  it('steps aside while a dialog is open', () => {
    // A native view paints above the DOM, so a modal has to be able to hide it.
    useIsAnyPdfViewOccluded.mockReturnValue(true)
    render(<GoogleDrivePanel {...baseProps} />)
    expect(lastOptions().visible).toBe(false)
  })
})
