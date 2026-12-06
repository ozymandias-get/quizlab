import type { SiteSessionView } from '@shared-core/types/siteSession'
import { WEB_AI_REGISTRY } from '@platform/electron/web-ai-registry'

import BottomBarSettingsTab from '@features/settings/ui/BottomBarSettingsTab'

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
let mockEnabledModels: string[] = []
let mockVisibility: Record<string, boolean> = {}
const mockSetVisibleModel = vi.fn()
const mockSetEnabledModels = vi.fn()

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

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

vi.mock('@app/providers', () => ({
  useAppearance: (selector: (state: unknown) => unknown) =>
    selector({
      visibleTools: {},
      visibleModels: mockVisibility,
      setVisibleTool: vi.fn(),
      setVisibleModel: mockSetVisibleModel
    })
}))

vi.mock('@app/providers/ai-context', () => ({
  useAiModelsCatalog: () => ({ enabledModels: mockEnabledModels, aiSites: WEB_AI_REGISTRY }),
  useAiModelActions: () => ({ setEnabledModels: mockSetEnabledModels })
}))

describe('BottomBarSettingsTab', () => {
  beforeEach(() => {
    mockViews = []
    mockEnabledModels = []
    mockVisibility = {}
    mockSetVisibleModel.mockClear()
    mockSetEnabledModels.mockClear()
  })

  it('hides the site session tool while no site imports a session', () => {
    render(<BottomBarSettingsTab />)
    expect(screen.queryByText('tool_site_sessions')).not.toBeInTheDocument()
  })

  it('offers the site session tool once a site imports a session', () => {
    mockViews = [{ ...SIGNED_OUT_VIEW, enabled: true }]

    render(<BottomBarSettingsTab />)
    expect(screen.getByText('tool_site_sessions')).toBeInTheDocument()
  })

  it('names every tool visibility switch after its row', () => {
    render(<BottomBarSettingsTab />)
    // The row title is a sibling <label>, not an association: without the
    // explicit name a screen reader announced every switch as just "switch".
    for (const name of ['tool_settings', 'tool_swap', 'tool_pdf_focus', 'tool_ai_focus']) {
      expect(screen.getByRole('switch', { name })).toBeInTheDocument()
    }
  })

  it('hides the manual icon-limit slider; capacity is automatic', () => {
    mockEnabledModels = ['chatgpt', 'poe']
    render(<BottomBarSettingsTab />)

    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    expect(screen.queryByText('bottom_bar_max_icons')).not.toBeInTheDocument()
  })

  it('keeps an enabled catalogue service hidden until its shortcut is selected', () => {
    mockEnabledModels = ['chatgpt', 'poe']
    const { unmount } = render(<BottomBarSettingsTab />)
    expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'true')
    const poe = screen.getByRole('switch', { name: 'Poe' })
    expect(poe).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(poe)
    expect(mockSetVisibleModel).toHaveBeenCalledWith('poe', true)
    mockVisibility = { poe: true }
    unmount()
    render(<BottomBarSettingsTab />)
    expect(screen.getByRole('switch', { name: 'Poe' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('switch', { name: 'Poe' }))
    expect(mockSetVisibleModel).toHaveBeenLastCalledWith('poe', false)
  })

  it('reorders models by pointer drag, not only with the arrow buttons', () => {
    mockEnabledModels = ['chatgpt', 'poe', 'claude']
    render(<BottomBarSettingsTab />)

    const rows = screen.getAllByRole('listitem')
    fireEvent.dragStart(rows[0])
    fireEvent.dragOver(rows[2])
    fireEvent.drop(rows[2])

    expect(mockSetEnabledModels).toHaveBeenCalledWith(['poe', 'claude', 'chatgpt'])
  })

  it('still reorders models with the arrow buttons', () => {
    mockEnabledModels = ['chatgpt', 'poe']
    render(<BottomBarSettingsTab />)

    fireEvent.click(screen.getAllByRole('button', { name: 'move_down' })[0])

    expect(mockSetEnabledModels).toHaveBeenCalledWith(['poe', 'chatgpt'])
  })
})
