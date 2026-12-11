import { WORKSPACE_PANEL_STYLE } from '@shared/ui/panelChrome'

import { memo } from 'react'

interface PanelLoadingPlaceholderProps {
  /** Draw the AI panel's frame while its surface is still loading. */
  withPanelChrome?: boolean
}

/**
 * Neutral stand-in while the AI panel mounts.
 *
 * Deliberately holds no icon or copy: the panel's own loading surface (the
 * opening site's brand mark) belongs to `AiSiteLoader`, and showing a second,
 * different mark here made that first frame look like the wrong site.
 */
const PanelLoadingPlaceholder = memo(function PanelLoadingPlaceholder({
  withPanelChrome: hasPanelChrome = false
}: PanelLoadingPlaceholderProps) {
  return (
    <div
      aria-hidden
      data-testid="panel-loading-placeholder"
      className={hasPanelChrome ? 'h-full w-full' : 'bg-background h-full w-full'}
      style={hasPanelChrome ? WORKSPACE_PANEL_STYLE : undefined}
    />
  )
})

export default PanelLoadingPlaceholder
