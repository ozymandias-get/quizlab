/**
 * The diagnostic report is a snapshot, not a memo. It must be rebuilt when the
 * panel opens so logs written after About mounted are included, and the text
 * copied must be exactly the text the user is looking at.
 */
import { showSuccessMock, toastStoreMockFactory } from '../../toastStoreMock'

import IssueReportCard from '@features/settings/ui/about/IssueReportCard'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const copyMock = vi.fn(async () => true)
let currentReport = 'REPORT_V1'

vi.mock('@shared/hooks/useClipboard', () => ({
  useClipboard: () => ({ copy: copyMock, isCopied: false })
}))

vi.mock('@shared/stores/toastStore', () => toastStoreMockFactory())

vi.mock('@shared/lib/logger', () => ({
  createIssueLogReport: () => currentReport
}))

function renderCard() {
  return render(<IssueReportCard t={(key: string) => key} appVersion="7.6.1" language="en" />)
}

describe('IssueReportCard', () => {
  beforeEach(() => {
    currentReport = 'REPORT_V1'
    copyMock.mockReset()
    copyMock.mockResolvedValue(true)
    showSuccessMock.mockReset()
  })

  it('builds a fresh snapshot when the panel opens and can refresh it', async () => {
    renderCard()
    const trigger = screen.getByRole('button', { name: /report_issue_title/ })

    expect(screen.queryByText('REPORT_V1')).not.toBeInTheDocument()

    fireEvent.click(trigger)
    expect(await screen.findByText('REPORT_V1')).toBeInTheDocument()

    currentReport = 'REPORT_V2'
    fireEvent.click(screen.getByRole('button', { name: /refresh_report/ }))

    expect(await screen.findByText('REPORT_V2')).toBeInTheDocument()

    // Reopening also regenerates instead of keeping the first snapshot.
    fireEvent.click(trigger)
    currentReport = 'REPORT_V3'
    fireEvent.click(trigger)
    expect(await screen.findByText('REPORT_V3')).toBeInTheDocument()
  })

  it('copies exactly the text shown in the preview', async () => {
    renderCard()

    fireEvent.click(screen.getByRole('button', { name: /report_issue_title/ }))
    expect(await screen.findByText('REPORT_V1')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /copy_logs/ }))

    await waitFor(() => expect(copyMock).toHaveBeenCalledWith('REPORT_V1'))
    expect(showSuccessMock).toHaveBeenCalled()
  })

  it('does not report success when the clipboard write fails', async () => {
    copyMock.mockResolvedValue(false)
    renderCard()

    fireEvent.click(screen.getByRole('button', { name: /report_issue_title/ }))
    await screen.findByText('REPORT_V1')

    fireEvent.click(screen.getByRole('button', { name: /copy_logs/ }))

    await waitFor(() => expect(copyMock).toHaveBeenCalledTimes(1))
    expect(showSuccessMock).not.toHaveBeenCalled()
  })
})
