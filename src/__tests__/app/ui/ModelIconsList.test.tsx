import { ModelIconsList } from '@app/ui/BottomBar/FloatingDockToolButtons'
import { WEB_AI_REGISTRY } from '@platform/electron/web-ai-registry'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let mockEnabled = Object.keys(WEB_AI_REGISTRY)
let mockFavorites: string[] = []
const mockOpenWorkspace = vi.fn()

vi.mock('@features/pdf', () => ({ usePdfTabStore: vi.fn() }))
vi.mock('@platform/electron/api/useSiteSessionApi', () => ({
  useSiteSessionListQuery: vi.fn(),
  hasEnabledSiteSession: vi.fn(),
  hasSiteSessionNeedingAttention: vi.fn()
}))
vi.mock('@app/providers', () => ({
  useAppearance: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ toggleLayoutSwap: vi.fn(), isLayoutSwapped: false, toggleFocusMode: vi.fn() }),
  useAppToolActions: vi.fn()
}))
vi.mock('@app/providers/ai-context', () => ({
  useAiModelsCatalog: () => ({
    enabledModels: mockEnabled,
    favoriteModels: mockFavorites,
    aiSites: WEB_AI_REGISTRY
  }),
  useAiTabActions: () => ({ openAiWorkspace: mockOpenWorkspace }),
  useAiTabsSliceState: () => ({ tabs: [], activeTabId: '' })
}))
vi.mock('@app/ui/BottomBar/FloatingDockIcon', () => ({
  FloatingDockIcon: ({
    title,
    children,
    onClick
  }: {
    title: string
    children: ReactNode
    onClick: () => void
  }) => (
    <button aria-label={title} onClick={onClick}>
      {children}
    </button>
  )
}))

const allVisible = () =>
  Object.fromEntries(Object.keys(WEB_AI_REGISTRY).map((id) => [id, true] as const))

describe('catalogue dock shortcuts', () => {
  beforeEach(() => {
    mockEnabled = Object.keys(WEB_AI_REGISTRY)
    mockFavorites = []
    mockOpenWorkspace.mockClear()
  })

  it('mounts every selected shortcut and reports the measured row capacity', () => {
    const { container } = render(
      <ModelIconsList visibleModels={allVisible()} availableHeight={76} />
    )

    expect(screen.getAllByRole('button')).toHaveLength(mockEnabled.length)
    const viewport = container.firstElementChild as HTMLElement
    expect(viewport).toHaveClass('overflow-y-auto')
    expect(viewport.dataset.dockCapacity).toBe('2')
    expect(viewport.style.maxHeight).toBe('76px')
  })

  it('changes capacity with the available height without changing the shortcut set', () => {
    const { container, rerender } = render(
      <ModelIconsList visibleModels={allVisible()} availableHeight={40} />
    )
    const viewport = container.firstElementChild as HTMLElement
    const count = screen.getAllByRole('button').length

    expect(viewport.dataset.dockCapacity).toBe('1')
    expect(viewport.style.maxHeight).toBe('40px')

    rerender(<ModelIconsList visibleModels={allVisible()} availableHeight={112} />)

    expect(viewport.dataset.dockCapacity).toBe('3')
    expect(viewport.style.maxHeight).toBe('112px')
    expect(screen.getAllByRole('button')).toHaveLength(count)
  })

  it('keeps a service hidden until its shortcut is selected', () => {
    mockEnabled = ['chatgpt', 'poe', 'you']
    const { unmount } = render(
      <ModelIconsList visibleModels={{ poe: false, you: false }} availableHeight={112} />
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)

    unmount()
    render(<ModelIconsList visibleModels={{ poe: true, you: false }} availableHeight={112} />)
    expect(screen.getByRole('button', { name: 'Poe' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'You.com' })).not.toBeInTheDocument()
  })

  it('prioritizes favorites and keeps every favorite reachable past the visible rows', () => {
    mockFavorites = ['poe', 'you', 'lumo', 'venice', 'pi', 'character']
    const { container } = render(
      <ModelIconsList visibleModels={allVisible()} availableHeight={40} />
    )

    expect(
      screen
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'))
        .slice(0, 6)
    ).toEqual(['Poe', 'You.com', 'Lumo', 'Venice', 'Pi', 'Character.AI'])
    // One visible row, six mounted shortcuts: the rest stay reachable by scroll.
    expect((container.firstElementChild as HTMLElement).dataset.dockCapacity).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Character.AI' }))
    expect(mockOpenWorkspace).toHaveBeenCalledWith('character')
  })
})
