import { memo } from 'react'

/**
 * Matches `AiViewSurface`'s panel frame. Keeping the same border, radius and
 * surface here means the right pane is on screen at the same time as the PDF
 * pane — the surface itself mounts a beat later (idle callback + lazy chunk),
 * and a chrome-less filler made that gap read as a missing panel.
 */
const PANEL_STYLE = {
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-2xl)',
  backgroundColor: 'var(--background-secondary)',
  boxShadow: 'var(--surface-shadow)'
} as const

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
      style={hasPanelChrome ? PANEL_STYLE : undefined}
    />
  )
})

export default PanelLoadingPlaceholder
