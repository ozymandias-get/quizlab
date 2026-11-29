import { cn } from '@shared/lib/uiUtils'
import { Button, IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { ArrowDown, ArrowUp, Check, GripVertical, Pin, Trash2 } from 'lucide-react'
import { type DragEvent, memo } from 'react'

interface PromptItemProps {
  prompt: { id: string; text: string; isDefault?: boolean }
  isSelected: boolean
  onSelect: (id: string) => void
  onDelete: (id: string) => void
  /** Moves this custom prompt to the top of the list. */
  onPin?: (id: string) => void
  /** Enables pointer drag reordering and shows the grip. */
  draggable?: boolean
  /** Pointer drag handlers owned by the parent list. */
  onDragStart?: () => void
  onDragOver?: (event: DragEvent<HTMLDivElement>) => void
  onDragLeave?: (event: DragEvent<HTMLDivElement>) => void
  onDrop?: (event: DragEvent<HTMLDivElement>) => void
  onDragEnd?: () => void
  isDragging?: boolean
  isDragOver?: boolean
  /** Explicit ordering controls (keyboard + assistive) kept alongside drag. */
  onMoveUp?: () => void
  onMoveDown?: () => void
  canMoveUp?: boolean
  canMoveDown?: boolean
  t: (key: string) => string
}

export const PromptItem = memo(function PromptItem({
  prompt,
  isSelected,
  onSelect,
  onDelete,
  onPin,
  draggable = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  isDragging = false,
  isDragOver = false,
  onMoveUp,
  onMoveDown,
  canMoveUp = false,
  canMoveDown = false,
  t
}: PromptItemProps) {
  return (
    // The container only carries pointer drag; selection, pin, delete and the
    // Move up/down buttons remain the keyboard and assistive paths.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      aria-roledescription={draggable ? 'sortable' : undefined}
      className={cn(
        'group motion-normal ease-standard relative flex w-full items-start rounded-lg border transition-colors',
        isSelected
          ? 'border-border-secondary bg-surface-secondary'
          : 'border-border hover:bg-surface-secondary bg-transparent',
        draggable && 'cursor-grab active:cursor-grabbing',
        isDragging && 'opacity-45',
        isDragOver && 'ring-focus/60 ring-2'
      )}
    >
      <Button
        type="button"
        variant="ghost"
        aria-pressed={isSelected}
        onClick={() => onSelect(prompt.id)}
        className={cn(
          'h-auto w-full min-w-0 items-start justify-start gap-3 rounded-lg px-3 py-2.5 text-left whitespace-normal md:h-auto',
          onMoveUp || onMoveDown ? 'pr-28' : 'pr-16'
        )}
      >
        {draggable && (
          <GripVertical
            aria-hidden
            className="text-muted/50 group-hover:text-muted m-0 mt-0.5 -ml-1 h-4 w-4 shrink-0 cursor-grab active:cursor-grabbing"
          />
        )}

        <span
          className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
            isSelected
              ? 'border-accent bg-default text-accent-foreground'
              : 'border-border bg-default group-hover:border-border'
          }`}
        >
          {isSelected && <Check className="m-0 h-2.5 w-2.5" />}
        </span>

        <span className="min-w-0 flex-1">
          <span
            className={`text-ql-13 line-clamp-2 leading-snug ${isSelected ? 'text-foreground font-medium' : 'text-muted'}`}
          >
            {prompt.text}
          </span>
          {prompt.isDefault && (
            <span className="text-ql-11 text-muted mt-1 inline-block">
              {t('prompts_ready_badge')}
            </span>
          )}
        </span>
      </Button>

      <div className="absolute top-2 right-2 flex items-center gap-1">
        {(onMoveUp || onMoveDown) && (
          <>
            <WithTooltip label={t('move_up')}>
              <IconButton
                type="button"
                size="compact"
                variant="ghost"
                disabled={!canMoveUp}
                onClick={() => onMoveUp?.()}
                className="text-muted hover:text-foreground -mt-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100"
                aria-label={t('move_up')}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </IconButton>
            </WithTooltip>
            <WithTooltip label={t('move_down')}>
              <IconButton
                type="button"
                size="compact"
                variant="ghost"
                disabled={!canMoveDown}
                onClick={() => onMoveDown?.()}
                className="text-muted hover:text-foreground -mt-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100"
                aria-label={t('move_down')}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </IconButton>
            </WithTooltip>
          </>
        )}

        {!prompt.isDefault && onPin && (
          <WithTooltip label={t('pin_to_top')}>
            <IconButton
              type="button"
              size="compact"
              variant="ghost"
              onClick={() => onPin(prompt.id)}
              className="text-muted hover:text-accent -mt-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100"
              aria-label={t('pin_to_top')}
            >
              <Pin className="h-3.5 w-3.5" />
            </IconButton>
          </WithTooltip>
        )}

        {!prompt.isDefault && (
          <WithTooltip label={t('delete')}>
            <IconButton
              type="button"
              size="compact"
              variant="ghost"
              onClick={() => onDelete(prompt.id)}
              className="text-muted hover:bg-danger/10 hover:text-danger -mt-0.5 -mr-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100"
              aria-label={t('delete')}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </IconButton>
          </WithTooltip>
        )}
      </div>
    </div>
  )
})
PromptItem.displayName = 'PromptItem'
