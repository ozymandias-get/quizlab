import AddAiModelForm from '@features/settings/ui/models/AddAiModelForm'
import { useHasDirtySettings } from '@features/settings/ui/modal/settingsDirtyGuard'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAddCustomAi } = vi.hoisted(() => ({ mockAddCustomAi: vi.fn() }))

vi.mock('@platform/electron/api/useSettingsAiApi', () => ({
  useAddCustomAi: () => ({ mutateAsync: mockAddCustomAi, isPending: false })
}))

vi.mock('@app/providers', () => ({
  useToastActions: () => ({ showError: vi.fn() })
}))

function DirtyProbe() {
  return <span data-testid="dirty">{String(useHasDirtySettings())}</span>
}

function renderForm(showAddForm = true) {
  return render(
    <>
      <AddAiModelForm
        showAddForm={showAddForm}
        setShowAddForm={vi.fn()}
        onSuccess={vi.fn()}
        t={(key: string) => key}
      />
      <DirtyProbe />
    </>
  )
}

describe('AddAiModelForm unsaved state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reports dirty as soon as a field has content', () => {
    renderForm()
    expect(screen.getByTestId('dirty')).toHaveTextContent('false')

    const [name] = screen.getAllByRole('textbox')
    fireEvent.change(name!, { target: { value: 'My local model' } })
    expect(screen.getByTestId('dirty')).toHaveTextContent('true')

    // Undoing the edit is not a dirty draft.
    fireEvent.change(name!, { target: { value: '' } })
    expect(screen.getByTestId('dirty')).toHaveTextContent('false')
  })

  it('keeps a typed draft when the panel is hidden and shown again', () => {
    const props = {
      setShowAddForm: vi.fn(),
      onSuccess: vi.fn(),
      t: (key: string) => key
    }
    const { rerender } = render(<AddAiModelForm showAddForm {...props} />)

    fireEvent.change(screen.getAllByRole('textbox')[0]!, {
      target: { value: 'Draft model' }
    })

    // Hidden by HeroUI (kept mounted, out of the a11y tree).
    rerender(<AddAiModelForm showAddForm={false} {...props} />)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    rerender(<AddAiModelForm showAddForm {...props} />)
    expect(screen.getAllByRole('textbox')[0]).toHaveValue('Draft model')
  })

  it('binds each label to its field and its validation message', () => {
    renderForm()

    const name = screen.getByLabelText('name')
    expect(name.tagName).toBe('INPUT')
    const url = screen.getByLabelText('url')
    expect(url.tagName).toBe('INPUT')

    fireEvent.blur(name)
    const describedBy = name.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy as string)).toHaveTextContent('error_name_required')
  })

  it('adds a custom AI platform without the retired site flag', async () => {
    mockAddCustomAi.mockResolvedValue({ ok: true, data: { id: 'custom_1' } })
    const onSuccess = vi.fn()
    render(
      <AddAiModelForm
        showAddForm
        setShowAddForm={vi.fn()}
        onSuccess={onSuccess}
        t={(key: string) => key}
      />
    )

    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'My AI' } })
    fireEvent.change(screen.getByLabelText('url'), {
      target: { value: 'https://my-ai.example.com' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'save_platform' }))

    await waitFor(() =>
      expect(mockAddCustomAi).toHaveBeenCalledWith({
        name: 'My AI',
        url: 'https://my-ai.example.com'
      })
    )
    expect(onSuccess).toHaveBeenCalledWith('custom_1')
  })
})
