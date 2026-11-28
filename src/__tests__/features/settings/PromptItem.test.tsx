import { PromptItem } from '@features/settings/ui/prompts/PromptItem'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const t = (key: string) => key

describe('PromptItem ordering', () => {
  it('wires pointer drag handlers declared by the parent list', () => {
    const onDragStart = vi.fn()
    const onDragOver = vi.fn()
    const onDrop = vi.fn()
    const onDragEnd = vi.fn()
    render(
      <PromptItem
        prompt={{ id: 'p1', text: 'Explain this' }}
        isSelected={false}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        draggable
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
        t={t}
      />
    )
    const container = screen.getByText('Explain this').closest('div[draggable]')
    expect(container).not.toBeNull()
    expect(container).toHaveAttribute('draggable', 'true')
    expect(container).toHaveAttribute('aria-roledescription', 'sortable')

    fireEvent.dragStart(container as HTMLElement)
    fireEvent.dragOver(container as HTMLElement)
    fireEvent.drop(container as HTMLElement)
    fireEvent.dragEnd(container as HTMLElement)

    expect(onDragStart).toHaveBeenCalledTimes(1)
    expect(onDragOver).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDragEnd).toHaveBeenCalledTimes(1)
  })

  it('keeps the arrow buttons as the keyboard order controls', () => {
    const onMoveUp = vi.fn()
    const onMoveDown = vi.fn()
    render(
      <PromptItem
        prompt={{ id: 'p1', text: 'Explain this' }}
        isSelected={false}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        canMoveUp
        canMoveDown
        t={t}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'move_up' }))
    fireEvent.click(screen.getByRole('button', { name: 'move_down' }))

    expect(onMoveUp).toHaveBeenCalledTimes(1)
    expect(onMoveDown).toHaveBeenCalledTimes(1)
  })

  it('deletes by id without needing a mouse event', () => {
    const onDelete = vi.fn()
    render(
      <PromptItem
        prompt={{ id: 'p1', text: 'Explain this' }}
        isSelected={false}
        onSelect={vi.fn()}
        onDelete={onDelete}
        t={t}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'delete' }))

    expect(onDelete).toHaveBeenCalledWith('p1')
  })
})
