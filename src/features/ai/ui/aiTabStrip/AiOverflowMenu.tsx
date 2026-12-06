import { MenuSurface } from '@app/components/ui/menu'
import type { Tab } from '@app/providers/ai-context'
import { useNativeViewOcclusion, useTabOverflowMenu } from '@shared/hooks'
import {
  IconButton,
  ToolbarButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'
import { getAiIcon } from '@ui/components/Icons'

import { MoreHorizontal, X } from 'lucide-react'
import { memo, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'

interface AiOverflowMenuProps {
  overflowTabs: Tab[]
  overflowRef: RefObject<HTMLDivElement | null>
  isOverflowOpen: boolean
  tr: (key: string, fallback: string) => string
  getTabLabel: (tab: Tab) => string
  getIconKey: (tab: Tab) => string
  onToggleOpen: () => void
  /** Explicitly close the menu; never a toggle, so a closing tab cannot reopen it. */
  onCloseMenu: () => void
  onSelectTab: (tabId: string) => void
  onContextMenu: (event: ReactMouseEvent, tabId: string) => void
  onCloseTab: (tabId: string) => void
}

function AiOverflowMenu({
  overflowTabs,
  overflowRef,
  isOverflowOpen,
  tr,
  getTabLabel,
  getIconKey,
  onToggleOpen,
  onCloseMenu,
  onSelectTab,
  onContextMenu,
  onCloseTab
}: AiOverflowMenuProps) {
  const { surfaceRef, triggerRef, menuPlacement, menuMaxHeight } =
    useTabOverflowMenu(isOverflowOpen)

  // Unlike a context menu, a long tab list cannot fit in the strip band. It is
  // anchored under the AI panel's own chrome, so its only visible place is above
  // the managed view; release that view for the open period and restore it
  // immediately on close. Other menu surfaces do not register here.
  useNativeViewOcclusion(isOverflowOpen, 'ai')

  if (overflowTabs.length === 0) {
    return null
  }

  return (
    <div ref={overflowRef} className="relative ml-auto shrink-0">
      <ToolbarButton
        ref={triggerRef}
        icon={MoreHorizontal}
        size="compact"
        tooltip={tr('tab_more', 'More tabs')}
        tooltipSide="top"
        isActive={isOverflowOpen}
        onClick={onToggleOpen}
      />

      {isOverflowOpen && (
        <div
          className={`z-dropdown absolute right-0 ${
            menuPlacement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          <MenuSurface
            ref={surfaceRef}
            role="dialog"
            aria-label={tr('tab_more', 'More tabs')}
            className="w-[min(260px,calc(100vw-16px))] overflow-y-auto"
            style={{ maxHeight: menuMaxHeight }}
          >
            {overflowTabs.map((tab) => {
              const label = getTabLabel(tab)
              return (
                <div
                  key={tab.id}
                  role="group"
                  aria-label={label}
                  className="group hover:bg-default flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 py-1.5 transition-colors"
                  onContextMenu={(event) => onContextMenu(event, tab.id)}
                >
                  <button
                    type="button"
                    className="text-overlay-foreground focus-visible:ring-focus flex min-w-0 flex-1 items-center gap-2 rounded-md text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    onClick={() => onSelectTab(tab.id)}
                    aria-label={label}
                  >
                    <span className="text-muted shrink-0">
                      {getAiIcon(getIconKey(tab)) || (
                        <span className="text-ql-10 font-bold uppercase">{label.charAt(0)}</span>
                      )}
                    </span>
                    <span className="text-ql-12 text-foreground min-w-0 flex-1 truncate">
                      {label}
                    </span>
                  </button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        type="button"
                        size="compact"
                        variant="ghost"
                        aria-label={tr('tab_close', 'Close tab')}
                        className="text-muted hover:text-foreground transition-opacity"
                        onClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          onCloseTab(tab.id)
                          onCloseMenu()
                        }}
                      >
                        <X className="h-3 w-3" />
                      </IconButton>
                    </TooltipTrigger>
                    <TooltipContent side="top">{tr('tab_close', 'Close tab')}</TooltipContent>
                  </Tooltip>
                </div>
              )
            })}
          </MenuSurface>
        </div>
      )}
    </div>
  )
}

export default memo(AiOverflowMenu)
