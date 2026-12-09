import { reactI18nextParamsMockFactory } from '../../reactI18nextMock'

import GoogleSharedSessionSection from '@features/settings/ui/models/GoogleSharedSessionSection'
import { TooltipProvider } from '@shared/ui/components/primitives'

import type { SiteSessionQueryState } from '@features/settings/ui/siteSessions/types'
import { render as rtlRender, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => reactI18nextParamsMockFactory())

const t = (key: string, params?: Record<string, string>) =>
  params ? `${key} ${Object.values(params).join(' ')}` : key

function renderSection(queryState: SiteSessionQueryState) {
  return rtlRender(
    <TooltipProvider delayDuration={0}>
      <GoogleSharedSessionSection
        view={null}
        queryState={queryState}
        isBusy={false}
        onToggle={vi.fn()}
        t={t}
      />
    </TooltipProvider>
  )
}

describe('GoogleSharedSessionSection', () => {
  it('keeps the shared section visible while the query loads', () => {
    renderSection('loading')

    expect(screen.getByText('ws_google_shared_title')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('ws_session_loading')
    expect(screen.queryByText('ws_session_unavailable')).not.toBeInTheDocument()
  })

  it('reports a failed query without hiding the shared section', () => {
    renderSection('error')

    expect(screen.getByText('ws_google_shared_title')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('ws_session_query_error')
  })
})
