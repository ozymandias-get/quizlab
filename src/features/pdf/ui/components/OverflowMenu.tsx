import type { PdfTab } from '@features/pdf/hooks/types'

import { MenuSurface } from '@app/components/ui/menu'
import { useNativeViewOcclusion, useTabOverflowMenu } from '@shared/hooks'
import {
  IconButton,
  ToolbarButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'

import { MoreHorizontal, X } from 'lucide-react'
import {
  memo,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'

interface OverflowMenuProps {
  overflowTabs: PdfTab[]
  getTabLabel: (tab: PdfTab) => string
  getTabIcon: (tab: PdfTab) => React.ReactNode
  tr: (key: string, fallback: string) => string
  onSetActiveTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onOpenContextMenu: (event: ReactMouseEvent, tabId: string) => void
}

function OverflowMenu({
  overflowTabs,
  getTabLabel,
  getTabIcon,
  tr,
  onSetActiveTab,
  onCloseTab,
  onOpenContextMenu
}: OverflowMenuProps) {
  const overflowRef = useRef<HTMLDivElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const { surfaceRef, triggerRef, menuPlacement, menuMaxHeight } = useTabOverflowMenu(isOpen)

  // The list is anchored in the PDF tab strip and can extend over the Drive
  // page's native view. Only the PDF pane steps aside for it; the AI pane and
  // the rest of the app keep their layers.
  useNativeViewOcclusion(isOpen, 'pdf')

  const closeAndRestoreFocus = useCallback(() => {
    setIsOpen(false)
    triggerRef.current?.focus()
  }, [triggerRef])

  useEffect(() => {
    if (!isOpen) return

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (overflowRef.current && !overflowRef.current.contains(target)) {
        setIsOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeAndRestoreFocus()
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    // Escape is captured on `window` so it runs before React Aria's global
    // tooltip handler, which stops keydown propagation at `document` while a
    // tooltip is open (the focused tab button is itself a tooltip trigger).
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [isOpen, closeAndRestoreFocus])

  return (
    <div ref={overflowRef} className="relative ml-auto shrink-0">
      <ToolbarButton
        ref={triggerRef}
        icon={MoreHorizontal}
        tooltip={tr('tab_more', 'More tabs')}
        isActive={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
      />

      {isOpen && (
        <div
          className={`z-dropdown absolute right-0 ${
            menuPlacement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          <MenuSurface
            ref={surfaceRef}
            role="dialog"
            aria-label={tr('tab_more', 'More tabs')}
            className="w-[min(300px,calc(100vw-16px))] min-w-[240px] overflow-y-auto"
            style={{ maxHeight: menuMaxHeight }}
            onKeyDown={(event) => {
              // The dialog sits inside the tablist row, whose roving handler
              // owns ArrowLeft/ArrowRight/Home/End — keep those keys local.
              if (
                event.key === 'ArrowLeft' ||
                event.key === 'ArrowRight' ||
                event.key === 'Home' ||
                event.key === 'End'
              ) {
                event.stopPropagation()
              }
            }}
          >
            {overflowTabs.map((tab) => {
              const label = getTabLabel(tab)
              return (
                <div
                  key={tab.id}
                  role="group"
                  aria-label={label}
                  className="group hover:bg-default flex min-h-8 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors"
                  onContextMenu={(event) => onOpenContextMenu(event, tab.id)}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="focus-visible:ring-focus text-foreground flex min-w-0 flex-1 items-center gap-2 rounded-md text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        onClick={() => {
                          onSetActiveTab(tab.id)
                          setIsOpen(false)
                        }}
                        aria-label={label}
                      >
                        <span className="text-muted group-hover:text-foreground flex shrink-0 items-center transition-colors [&>svg]:h-3.5 [&>svg]:w-3.5">
                          {getTabIcon(tab)}
                        </span>
                        <span className="text-ql-12 text-foreground min-w-0 flex-1 truncate font-medium">
                          {label}
                        </span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{label}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        type="button"
                        size="compact"
                        variant="ghost"
                        aria-label={tr('tab_close', 'Close tab')}
                        className="text-muted hover:border-danger/30 hover:bg-danger/10 hover:text-danger size-7 shrink-0 rounded-md border border-transparent opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                        onClick={() => {
                          onCloseTab(tab.id)
                          setIsOpen(false)
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </IconButton>
                    </TooltipTrigger>
                    <TooltipContent>{tr('tab_close', 'Close tab')}</TooltipContent>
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

export default memo(OverflowMenu)
