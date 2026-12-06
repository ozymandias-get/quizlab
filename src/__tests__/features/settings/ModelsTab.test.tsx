import type { AiPlatform } from '@shared-core/types'
import { GOOGLE_AI_WEB_SESSION_PARTITION } from '@shared-core/constants/googleAiWebApps'

import ModelsTab from '@features/settings/ui/ModelsTab'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  setEnabledModels: vi.fn(),
  setDefaultAiModel: vi.fn(),
  toggleFavoriteModel: vi.fn(),
  deleteCustomAi: vi.fn(),
  clearAiModelData: vi.fn(),
  reloadActiveContent: vi.fn(),
  showError: vi.fn(),
  confirm: vi.fn()
}))

const CUSTOM_ID = 'custom_11111111-1111-4111-8111-111111111111'

const aiSites = {
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com',
    partition: 'persist:ai_chatgpt'
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    url: 'https://claude.ai',
    partition: 'persist:ai_claude'
  },
  [CUSTOM_ID]: {
    id: CUSTOM_ID,
    name: 'Custom AI',
    url: 'https://custom.example.com',
    partition: 'persist:ai_custom',
    isCustom: true
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/app',
    partition: GOOGLE_AI_WEB_SESSION_PARTITION
  }
} satisfies Record<string, AiPlatform>

const catalog = vi.hoisted(() => ({
  enabledModels: [] as string[],
  defaultAiModel: 'chatgpt'
}))

vi.mock('@platform/electron/api/useSettingsAiApi', () => ({
  useDeleteCustomAi: () => ({ mutateAsync: mocks.deleteCustomAi, isPending: false }),
  useClearAiModelData: () => ({ mutateAsync: mocks.clearAiModelData, isPending: false })
}))

vi.mock('@app/providers', () => ({
  useToastActions: () => ({ showError: mocks.showError })
}))

vi.mock('@app/providers/ai-context', () => ({
  useAiModelsCatalog: () => ({
    enabledModels: catalog.enabledModels,
    favoriteModels: [],
    aiSites,
    defaultAiModel: catalog.defaultAiModel
  }),
  useAiModelActions: () => ({
    setEnabledModels: mocks.setEnabledModels,
    setDefaultAiModel: mocks.setDefaultAiModel,
    toggleFavoriteModel: mocks.toggleFavoriteModel
  }),
  useAiContentHostActions: () => ({ reloadActiveContent: mocks.reloadActiveContent })
}))

vi.mock('@shared/hooks', () => ({
  useConfirmDialog: () => ({ confirm: mocks.confirm, props: {} })
}))

vi.mock('@app/components/ui/confirm-dialog', () => ({
  ConfirmDialog: () => null
}))

vi.mock('@features/settings/ui/models/AiModelList', () => ({
  default: ({
    modelsList,
    enabledModels,
    toggleModel,
    expandedPlatformId,
    exitingPlatformIds = [],
    onToggleExpanded,
    onCloseAnimationEnd,
    renderDetails
  }: {
    modelsList: string[]
    enabledModels: string[]
    toggleModel: (key: string) => void
    expandedPlatformId?: string | null
    exitingPlatformIds?: string[]
    onToggleExpanded?: (key: string) => void
    onCloseAnimationEnd?: (key: string) => void
    renderDetails?: (key: string) => ReactNode
  }) => (
    <div>
      <span>{`open:${expandedPlatformId ?? ''}`}</span>
      <span>{`exiting:${exitingPlatformIds.join(',')}`}</span>
      {modelsList.map((id) => (
        <div key={id}>
          <button type="button" onClick={() => toggleModel(id)}>
            {`${id}:${enabledModels.includes(id) ? 'on' : 'off'}`}
          </button>
          <button type="button" onClick={() => onToggleExpanded?.(id)}>
            {`expand:${id}`}
          </button>
          <button type="button" onClick={() => onCloseAnimationEnd?.(id)}>
            {`exit-end:${id}`}
          </button>
          {(expandedPlatformId === id || exitingPlatformIds.includes(id)) && renderDetails ? (
            <>
              <span>{`details:${id}`}</span>
              {renderDetails(id)}
            </>
          ) : null}
        </div>
      ))}
    </div>
  )
}))

vi.mock('@features/settings/ui/models/AddAiModelForm', () => ({
  default: () => null
}))

vi.mock('@features/settings/ui/models/ChromeIntegrationSection', () => ({ default: () => null }))
vi.mock('@features/settings/ui/models/GoogleSharedSessionSection', () => ({ default: () => null }))

const sessionStub = vi.hoisted(() => ({
  t: (key: string) => key,
  views: [],
  queryState: 'ready' as const,
  isBusy: false,
  canClearAll: false,
  clearProgress: null,
  failedClearSites: [],
  onClearAll: vi.fn(),
  onRetryFailedClear: vi.fn(),
  confirmProps: { isOpen: false, onConfirm: vi.fn(), onCancel: vi.fn(), title: '' },
  riskItems: [],
  mitigationItems: [],
  pairingOpen: false,
  openPairing: vi.fn(),
  closePairing: vi.fn(),
  onToggle: vi.fn()
}))

const selectorStub = vi.hoisted(() => ({
  t: (key: string) => key,
  tabs: [],
  currentAI: null,
  hasContent: false,
  selectors: {},
  validationState: {},
  isSaving: false,
  isDeleting: false,
  isTesting: false,
  handleOpenSite: vi.fn(),
  handleSubmitModeChange: vi.fn(),
  handleTestSelectors: vi.fn(),
  handleDeleteSelectors: vi.fn()
}))

vi.mock('@features/settings/ui/siteSessions/useSiteSessionsState', () => ({
  useSiteSessionsState: () => sessionStub
}))

vi.mock('@features/settings/ui/selectors/hooks/useSelectorsTabController', () => ({
  useSelectorsTabController: () => selectorStub
}))

vi.mock('@features/settings/ui/shared/SettingsCollectionTabShell', () => ({
  default: ({ list }: { list: ReactNode }) => <div>{list}</div>
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

describe('AI platforms tab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    catalog.enabledModels = ['chatgpt']
    catalog.defaultAiModel = 'chatgpt'
    mocks.confirm.mockResolvedValue(true)
    mocks.deleteCustomAi.mockResolvedValue(true)
    mocks.clearAiModelData.mockResolvedValue(true)
  })

  function openPlatform(id: string) {
    fireEvent.click(screen.getByRole('button', { name: `expand:${id}` }))
  }

  it('keeps the last enabled AI platform switched on', () => {
    render(<ModelsTab />)

    fireEvent.click(screen.getByRole('button', { name: 'chatgpt:on' }))

    expect(mocks.setEnabledModels).not.toHaveBeenCalled()
  })

  it('does not let a stale id hide the fact that only one real platform is enabled', () => {
    catalog.enabledModels = ['youtube', 'chatgpt']
    render(<ModelsTab />)

    fireEvent.click(screen.getByRole('button', { name: 'chatgpt:on' }))

    expect(mocks.setEnabledModels).not.toHaveBeenCalled()
  })

  it('moves the default to the next enabled platform when the current default is disabled', () => {
    catalog.enabledModels = ['chatgpt', 'claude']
    render(<ModelsTab />)

    fireEvent.click(screen.getByRole('button', { name: 'chatgpt:on' }))

    expect(mocks.setEnabledModels).toHaveBeenCalledWith(['claude'])
    expect(mocks.setDefaultAiModel).toHaveBeenCalledWith('claude')
  })

  it('disables a non-default platform while another one stays enabled', () => {
    catalog.enabledModels = ['chatgpt', 'claude']
    catalog.defaultAiModel = 'chatgpt'
    render(<ModelsTab />)

    fireEvent.click(screen.getByRole('button', { name: 'claude:on' }))

    expect(mocks.setEnabledModels).toHaveBeenCalledWith(['chatgpt'])
    expect(mocks.setDefaultAiModel).not.toHaveBeenCalled()
  })

  it('keeps every interrupted close alive while only the newest platform is open', () => {
    render(<ModelsTab />)

    openPlatform('chatgpt')
    expect(screen.getByText('open:chatgpt')).toBeInTheDocument()
    expect(screen.getByText('exiting:')).toBeInTheDocument()

    openPlatform('gemini')
    expect(screen.getByText('open:gemini')).toBeInTheDocument()
    expect(screen.getByText('exiting:chatgpt')).toBeInTheDocument()
    expect(screen.getByText('details:chatgpt')).toBeInTheDocument()

    // Claude opens before ChatGPT's close animation has completed.
    openPlatform('claude')
    expect(screen.getByText('open:claude')).toBeInTheDocument()
    expect(screen.getByText('exiting:chatgpt,gemini')).toBeInTheDocument()
    expect(screen.getByText('details:chatgpt')).toBeInTheDocument()
    expect(screen.getByText('details:gemini')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'exit-end:chatgpt' }))
    expect(screen.getByText('exiting:gemini')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'exit-end:gemini' }))
    expect(screen.getByText('exiting:')).toBeInTheDocument()
  })

  it('cancels the old close when a row is reopened during its animation', () => {
    render(<ModelsTab />)

    openPlatform('chatgpt')
    openPlatform('gemini')
    expect(screen.getByText('exiting:chatgpt')).toBeInTheDocument()

    // Reopen ChatGPT while its close is still in flight.
    openPlatform('chatgpt')

    expect(screen.getByText('open:chatgpt')).toBeInTheDocument()
    expect(screen.getByText('exiting:gemini')).toBeInTheDocument()

    // The completed close of Gemini must not affect the freshly opened row.
    fireEvent.click(screen.getByRole('button', { name: 'exit-end:gemini' }))
    expect(screen.getByText('open:chatgpt')).toBeInTheDocument()
    expect(screen.getByText('details:chatgpt')).toBeInTheDocument()
  })

  it('sets the default platform from the General section', () => {
    catalog.defaultAiModel = 'claude'
    render(<ModelsTab />)

    openPlatform('chatgpt')
    fireEvent.click(screen.getByRole('button', { name: 'set_as_default' }))

    expect(mocks.setDefaultAiModel).toHaveBeenCalledWith('chatgpt')
    expect(mocks.setEnabledModels).not.toHaveBeenCalled()
  })

  it('moves to one safe fallback when the last enabled custom platform is deleted', async () => {
    catalog.enabledModels = [CUSTOM_ID]
    catalog.defaultAiModel = CUSTOM_ID
    render(<ModelsTab />)

    openPlatform(CUSTOM_ID)
    fireEvent.click(screen.getByRole('button', { name: 'delete' }))

    await waitFor(() => expect(mocks.deleteCustomAi).toHaveBeenCalledWith(CUSTOM_ID))
    expect(mocks.setEnabledModels).toHaveBeenCalledWith(['chatgpt'])
    expect(mocks.setDefaultAiModel).toHaveBeenCalledWith('chatgpt')
  })

  it('resets a normal platform with its own id and partition', async () => {
    render(<ModelsTab />)

    openPlatform('chatgpt')
    fireEvent.click(screen.getByRole('button', { name: /reset/ }))

    await waitFor(() =>
      expect(mocks.clearAiModelData).toHaveBeenCalledWith({
        id: 'chatgpt',
        partition: 'persist:ai_chatgpt'
      })
    )
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'confirm_clear_ai_model_data ChatGPT' })
    )
  })

  it('names every shared Google app in the destructive confirmation', async () => {
    render(<ModelsTab />)

    openPlatform('gemini')
    fireEvent.click(screen.getByRole('button', { name: /reset/ }))

    await waitFor(() =>
      expect(mocks.clearAiModelData).toHaveBeenCalledWith({
        id: 'gemini',
        partition: GOOGLE_AI_WEB_SESSION_PARTITION
      })
    )
    const title = mocks.confirm.mock.calls[0][0].title as string
    expect(title).toContain('confirm_clear_ai_model_data_google Gemini')
    expect(title).toContain('Gemini, AI Studio, Google Drive, NotebookLM')
  })

  it('does not send a reset request when the confirmation is dismissed', async () => {
    mocks.confirm.mockResolvedValue(false)
    render(<ModelsTab />)

    openPlatform('chatgpt')
    fireEvent.click(screen.getByRole('button', { name: /reset/ }))

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    expect(mocks.clearAiModelData).not.toHaveBeenCalled()
  })
})
