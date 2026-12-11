import { type RefObject, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'

interface UseDialogBehaviorOptions {
  isOpen: boolean
  onClose: () => void
  dialogRef: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

/**
 * Marks a transient layer that consumes Escape itself (HeroUI Select content,
 * the shared menu surface, inline selectors). It is deliberately opt-in: a
 * plain `role="menu"`/`role="listbox"` without this marker, or one hidden
 * behind another layer, must not swallow the dialog's Escape.
 *
 * Popup layers are portaled to `document.body`, so a keydown event still
 * reaches the dialog's window-capture listener first. Without this contract
 * the dialog would close before the popup ever saw the key.
 */
const ESCAPE_OWNED_SELECTOR = '[data-escape-owned]'

/**
 * Whether an element is actually rendered: not `display:none`/`visibility:
 * hidden`, and — when the document lays out at all — owning a client rect.
 * jsdom has no layout, so the zero-rect check only applies when the document
 * actually lays out. Shared by the escape-layer lookup and the
 * focusable-element filter below, which must agree on "visible".
 */
function hasVisibleLayoutBox(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  const hasDocumentLayout = document.documentElement.getClientRects().length > 0
  return !hasDocumentLayout || element.getClientRects().length > 0
}

/**
 * Returns the focused, visible popup layer that owns Escape itself, if any.
 *
 * Popup layers are portaled to `document.body`, so a keydown still reaches the
 * dialog's window-capture listener first. Without this contract the dialog
 * would close before the popup ever saw the key. Focus containment is what
 * makes this the *active* layer: a hidden popup cannot hold focus, and a popup
 * behind the topmost dialog does not either.
 */
function getFocusedEscapeLayer(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof Element)) return null

  const layer = active.closest<HTMLElement>(ESCAPE_OWNED_SELECTOR)
  if (!layer) return null
  if (layer.getAttribute('data-state') === 'closed') return null
  if (layer.closest('[inert], [hidden], [aria-hidden="true"]')) return null
  if (layer.hidden) return null

  return hasVisibleLayoutBox(layer) ? layer : null
}

/**
 * Focusable elements that the user can actually reach right now.
 *
 * `querySelectorAll` alone also returns nodes hidden with `display:none`
 * (the settings modal keeps inactive tabs mounted this way), inside an
 * `inert` subtree, or clipped out of the layout — trapping Tab on one of
 * those would look like the focus ring vanished.
 */
function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((element) => {
    // A negative tabindex removes the control from the document tab order
    // (roving tabindex groups, decorative steppers). The selector list above
    // would still match it through its native tag selector, so check the
    // resolved property rather than the attribute.
    if (element.tabIndex < 0) return false
    if (element.closest('[inert]')) return false
    if (element.hidden) return false
    if (element.getAttribute('aria-hidden') === 'true') return false
    // Zero client rects means clipped/`display:contents`-like.
    return hasVisibleLayoutBox(element)
  })
}

/**
 * Keeps Tab / Shift+Tab cycling within `container` when a modal or overlay is
 * open, while yielding to portalled popups tracked by `getFocusedEscapeLayer`.
 */
export function trapTabFocusInContainer(event: KeyboardEvent, container: HTMLElement | null): void {
  if (event.key !== 'Tab' || !container) return
  // A portalled popup (HeroUI Select, listbox, menu) renders outside the
  // dialog panel. While it holds focus, its own focus scope owns Tab;
  // pulling focus back to the container's first control would make the
  // popup's keyboard navigation unusable.
  if (getFocusedEscapeLayer()) return
  const focusable = getFocusableElements(container)
  if (focusable.length === 0) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (!container.contains(document.activeElement)) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

/**
 * Every dialog in the app funnels through this hook, which makes it the one
 * place that knows whether *any* modal is up.
 *
 * That matters because the embedded AI pages are main-process `WebContentsView`s:
 * they composite above every DOM layer, so a `fixed inset-0` modal would render
 * underneath them and be unclickable. Anything that has to sit above a managed
 * view reads {@link useIsAnyDialogOpen} and steps out of the way.
 */
/**
 * Real dialogs only. Body scroll lock and the dialog stack are tied to this
 * count, so a native-view occluder can never own or release the page lock.
 */
let openDialogCount = 0
/**
 * Full-window layers that sit above every managed view but are not dialogs
 * (the screenshot cropper, the settings lazy fallback). They still have to
 * suppress the AI/PDF views, but adding them to `openDialogCount` used to make
 * the first real dialog miss its body-overflow snapshot.
 */
let openFullWindowOccluderCount = 0
/**
 * Panel-scoped layers. Kept separate from the AI-only count so an AI tab-strip
 * popup does not blank the Google Drive panel on the other side of the
 * workspace.
 */
let openAiOccluderCount = 0
/** PDF-pane popups (the PDF tab overflow list) must not blank the AI pane. */
let openPdfOccluderCount = 0
const openDialogs: symbol[] = []
let originalBodyOverflow = ''
const openDialogListeners = new Set<() => void>()

function emitOpenDialogChange(): void {
  for (const listener of openDialogListeners) listener()
}

function subscribeOpenDialog(listener: () => void): () => void {
  openDialogListeners.add(listener)
  return () => {
    openDialogListeners.delete(listener)
  }
}

function hasFullWindowLayer(): boolean {
  return openDialogCount > 0 || openFullWindowOccluderCount > 0
}

// Preserve the existing meaning for consumers such as the focus overlay and
// PDF pan tool: a full-window layer still owns keyboard/pointer ownership even
// when it is not a focus-trapping dialog.
function getOpenDialogSnapshot(): boolean {
  return hasFullWindowLayer()
}

function getOpenAiOccluderSnapshot(): boolean {
  return hasFullWindowLayer() || openAiOccluderCount > 0
}

function getOpenPdfOccluderSnapshot(): boolean {
  return hasFullWindowLayer() || openPdfOccluderCount > 0
}

/** True while at least one dialog that follows the shared standard is open. */
export function useIsAnyDialogOpen(): boolean {
  return useSyncExternalStore(subscribeOpenDialog, getOpenDialogSnapshot, () => false)
}

/** True while any full-window layer, or an AI-panel-anchored popup, is open. */
export function useIsAnyAiViewOccluded(): boolean {
  return useSyncExternalStore(subscribeOpenDialog, getOpenAiOccluderSnapshot, () => false)
}

/** True while a full-window layer or a PDF-panel-anchored popup is open. */
export function useIsAnyPdfViewOccluded(): boolean {
  return useSyncExternalStore(subscribeOpenDialog, getOpenPdfOccluderSnapshot, () => false)
}

type NativeViewOcclusionScope = 'all' | 'ai' | 'pdf'

/**
 * Registers a layer that is not a focus-trapping dialog but still has to sit
 * above managed `WebContentsView`s.
 *
 * `all` is for a full-window layer such as the screenshot crop surface: it has
 * its own Escape/drag contract, so pulling in `useDialogBehavior` would add a
 * second focus trap and body scroll lock. `ai` is for a popup anchored inside
 * the AI panel (the tab overflow list), which has no reason to blank the PDF or
 * Google Drive pane.
 */
export function useNativeViewOcclusion(
  isActive: boolean,
  scope: NativeViewOcclusionScope = 'all'
): void {
  // Layout effect: the crop surface hides native views in the same commit that
  // paints the mask, and releases them before the capture frame is scheduled.
  useLayoutEffect(() => {
    if (!isActive) return
    if (scope === 'ai') openAiOccluderCount += 1
    else if (scope === 'pdf') openPdfOccluderCount += 1
    else openFullWindowOccluderCount += 1
    emitOpenDialogChange()
    return () => {
      if (scope === 'ai') openAiOccluderCount = Math.max(0, openAiOccluderCount - 1)
      else if (scope === 'pdf') openPdfOccluderCount = Math.max(0, openPdfOccluderCount - 1)
      else openFullWindowOccluderCount = Math.max(0, openFullWindowOccluderCount - 1)
      emitOpenDialogChange()
    }
  }, [isActive, scope])
}

// Shared modal behavior standard: body scroll lock, Escape-to-close, Tab focus
// trap, initial focus into the dialog and focus restore on close.
export function useDialogBehavior({
  isOpen,
  onClose,
  dialogRef,
  initialFocusRef
}: UseDialogBehaviorOptions) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const initialFocusRefRef = useRef(initialFocusRef)
  initialFocusRefRef.current = initialFocusRef
  useEffect(() => {
    if (!isOpen) return
    const token = Symbol('dialog')
    openDialogs.push(token)
    if (openDialogCount === 0) originalBodyOverflow = document.body.style.overflow
    openDialogCount += 1
    emitOpenDialogChange()

    document.body.style.overflow = 'hidden'
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null

    const handleKeyDown = (e: KeyboardEvent) => {
      if (openDialogs.at(-1) !== token || e.defaultPrevented) return
      if (e.key === 'Escape') {
        // Let the focused popup dismiss itself first; the next Escape reaches
        // this dialog. Plain/static/inactive layers are not marked, so they
        // cannot hold the dialog's Escape hostage.
        if (getFocusedEscapeLayer()) return
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      // Focus trap: keep Tab/Shift+Tab cycling inside the dialog panel.
      trapTabFocusInContainer(e, dialogRef.current)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    // Move focus into the dialog (after layout settles).
    const focusFrame = requestAnimationFrame(() => {
      if (openDialogs.at(-1) !== token) return
      const dialogEl = dialogRef.current
      const target =
        initialFocusRefRef.current?.current ??
        (dialogEl ? getFocusableElements(dialogEl)[0] : undefined)
      target?.focus()
    })
    return () => {
      cancelAnimationFrame(focusFrame)
      const isStillTopmost = openDialogs.at(-1) === token
      const index = openDialogs.indexOf(token)
      if (index !== -1) openDialogs.splice(index, 1)
      openDialogCount = Math.max(0, openDialogCount - 1)
      emitOpenDialogChange()
      if (openDialogCount === 0) document.body.style.overflow = originalBodyOverflow
      window.removeEventListener('keydown', handleKeyDown, true)
      if (isStillTopmost && previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [isOpen, dialogRef])
}
