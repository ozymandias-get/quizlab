import type { AiPlatform } from '@shared-core/types'

import ModelsTab from '@features/settings/ui/ModelsTab'

import { fireEvent, render, screen } from '@testing-library/react'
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

const aiSites = {
  chatgpt: { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com' },
  claude: { id: 'claude', name: 'Claude', url: 'https://claude.ai' }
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
    toggleModel
  }: {
    modelsList: string[]
    enabledModels: string[]
    toggleModel: (key: string) => void
  }) => (
    <div>
      {modelsList.map((id) => (
        <button key={id} type="button" onClick={() => toggleModel(id)}>
          {`${id}:${enabledModels.includes(id) ? 'on' : 'off'}`}
        </button>
      ))}
    </div>
  )
}))

vi.mock('@features/settings/ui/models/AddAiModelForm', () => ({
  default: () => null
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
})
