import type { AiPlatform } from '@shared-core/types'

import ModelsTab from '@features/settings/ui/ModelsTab'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { MouseEvent, ReactNode } from 'react'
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
  chatgpt: { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com' },
  claude: { id: 'claude', name: 'Claude', url: 'https://claude.ai' },
  [CUSTOM_ID]: {
    id: CUSTOM_ID,
    name: 'Custom AI',
    url: 'https://custom.example.com',
    isCustom: true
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
    handleDeleteAi
  }: {
    modelsList: string[]
    enabledModels: string[]
    toggleModel: (key: string) => void
    handleDeleteAi: (event: MouseEvent, id: string, name: string) => Promise<void>
  }) => (
    <div>
      {modelsList.map((id) => (
        <div key={id}>
          <button type="button" onClick={() => toggleModel(id)}>
            {`${id}:${enabledModels.includes(id) ? 'on' : 'off'}`}
          </button>
          <button type="button" onClick={(event) => void handleDeleteAi(event, id, id)}>
            {`delete:${id}`}
          </button>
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

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('AI platforms tab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    catalog.enabledModels = ['chatgpt']
    catalog.defaultAiModel = 'chatgpt'
  })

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

  it('moves to one safe fallback when the last enabled custom platform is deleted', async () => {
    catalog.enabledModels = [CUSTOM_ID]
    catalog.defaultAiModel = CUSTOM_ID
    mocks.confirm.mockResolvedValue(true)
    mocks.deleteCustomAi.mockResolvedValue(true)
    render(<ModelsTab />)

    fireEvent.click(screen.getByRole('button', { name: `delete:${CUSTOM_ID}` }))

    await waitFor(() => expect(mocks.deleteCustomAi).toHaveBeenCalledWith(CUSTOM_ID))
    expect(mocks.setEnabledModels).toHaveBeenCalledWith(['chatgpt'])
    expect(mocks.setDefaultAiModel).toHaveBeenCalledWith('chatgpt')
  })
})
