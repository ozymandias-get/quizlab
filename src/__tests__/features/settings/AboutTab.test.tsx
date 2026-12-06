/**
 * About must stay app metadata. Cache size and cleanup belong to Storage only;
 * a second copy here previously offered the same destructive action without the
 * Storage tab's result reporting.
 */
import AboutTab from '@features/settings/ui/AboutTab'

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

vi.mock('@ui/components/Icons', () => ({
  InfoIcon: () => <div data-testid="icon-info" />
}))

vi.mock('@features/settings/ui/about/AppInfoSection', () => ({
  default: () => <div data-testid="app-info" />
}))
vi.mock('@features/settings/ui/about/UpdatesCard', () => ({
  default: () => <div data-testid="updates" />
}))
vi.mock('@features/settings/ui/about/RepositoryLink', () => ({
  default: () => <div data-testid="repository" />
}))
vi.mock('@features/settings/ui/about/ShellIntegrationCard', () => ({
  default: () => <div data-testid="shell-integration" />
}))
vi.mock('@features/settings/ui/about/IssueReportCard', () => ({
  default: () => <div data-testid="issue-report" />
}))

describe('AboutTab', () => {
  it('keeps app information but no cache management', () => {
    render(
      <AboutTab
        appVersion="7.6.1"
        updateStatus="idle"
        updateInfo={null}
        checkForUpdates={vi.fn()}
        openReleasesPage={vi.fn()}
      />
    )

    expect(screen.getByTestId('app-info')).toBeInTheDocument()
    expect(screen.getByTestId('updates')).toBeInTheDocument()
    expect(screen.getByTestId('repository')).toBeInTheDocument()
    expect(screen.getByTestId('shell-integration')).toBeInTheDocument()
    expect(screen.getByTestId('issue-report')).toBeInTheDocument()
    expect(screen.queryByText('clear_cache_title')).not.toBeInTheDocument()
    expect(screen.queryByText('clear_cache')).not.toBeInTheDocument()
    expect(screen.queryByText('deep_clean')).not.toBeInTheDocument()
  })
})
