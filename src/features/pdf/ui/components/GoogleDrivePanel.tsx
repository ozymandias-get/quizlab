import { useToastActions } from '@app/providers'
import { useIsAnyPdfViewOccluded } from '@shared/hooks'
import { useManagedContentView } from '@shared/hooks/aiContent/useManagedContentView'
import { registerDomSlot, unregisterDomSlot } from '@shared/lib/domSlot'
import { useDockHovered } from '@shared/stores/dockHoverStore'
import { Button } from '@shared/ui/components/primitives'
import { getAiIcon, RefreshIcon } from '@ui/components/Icons'

import { Skeleton } from '@heroui/react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { AI_DRAFT_DRIVE_SLOT_ID } from './PdfDraftSlot'

/** Stable keys for the loading skeleton's placeholder cards. */
const SKELETON_ROWS = ['one', 'two', 'three', 'four', 'five', 'six'] as const

interface GoogleDrivePanelProps {
  tabId: string
  /** Entry URL; the manager validates it against the Google session partition. */
  webviewUrl?: string
  title: string
  description: string
  reloadLabel: string
  isInteractionBlocked: boolean
}

/**
 * Embedded Google Drive picker inside the PDF panel.
 *
 * Runs as a main-process `WebContentsView` on the shared Gemini web-session
 * partition, positioned by a plain host placeholder — the same mechanism the AI
 * panel uses, so no `<webview>` element (and therefore no `webviewTag`) is needed
 * anywhere in the app.
 */
function GoogleDrivePanel({
  tabId,
  webviewUrl,
  title,
  description,
  reloadLabel,
  isInteractionBlocked
}: GoogleDrivePanelProps) {
  const { t } = useTranslation()
  const viewId = `gdrive:${tabId}`
  const driveDraftSlotRef = useRef<HTMLDivElement>(null)
  const isDialogOpen = useIsAnyPdfViewOccluded()
  const isDockHovered = useDockHovered()
  const { showWarning } = useToastActions()
  useEffect(() => {
    const element = driveDraftSlotRef.current
    if (!element) return
    registerDomSlot(AI_DRAFT_DRIVE_SLOT_ID, element)
    return () => unregisterDomSlot(AI_DRAFT_DRIVE_SLOT_ID, element)
  }, [])

  const { setHostElement, reload, hasLoadedOnce, error, handleRetry } = useManagedContentView({
    viewId,
    showWarning,
    source: {
      kind: 'google-web-app',
      appId: 'gdrive'
    },
    restoredUrl: webviewUrl,
    modelId: 'gdrive',
    isEnabled: true,
    isHostOwner: true,
    // A native view paints above the DOM, so the themed skeleton can only be
    // seen while the view is hidden. Reveal it on the first completed load.
    revealAfterFirstLoad: true,
    hideWhenError: true,
    // A dialog is the only thing that has to occlude the view, because a native
    // view paints above the DOM. `isInteractionBlocked` deliberately does not
    // drive this: it also covers "the dock is hovered", which used to blank the
    // whole panel every time the pointer crossed the divider.
    //
    visible: !isDialogOpen
  })

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="border-border bg-surface relative flex items-center justify-between gap-4 border-b px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="text-foreground border-border bg-default flex h-9 w-9 items-center justify-center rounded-lg border shadow-[var(--surface-shadow)]">
            {getAiIcon('gdrive')}
          </div>
          <div className="min-w-0">
            <div className="text-ql-13 text-foreground truncate font-semibold">{title}</div>
            <div className="text-ql-12 text-muted truncate">{description}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={reload} className="text-ql-12">
            <RefreshIcon className="h-3.5 w-3.5" />
            {reloadLabel}
          </Button>
        </div>
        {/* Soft inner edge between the themed chrome and the embedded page. */}
        <div
          aria-hidden
          className="from-surface/70 pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-gradient-to-b to-transparent"
        />
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={setHostElement}
          className="h-full w-full"
          data-ai-view-host={viewId}
          data-testid="drive-host"
        />

        {!hasLoadedOnce && !error && (
          <div
            role="status"
            aria-busy="true"
            aria-live="polite"
            className="bg-surface pointer-events-none absolute inset-0 z-10 flex flex-col gap-5 p-5"
          >
            <span className="sr-only">{t('loading')}</span>
            <div className="flex items-center gap-3">
              <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-3 w-40 max-w-full rounded-full" />
                <Skeleton className="h-2.5 w-64 max-w-full rounded-full" />
              </div>
            </div>
            <Skeleton className="h-9 w-full rounded-lg" />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {SKELETON_ROWS.map((row) => (
                <div
                  key={row}
                  className="border-border bg-surface flex items-center gap-3 rounded-xl border p-3"
                >
                  <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-2.5 w-4/5 rounded-full" />
                    <Skeleton className="h-2 w-1/2 rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="bg-surface absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden />
            <p className="text-ql-12 text-muted max-w-sm break-words">{error}</p>
            {handleRetry && (
              <Button type="button" variant="outline" size="sm" onClick={handleRetry}>
                <RefreshCw className="h-3.5 w-3.5" />
                {reloadLabel}
              </Button>
            )}
          </div>
        )}

        {(isInteractionBlocked || isDockHovered) && !error && (
          <div className="pointer-events-auto absolute inset-0 z-10 bg-transparent" />
        )}
      </div>

      {/*
       * The AI Draft composer portals here while Drive is the active PDF tab.
       * The footer is empty (height 0) unless the composer is mounted, so the
       * Drive host uses the full panel when the draft is closed. When it grows,
       * the existing flex/ResizeObserver path shrinks the native host bounds;
       * the WebContents itself is never recreated or reloaded.
       */}
      <div ref={driveDraftSlotRef} data-testid="drive-ai-draft-slot" className="shrink-0" />
    </div>
  )
}

export default memo(GoogleDrivePanel)
