import { MenuItem, MenuSurface } from '@app/components/ui/menu'
import { useMenuKeyboardNavigation } from '@app/components/ui/useMenuKeyboardNavigation'
import type { Tab } from '@app/providers/ai-context'
import { useContextMenuPosition } from '@shared/hooks'

import { memo, type RefObject } from 'react'
import { createPortal } from 'react-dom'

import type { ContextMenuState } from './types'

interface AiTabContextMenuProps {
  contextMenu: ContextMenuState | null
  contextMenuTab?: Tab
  tabsCount: number
  contextMenuRef: RefObject<HTMLDivElement | null>
  triggerRef?: RefObject<HTMLElement | null>
  tr: (key: string, fallback: string) => string
  onCloseTab: (tabId: string) => void
  onDismiss: () => void
}

function AiTabContextMenu({
  contextMenu,
  contextMenuTab,
  tabsCount,
  contextMenuRef,
  triggerRef,
  tr,
  onCloseTab,
  onDismiss
}: AiTabContextMenuProps) {
  const setContextMenuRef = useMenuKeyboardNavigation(contextMenuRef, {
    onClose: onDismiss,
    triggerRef
  })
  // The strip is the topmost DOM row; opening down would put the menu under the
  // AI page's native view. Opening up keeps it in the strip band.
  const position = useContextMenuPosition(contextMenu, contextMenuRef, true)

  if (!contextMenu || !contextMenuTab) {
    return null
  }

  return createPortal(
    <div
      ref={setContextMenuRef}

      className="z-dropdown fixed"
      style={{
        left: position?.left ?? contextMenu.x,
        top: position?.top ?? contextMenu.y
      }}
    >
      <MenuSurface className="min-w-[160px]">
        <MenuItem
          disabled={tabsCount <= 1}
          onClick={() => {
            onCloseTab(contextMenuTab.id)
            onDismiss()
          }}
        >
          {tr('tab_close', 'Close')}
        </MenuItem>
      </MenuSurface>
    </div>,
    document.body
  )
}

export default memo(AiTabContextMenu)
