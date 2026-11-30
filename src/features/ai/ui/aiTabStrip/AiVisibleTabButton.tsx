import type { Tab } from '@app/providers/ai-context'
import {
  IconButton,
  TabPillContainer,
  TabPillIcon,
  TabPillLabel,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'
import { TAB_ACTIVE_CLASS, TAB_IDLE_CLASS } from '@shared/ui/tabStripChrome'
import { getAiIcon } from '@ui/components/Icons'

import { X } from '@phosphor-icons/react'
import { memo, type MouseEvent as ReactMouseEvent, useCallback, useRef } from 'react'

type AiTabDropSide = 'before' | 'after'

interface AiVisibleTabButtonProps {
  tab: Tab
  label: string
  isActive: boolean
  /** This pill is the one being dragged by the pointer. */
  isDragging: boolean
  /** Where the dragged pill would be inserted relative to this one, or null. */
  dropSide: AiTabDropSide | null
  tr: (key: string, fallback: string) => string
  iconKey?: string
  /** Explicit session signals; callers that do not know them omit them. */
  isStreaming?: boolean
  isSleeping?: boolean
  onSelect: (tabId: string) => void
  onContextMenu: (event: ReactMouseEvent, tabId: string) => void
  onClose: (tabId: string) => void
}

function AiVisibleTabButton({
  tab,
  label,
  isActive,
  isDragging,
  dropSide,
  tr,
  iconKey,
  isStreaming = false,
  isSleeping = false,
  onSelect,
  onContextMenu,
  onClose
}: AiVisibleTabButtonProps) {
  const tabId = tab.id

  // Icons resolve asynchronously from the model registry. Once a tab has shown
  // its real logo, keep that node mounted while a reload re-resolves, so the
  // pill never flickers back to the letter fallback between sessions.
  const iconLookupKey = iconKey || tab.modelId
  const liveIcon = getAiIcon(iconLookupKey)
  const lastIconRef = useRef(liveIcon)
  if (liveIcon) lastIconRef.current = liveIcon
  const tabIcon = liveIcon ?? lastIconRef.current

  const handleClick = useCallback(() => onSelect(tabId), [onSelect, tabId])
  const handleContextMenu = useCallback(
    (event: ReactMouseEvent) => onContextMenu(event, tabId),
    [onContextMenu, tabId]
  )
  const handleClose = useCallback(() => onClose(tabId), [onClose, tabId])

  // The corner dot is decorative and colour-only; a sleeping or streaming tab
  // has to say so in its accessible name too. Mirrors the dock icons' spoken
  // status, and skips the suffix when the label already contains it.
  const spokenStatus = isSleeping
    ? tr('dock_status_sleeping', 'Sleeping')
    : isStreaming
      ? tr('dock_status_generating', 'Generating')
      : null
  const accessibleLabel =
    spokenStatus && !label.includes(spokenStatus) ? `${label}, ${spokenStatus}` : label

  // The close control is a sibling of the tab, not a child: a button nested in
  // `role="tab"` is invalid interactive nesting and screen readers cannot reach
  // it reliably. The wrapper keeps the drag identity and the insertion marker;
  // the pill always reserves the control's space (`pr-10`), so hovering never
  // widens it and the button never paints over the label.
  const dropMarker =
    dropSide === 'before'
      ? 'before:bg-default before:absolute before:inset-y-1 before:-left-0.5 before:z-10 before:w-0.5 before:rounded-full'
      : dropSide === 'after'
        ? 'after:bg-default after:absolute after:inset-y-1 after:-right-0.5 after:z-10 after:w-0.5 after:rounded-full'
        : ''

  return (
    <div
      data-tab-id={tab.id}
      draggable
      className={`group relative cursor-grab active:cursor-grabbing ${
        isDragging ? 'opacity-45' : ''
      } ${dropMarker}`}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <TabPillContainer
            isActive={isActive}
            data-ai-tab=""
            className={isActive ? TAB_ACTIVE_CLASS : TAB_IDLE_CLASS}
            onClick={handleClick}
            onContextMenu={handleContextMenu}
            onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelect(tabId)
              }
            }}
            // Roving tabindex: the active pill is the strip's single tab stop.
            // `AiTabStrip` moves focus with Arrow/Home/End.
            tabIndex={isActive ? 0 : -1}
            aria-label={accessibleLabel}
            // The dot is decorative; an in-progress session is announced through
            // the tab's own busy state, not through a colour.
            aria-busy={isStreaming || undefined}
          >
            <span className="relative flex shrink-0 items-center justify-center">
              <TabPillIcon>
                {tabIcon || (
                  <span className="text-ql-10 font-bold uppercase">{label.charAt(0)}</span>
                )}
              </TabPillIcon>
              {(isStreaming || isActive || isSleeping) && (
                <span
                  aria-hidden
                  data-ai-tab-status={
                    isStreaming ? 'generating' : isSleeping ? 'sleeping' : 'active'
                  }
                  className={`ring-border absolute -right-1 -bottom-1 size-1.5 rounded-full ring-2 ${
                    isStreaming
                      ? 'bg-warning motion-safe:animate-pulse'
                      : isSleeping
                        ? 'bg-border-tertiary'
                        : 'bg-success'
                  }`}
                />
              )}
            </span>

            <TabPillLabel isActive={isActive} data-ai-tab-label="">
              {label}
            </TabPillLabel>
          </TabPillContainer>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>

      <div className="absolute top-1/2 right-1 z-10 flex -translate-y-1/2 items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              type="button"
              size="compact"
              variant="ghost"
              aria-label={tr('tab_close', 'Close')}
              onClick={handleClose}
              className={`text-muted hover:bg-danger/10 hover:text-danger rounded-md border-0 bg-transparent p-0 transition-opacity focus-visible:opacity-100 ${
                isActive
                  ? 'opacity-80 hover:opacity-100'
                  : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:opacity-100'
              }`}
            >
              <X className="h-3.5 w-3.5" />
            </IconButton>
          </TooltipTrigger>
          <TooltipContent side="top">{tr('tab_close', 'Close')}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

export default memo(AiVisibleTabButton)
