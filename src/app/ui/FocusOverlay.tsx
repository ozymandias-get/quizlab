import type { AiViewSurfaceState } from '@features/ai/viewState'

import { Kbd } from '@app/components/ui/kbd'
import { OVERLAY_FOCUS_TRANSFER_MS } from '@shared/constants/timingConstants'
import { trapTabFocusInContainer, useIsAnyDialogOpen } from '@shared/hooks'
import { InlineSpinner } from '@shared/ui/components/primitives'
import ErrorBoundary from '@ui/components/ErrorBoundary'
import PanelLoadingPlaceholder from '@ui/components/PanelLoadingPlaceholder'

import {
  type CSSProperties,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'

import FocusCloseButton from './focus/FocusCloseButton'
import FocusPdfBody from './focus/FocusPdfBody'

const AiViewSurface = lazy(() =>
  import('@features/ai/aiViewSurface').then((m) => ({ default: m.AiViewSurface }))
)

type FocusMode = 'pdf' | 'ai'

interface FocusOverlayProps {
  mode: FocusMode
  onClose: () => void
  // AI mode wiring
  isAiSurfaceMounted: boolean
  isResizing: boolean
  isAiSurfaceActive: boolean
  aiViewSurfaceState: AiViewSurfaceState
  onOpenSettings?: (tab?: string) => void
}

const SHELL_STYLE: CSSProperties = {
  contain: 'layout paint size',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-2xl)',
  boxShadow: 'var(--overlay-shadow)',
  background: 'var(--surface)'
}

/**
 * Native-view reveal gate.
 *
 * The managed AI view must stay hidden until the shell's enter transition has
 * finished, because a `WebContentsView` composites above the DOM and ignores the
 * panel's own CSS animation. The enter animation is 200 ms, so the view is
 * revealed just after it; the timer is deterministic and cannot be lost the way
 * a synthetic `animationend` can when the animation is skipped.
 */
const REVEAL_SETTLE_MS = 220

const BACKDROP_STYLE: CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'var(--backdrop)',
  display: 'flex',
  alignItems: 'stretch',
  justifyContent: 'stretch',
  padding: 0
}

function FocusOverlay({
  mode,
  onClose,
  isAiSurfaceMounted,
  isResizing,
  isAiSurfaceActive,
  aiViewSurfaceState,
  onOpenSettings
}: FocusOverlayProps) {
  const { t } = useTranslation()
  const isDialogOpen = useIsAnyDialogOpen()
  const overlayRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const [isRevealSettled, setIsRevealSettled] = useState(false)
  const [shouldShowEscHint, setShouldShowEscHint] = useState(true)
  const isClosingRef = useRef(false)

  useEffect(() => {
    setIsRevealSettled(false)
    setShouldShowEscHint(true)
    isClosingRef.current = false
    const timer = window.setTimeout(() => {
      if (isClosingRef.current) return
      setIsRevealSettled(true)
    }, REVEAL_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [mode])

  // The shortcut is discoverable for the first two seconds, then gets out of
  // the way; the close button remains for anyone who missed it.
  useEffect(() => {
    const timer = window.setTimeout(() => setShouldShowEscHint(false), 2000)
    return () => window.clearTimeout(timer)
  }, [mode])

  const shellStyle = useMemo<CSSProperties>(
    () => ({
      ...SHELL_STYLE,
      willChange: isRevealSettled ? undefined : 'opacity'
    }),
    [isRevealSettled]
  )

  // Use a ref to avoid re-registering the event listener every time onClose
  // reference changes (which happens on every parent re-render).
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  /**
   * A user-initiated close.
   *
   * The native AI view is not affected by the shell's CSS transition either, so
   * it has to be hidden before the panel starts leaving. The overlay unmounts
   * immediately, so the flag exists purely to keep an in-flight animation
   * callback from re-showing the view.
   */
  const handleCloseRequest = useCallback(() => {
    if (isClosingRef.current) return
    isClosingRef.current = true
    setIsRevealSettled(false)
    onCloseRef.current()
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // A dialog, menu or popover owns keyboard handling while it is open.
      if (event.defaultPrevented || isDialogOpen) return
      if (event.key === 'Tab') {
        trapTabFocusInContainer(event, overlayRef.current)
        return
      }
      if (event.key !== 'Escape') return
      const target = event.target instanceof Element ? event.target : null
      if (target && typeof target.closest === 'function') {
        const nestedLayer = target.closest(
          '[data-slot="menu-surface"], [role="menu"], [role="listbox"], [role="dialog"]'
        )
        if (nestedLayer && nestedLayer !== overlayRef.current) return
        if (target.closest('input, textarea, [contenteditable="true"]')) {
          return
        }
      }
      if (document.querySelector('[data-slot="menu-surface"], [role="menu"], [role="listbox"]')) {
        return
      }
      handleCloseRequest()
    }
    // Window capture, not a document bubble listener: React Aria components
    // inside the shell (the focused close button's tooltip among them) install
    // their own document capture handler for Escape and stop propagation. The
    // shortcut shown in the hint pill has to win before those layers, while the
    // nested-layer checks above still leave a real menu/popover/dialog in
    // control of its own Escape.
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [isDialogOpen, handleCloseRequest])

  useEffect(() => {
    lastFocusedRef.current = (document.activeElement as HTMLElement | null) ?? null
    const focusTimer = window.setTimeout(
      () => closeButtonRef.current?.focus(),
      OVERLAY_FOCUS_TRANSFER_MS
    )
    return () => {
      window.clearTimeout(focusTimer)
      const previous = lastFocusedRef.current
      if (previous && typeof previous.focus === 'function' && document.body.contains(previous)) {
        previous.focus()
      }
    }
  }, [])

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) handleCloseRequest()
    },
    [handleCloseRequest]
  )

  const closeLabel = t('focus_close_aria')
  const focusTitle = mode === 'pdf' ? t('pdf_documents') : t('ai_chat')

  return (
    <div
      key="focus-backdrop"
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={focusTitle}
      onClick={handleBackdropClick}
      onKeyDown={(event) => {
        // The document-level handler owns Escape (it has to ignore inputs and
        // nested menus first); this listener only satisfies the dialog element's
        // keyboard contract.
        if (event.key === 'Escape' && event.target === event.currentTarget) handleCloseRequest()
      }}
      className="animate-app-enter z-modal"
      style={BACKDROP_STYLE}
    >
      {shouldShowEscHint && (
        <div
          key="esc-hint"
          className="animate-surface-in text-foreground text-ql-11 border-border bg-overlay shadow-overlay pointer-events-none absolute top-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-1.5 font-medium"
        >
          <Kbd size="xs">ESC</Kbd>
          <span>{t('focus_esc_hint')}</span>
        </div>
      )}
      <div
        key={`focus-content-${mode}`}
        data-testid="focus-overlay-shell"
        className="animate-surface-in relative flex h-full w-full flex-col overflow-hidden"
        style={shellStyle}
      >
        {/* A real header row instead of a floating close button: the strip owns
            the top-right corner, so the PDF/AI toolbars underneath are neither
            covered nor unclickable. `window-controls-safe` also keeps this
            header's own close button clear of the native Windows caption
            buttons, which sit above the renderer in that corner. */}
        <header className="window-controls-safe border-border bg-surface flex h-12 shrink-0 items-center border-b">
          <div className="flex min-w-0 flex-1 items-center justify-between px-4">
            <span className="text-ql-12 text-muted min-w-0 truncate font-medium">{focusTitle}</span>
            <FocusCloseButton
              ref={closeButtonRef}
              onClick={handleCloseRequest}
              label={closeLabel}
            />
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <ErrorBoundary title={t('error_pdf_handler')}>
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center">
                  <InlineSpinner size="xl" className="text-accent" />
                </div>
              }
            >
              {mode === 'pdf' ? (
                <FocusPdfBody />
              ) : isAiSurfaceMounted ? (
                <AiViewSurface
                  isResizing={isResizing}
                  isSurfaceActive={isAiSurfaceActive}
                  isRevealInProgress={!isRevealSettled}
                  surfaceState={aiViewSurfaceState}
                  onOpenSettings={onOpenSettings}
                />
              ) : (
                <PanelLoadingPlaceholder />
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    </div>
  )
}

export default memo(FocusOverlay)
