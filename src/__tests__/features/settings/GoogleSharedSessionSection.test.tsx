import type { SiteSessionView } from '@shared-core/types/siteSession'

import GoogleSharedSessionSection from '@features/settings/ui/models/GoogleSharedSessionSection'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const t = (key: string, params?: Record<string, string>) =>
  params ? `${key} ${Object.values(params).join(' ')}` : key

const GOOGLE_VIEW: SiteSessionView = {
  siteId: 'google',
  labelKey: 'ws_target_google',
  hostname: 'gemini.google.com, aistudio.google.com, drive.google.com, notebook.google.com',
  kind: 'google',
  memberAppIds: ['gemini', 'aistudio', 'gdrive', 'notebooklm'],
  enabled: true,
  status: 'imported_unverified',
  importedAt: null,
  lastError: null
}

function renderSection(ui: ReactElement) {
  return rtlRender(<TooltipProvider delayDuration={0}>{ui}</TooltipProvider>)
}

describe('GoogleSharedSessionSection', () => {
  it('keeps the shared section visible while the query loads', () => {
    renderSection(
      <GoogleSharedSessionSection
        view={null}
        queryState="loading"
        isBusy={false}
        onToggle={vi.fn()}
        t={t}
      />
    )

    expect(screen.getByText('ws_google_shared_title')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('ws_session_loading')
    expect(screen.queryByText('ws_session_unavailable')).not.toBeInTheDocument()
  })

  it('reports a failed query without hiding the shared section', () => {
    renderSection(
      <GoogleSharedSessionSection
        view={null}
        queryState="error"
        isBusy={false}
        onToggle={vi.fn()}
        t={t}
      />
    )

    expect(screen.getByText('ws_google_shared_title')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('ws_session_query_error')
  })

  it('renders the one shared row and its real status when data arrives', () => {
    renderSection(
      <GoogleSharedSessionSection
        view={GOOGLE_VIEW}
        queryState="ready"
        isBusy={false}
        onToggle={vi.fn()}
        t={t}
      />
    )

    expect(screen.getByText('ws_status_imported_unverified')).toBeInTheDocument()
    expect(screen.getByRole('switch')).toBeInTheDocument()
  })
})
