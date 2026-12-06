import type { AiPlatform, AiSelectorConfig } from '@shared-core/types'
import type { SiteSessionView } from '@shared-core/types/siteSession'

import PlatformDetails from '@features/settings/ui/models/PlatformDetails'
import { resolveSelectorView } from '@features/settings/ui/selectors/selectorView'

import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const t = (key: string, params?: Record<string, string>) =>
  params ? `${key} ${Object.values(params).join(' ')}` : key

const customSite = {
  id: 'custom-ai',
  name: 'Custom AI',
  url: 'https://custom.example.com',
  isCustom: true
} satisfies AiPlatform

const selectors: Record<string, AiSelectorConfig> = {}

function renderDetails(overrides: Partial<ComponentProps<typeof PlatformDetails>> = {}) {
  const site = overrides.site ?? customSite
  return render(
    <PlatformDetails
      aiKey={site.id}
      site={site}
      t={t}
      isEnabled
      isDefault={false}
      isDeleting={false}
      isClearingData={false}
      onSetDefault={vi.fn()}
      onClearData={vi.fn()}
      onDelete={vi.fn()}
      selectorView={resolveSelectorView({
        aiKey: site.id,
        ai: site,
        selectors,
        tabs: [],
        currentAI: null,
        hasContent: false,
        validation: undefined
      })}
      isSavingSelectors={false}
      isDeletingSelectors={false}
      isTestingSelectors={false}
      onOpenSite={vi.fn()}
      onSubmitModeChange={vi.fn()}
      onTestSelectors={vi.fn()}
      onDeleteSelectors={vi.fn()}
      sessionView={null}
      sessionQueryState="ready"
      isGoogleSharedSession={false}
      isSessionBusy={false}
      onToggleSession={vi.fn()}
      onManageGoogleSession={vi.fn()}
      {...overrides}
    />
  )
}

const CHATGPT_SESSION: SiteSessionView = {
  siteId: 'chatgpt',
  labelKey: 'ws_target_chatgpt',
  hostname: 'chatgpt.com',
  kind: 'builtin',
  memberAppIds: ['chatgpt'],
  enabled: true,
  status: 'imported_unverified',
  importedAt: '2026-04-08T10:00:00.000Z',
  lastError: null
}

describe('unified platform details', () => {
  it('keeps default, reset and delete in the General section', () => {
    const onSetDefault = vi.fn()
    const onClearData = vi.fn()
    const onDelete = vi.fn()
    renderDetails({ onSetDefault, onClearData, onDelete })

    fireEvent.click(screen.getByRole('button', { name: 'set_as_default' }))
    expect(onSetDefault).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /reset/ }))
    expect(onClearData).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'delete' }))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('moves focus between sections with the arrow keys and activates with Space', () => {
    renderDetails()
    const general = screen.getByRole('radio', { name: 'ai_platform_tab_general' })
    general.focus()
    fireEvent.keyDown(general, { key: 'ArrowRight', code: 'ArrowRight' })

    const selectors = screen.getByRole('radio', { name: 'ai_platform_tab_selectors' })
    expect(document.activeElement).toBe(selectors)

    fireEvent.keyDown(selectors, { key: ' ', code: 'Space' })
    fireEvent.keyUp(selectors, { key: ' ', code: 'Space' })
    expect(selectors).toHaveAttribute('aria-checked', 'true')
  })

  it('switches to the platform session and keeps its real transfer state', () => {
    const onToggleSession = vi.fn()
    renderDetails({ sessionView: CHATGPT_SESSION, onToggleSession })

    fireEvent.click(screen.getByRole('radio', { name: 'ai_platform_tab_session' }))

    // imported_unverified must stay its own label, never a generic success.
    expect(screen.getByText('ws_status_imported_unverified')).toBeInTheDocument()
    expect(screen.getByText(/ws_last_pull/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: 'ws_toggle_label' }))
    expect(onToggleSession).toHaveBeenCalledWith('chatgpt')
  })

  it('never gives a Google member its own transfer switch', () => {
    const googleView: SiteSessionView = {
      ...CHATGPT_SESSION,
      siteId: 'google',
      labelKey: 'ws_target_google',
      kind: 'google',
      memberAppIds: ['gemini', 'aistudio', 'gdrive', 'notebooklm']
    }
    const onManageGoogleSession = vi.fn()
    renderDetails({
      sessionView: googleView,
      isGoogleSharedSession: true,
      onManageGoogleSession
    })

    fireEvent.click(screen.getByRole('radio', { name: 'ai_platform_tab_session' }))

    expect(screen.getByText('ws_google_shared_member_title')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ws_google_shared_manage_btn' }))
    expect(onManageGoogleSession).toHaveBeenCalledTimes(1)
  })

  it('shows a safe unavailable state instead of a dead control', () => {
    renderDetails()
    fireEvent.click(screen.getByRole('radio', { name: 'ai_platform_tab_session' }))
    expect(screen.getByText('ws_session_unavailable')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  })

  it('does not claim a platform is unsupported while the session list loads', () => {
    renderDetails({ sessionQueryState: 'loading' })
    fireEvent.click(screen.getByRole('radio', { name: 'ai_platform_tab_session' }))

    expect(screen.getByRole('status')).toHaveTextContent('ws_session_loading')
    expect(screen.queryByText('ws_session_unavailable')).not.toBeInTheDocument()
  })

  it('reports a failed session query instead of claiming the platform is unsupported', () => {
    renderDetails({ sessionQueryState: 'error' })
    fireEvent.click(screen.getByRole('radio', { name: 'ai_platform_tab_session' }))

    expect(screen.getByRole('alert')).toHaveTextContent('ws_session_query_error')
    expect(screen.queryByText('ws_session_unavailable')).not.toBeInTheDocument()
  })
})
