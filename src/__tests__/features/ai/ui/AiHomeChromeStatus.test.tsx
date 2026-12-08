import { reactI18nextMockFactory } from '../../../reactI18nextMock'

import type { SiteSessionView } from '@shared-core/types/siteSession'

import AiHomeChromeStatus from '@features/ai/ui/home/AiHomeChromeStatus'

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SIGNED_OUT_VIEW: SiteSessionView = {
  siteId: 'chatgpt',
  labelKey: 'ws_target_chatgpt',
  hostname: 'chatgpt.com',
  kind: 'builtin',
  memberAppIds: ['chatgpt'],
  enabled: false,
  status: 'signed_out',
  importedAt: null,
  lastError: null
}

let mockViews: SiteSessionView[] = []

vi.mock('@platform/electron/api/useSiteSessionApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/electron/api/useSiteSessionApi')>()
  return {
    ...actual,
    useSiteSessionListQuery: () => ({
      data: { views: mockViews, extensionConnected: true, extensionVersionOk: true },
      isLoading: false
    })
  }
})

vi.mock('react-i18next', () => reactI18nextMockFactory())

describe('AiHomeChromeStatus', () => {
  beforeEach(() => {
    mockViews = []
  })

  const renderStatus = (onOpenSettings = vi.fn()) =>
    render(<AiHomeChromeStatus onOpenSettings={onOpenSettings} />)

  it('stays hidden while no site imports a session', () => {
    renderStatus()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('opens the AI Platforms settings when clicked', () => {
    mockViews = [{ ...SIGNED_OUT_VIEW, enabled: true }]
    const onOpenSettings = vi.fn()

    renderStatus(onOpenSettings)
    fireEvent.click(screen.getByRole('button', { name: /ws_toolbar_title/ }))

    expect(onOpenSettings).toHaveBeenCalledWith('models')
  })

  it('asks for attention when a site that imports a session cannot work', () => {
    mockViews = [{ ...SIGNED_OUT_VIEW, enabled: true, status: 'permission_missing' }]

    renderStatus()

    expect(screen.getByRole('button', { name: /ws_toolbar_attention/ })).toBeInTheDocument()
  })

  it('asks for attention when Chrome has no session for the site', () => {
    mockViews = [{ ...SIGNED_OUT_VIEW, enabled: true, status: 'no_cookies_in_browser' }]

    renderStatus()

    expect(screen.getByRole('button', { name: /ws_toolbar_attention/ })).toBeInTheDocument()
  })

  it('stays quiet about a site whose import is off', () => {
    mockViews = [
      { ...SIGNED_OUT_VIEW, enabled: true, status: 'imported' },
      {
        ...SIGNED_OUT_VIEW,
        siteId: 'claude',
        enabled: false,
        status: 'permission_missing'
      }
    ]

    renderStatus()

    expect(screen.getByRole('button', { name: /ws_toolbar_title/ })).toBeInTheDocument()
  })
})
