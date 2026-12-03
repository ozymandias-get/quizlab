import type { PdfTab } from '@features/pdf/hooks/types'

import { MenuItem, MenuSurface } from '@app/components/ui/menu'
import { useMenuKeyboardNavigation } from '@app/components/ui/useMenuKeyboardNavigation'
import { useContextMenuPosition } from '@shared/hooks'

import { memo, type RefObject, useRef } from 'react'
import { createPortal } from 'react-dom'

interface TabContextMenuProps {
  contextMenu: { tabId: string; x: number; y: number } | null
  tab: PdfTab | undefined
  tr: (key: string, fallback: string) => string
  onCloseTab: (tabId: string) => void
  onDismiss: () => void
  triggerRef?: RefObject<HTMLElement | null>
}

function TabContextMenu({
  contextMenu,
  tab,
  tr,
  onCloseTab,
  onDismiss,
  triggerRef
}: TabContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const setMenuRef = useMenuKeyboardNavigation(menuRef, { onClose: onDismiss, triggerRef })
  // A drive tab renders a managed view under this strip; opening upward keeps
  // the one-item menu in the DOM chrome instead of behind that native page.
  const position = useContextMenuPosition(contextMenu, menuRef, true)

  if (!contextMenu || !tab) return null

  return createPortal(
    <div
      ref={setMenuRef}
      id="tab-context-menu"

      className="z-dropdown fixed"
      style={{
        left: position?.left ?? contextMenu.x,
        top: position?.top ?? contextMenu.y
      }}
    >
      <MenuSurface className="min-w-[160px]">
        <MenuItem
          onClick={() => {
            onCloseTab(tab.id)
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

export default memo(TabContextMenu)
