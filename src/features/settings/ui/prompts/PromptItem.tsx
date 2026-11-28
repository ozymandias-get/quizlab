import { IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { ArrowDown, ArrowUp, Check, GripVertical, Pin, Trash2 } from 'lucide-react'
import { memo, type MouseEvent } from 'react'

interface PromptItemProps {
  prompt: { id: string; text: string; isDefault?: boolean }
  isSelected: boolean
  onSelect: (id: string) => void
  onDelete: (e: MouseEvent, id: string) => void
  /** Moves this custom prompt to the top of the list. */
  onPin?: (id: string) => void
  /** Shows the drag grip used by the reorderable list. */
  draggable?: boolean
  /** Explicit ordering controls (keyboard + mouse), replacing drag reordering. */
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
  onMoveUp,
  onMoveDown,
  canMoveUp = false,
  canMoveDown = false,
  t
}: PromptItemProps) {
  return (
    <div
      className={`group relative flex w-full items-start rounded-lg border transition-colors ${
        isSelected ? 'border-border bg-default' : 'border-border hover:bg-default bg-transparent'
      }`}
    >
      <button
        type="button"
        aria-pressed={isSelected}
        onClick={() => onSelect(prompt.id)}
        className={`focus-visible:ring-focus/70 flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-left focus-visible:ring-2 focus-visible:outline-none ${
          onMoveUp || onMoveDown ? 'pr-28' : 'pr-16'
        }`}
      >
        {draggable && (
          <GripVertical
            aria-hidden
            className="text-muted/50 group-hover:text-muted mt-0.5 -ml-1 h-4 w-4 shrink-0 cursor-grab active:cursor-grabbing"
          />
        )}

        <span
          className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
            isSelected
              ? 'border-accent bg-default text-accent-foreground'
              : 'border-border bg-default group-hover:border-border'
          }`}
        >
          {isSelected && <Check className="h-2.5 w-2.5" />}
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
      </button>

      <div className="absolute top-2 right-2 flex items-center gap-1">
        {(onMoveUp || onMoveDown) && (
          <>
            <WithTooltip label={t('move_up')}>
              <IconButton
                type="button"
                size="compact"
                variant="ghost"
                disabled={!canMoveUp}
                onClick={(event) => {
                  event.stopPropagation()
                  onMoveUp?.()
                }}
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
                onClick={(event) => {
                  event.stopPropagation()
                  onMoveDown?.()
                }}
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
              onClick={(e) => {
                e.stopPropagation()
                onPin(prompt.id)
              }}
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
              onClick={(e) => {
                e.stopPropagation()
                onDelete(e as unknown as MouseEvent, prompt.id)
              }}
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
