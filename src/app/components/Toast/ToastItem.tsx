import type { NotificationType, Toast } from '@app/providers'
import { getElectronApi } from '@shared/lib/electronApi'
import { cn } from '@shared/lib/uiUtils'

import { Toast as HeroToast } from '@heroui/react'
import { AlertTriangle, Check, ExternalLink, Info, XCircle } from 'lucide-react'
import { memo, type ReactNode, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

type ToastVariant = 'accent' | 'success' | 'warning' | 'danger'

export function toastVariant(type: NotificationType): ToastVariant {
  switch (type) {
    case 'success':
      return 'success'
    case 'error':
      return 'danger'
    case 'warning':
      return 'warning'
    default:
      return 'accent'
  }
}

const ICONS: Record<NotificationType, ReactNode> = {
  success: <Check className="size-4" />,
  error: <XCircle className="size-4" />,
  warning: <AlertTriangle className="size-4" />,
  info: <Info className="size-4" />
}

/**
 * URLs and file paths are the two "actionable" fragments a diagnostic toast
 * carries. URLs open through the Electron bridge; paths stay selectable code
 * rather than becoming a link that could launch an unintended handler.
 */
const TOAST_LINK_PATTERN =
  /(https?:\/\/[^\s<>"']+|[A-Za-z]:\\[^\s<>"']+|\/(?:Users|home|var|etc|tmp|opt|mnt|private)\/[^\s<>"']+)/g

const SENTENCE_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?'])
/** Closing brackets only belong to the prose when they have no opener inside the target. */
const CLOSING_BRACKETS: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

function countChar(value: string, char: string): number {
  let count = 0
  for (const current of value) if (current === char) count += 1
  return count
}

/**
 * Split a raw match into the actionable target and the punctuation that must
 * stay in the sentence. Stripping used to *drop* the punctuation, so the toast
 * showed a different sentence than the one the diagnostic produced; a closing
 * bracket that is genuinely part of a URL (Wikipedia-style `/Foo_(bar)`) must
 * survive, while a sentence-closing one must not.
 */
function splitTrailingPunctuation(raw: string): { value: string; punctuation: string } {
  let end = raw.length
  while (end > 0) {
    const char = raw[end - 1]
    if (SENTENCE_PUNCTUATION.has(char)) {
      end -= 1
      continue
    }
    const opener = CLOSING_BRACKETS[char]
    if (!opener) break
    const candidate = raw.slice(0, end)
    if (countChar(candidate, opener) >= countChar(candidate, char)) break
    end -= 1
  }
  return { value: raw.slice(0, end), punctuation: raw.slice(end) }
}

/**
 * The http(s) URLs a rendered toast actually offers as links.
 *
 * The overlay is a separate renderer; an intent it sends must not be able to
 * open an arbitrary URL just because some toast is visible. The main renderer
 * rebuilds this list from the same translated text the toast card shows.
 */
export function getToastExternalUrls(text: string): Set<string> {
  const urls = new Set<string>()
  for (const match of text.matchAll(TOAST_LINK_PATTERN)) {
    const { value } = splitTrailingPunctuation(match[0])
    if (!/^https?:\/\//.test(value)) continue
    try {
      urls.add(new URL(value).toString())
    } catch {
      // Not a real URL; the card renders it as text, not a link.
    }
  }
  return urls
}

function renderToastMessage(text: string, openExternal: (url: string) => void): ReactNode {
  const nodes: ReactNode[] = []
  let cursor = 0
  for (const match of text.matchAll(TOAST_LINK_PATTERN)) {
    const index = match.index ?? 0
    if (index > cursor) nodes.push(text.slice(cursor, index))
    const raw = match[0]
    const { value, punctuation } = splitTrailingPunctuation(raw)
    if (!value) {
      nodes.push(raw)
    } else if (/^https?:\/\//.test(value)) {
      nodes.push(
        <button
          key={`${index}-link`}
          type="button"
          role="link"
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openExternal(value)
          }}
          className="text-accent focus-visible:ring-focus inline-flex items-center gap-0.5 break-all underline underline-offset-2 hover:opacity-80 focus-visible:rounded focus-visible:ring-2 focus-visible:outline-none"
        >
          {value}
          <ExternalLink className="size-3 shrink-0" aria-hidden />
        </button>
      )
      if (punctuation) nodes.push(punctuation)
    } else {
      nodes.push(
        <code
          key={`${index}-path`}
          title={value}
          className="text-ql-11 border-border bg-default rounded border px-1 py-0.5 font-mono break-all select-all"
        >
          {value}
        </code>
      )
      if (punctuation) nodes.push(punctuation)
    }
    cursor = index + raw.length
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes.length > 0 ? nodes : text
}

interface ToastItemProps {
  toast: Toast
  /** Closes the owning HeroUI queue entry; the queue then removes the store row. */
  onRemove: (id: string) => void
  /**
   * Present when the card is rendered by the native overlay. The overlay does
   * not own the store or the queue, so it reports which decision was taken and
   * lets the main renderer close the real entry. Omitted by the in-DOM stack,
   * where `onRemove` is already that decision.
   */
  onDecision?: (decision: 'close' | 'action') => void
  /**
   * Overlay-only URL bridge. The native overlay is a separate `WebContents`, so
   * its `openExternal` IPC is not the main renderer's trusted sender. It reports
   * the URL instead and the main renderer opens it through the existing
   * validated handler.
   */
  onOpenExternal?: (url: string) => void
}

/**
 * Visual body of one toast. Timing, stacking, hover/focus pause, enter/exit
 * animation and the live-region wiring belong to HeroUI's ToastQueue and
 * Toast.Provider; this component only renders content and reports the two
 * user decisions (`onDismiss`, `onAction`) the store contract exposes.
 */
const ToastItem = memo(function ToastItem({
  toast,
  onRemove,
  onDecision,
  onOpenExternal
}: ToastItemProps) {
  const { t } = useTranslation()
  const isError = toast.type === 'error'

  const title = toast.title
    ? toast.params
      ? t(toast.title, toast.params)
      : t(toast.title)
    : t(`toast.${toast.type}.title`)

  const message = toast.params ? t(toast.message, toast.params) : t(toast.message)

  const handleClose = useCallback(() => {
    toast.onDismiss?.()
    if (onDecision) onDecision('close')
    else onRemove(toast.id)
  }, [onDecision, onRemove, toast])

  const handleAction = useCallback(() => {
    try {
      toast.onAction?.()
    } finally {
      toast.onDismiss?.()
      if (onDecision) onDecision('action')
      else onRemove(toast.id)
    }
  }, [onDecision, onRemove, toast])

  const handleOpenExternal = useCallback(
    (url: string) => {
      if (onOpenExternal) {
        onOpenExternal(url)
        return
      }
      void getElectronApi()?.openExternal(url)
    },
    [onOpenExternal]
  )

  return (
    <>
      <HeroToast.Indicator variant={toastVariant(toast.type)}>
        {ICONS[toast.type] ?? ICONS.info}
      </HeroToast.Indicator>

      <HeroToast.Content
        // React Aria's default content role is `alert` (assertive). Errors keep
        // that; informational, success and warning keep the quieter polite
        // channel the old split regions provided.
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        aria-atomic="true"
        data-testid="toast-content"
      >
        <HeroToast.Title className="text-ql-13 leading-tight font-semibold">
          {title}
        </HeroToast.Title>
        <HeroToast.Description
          data-testid="toast-message"
          className={cn(
            'text-ql-12 text-muted leading-relaxed break-words',
            // Warnings and info carry diagnostics and actionable links that
            // cannot be reached anywhere else, so only the short success
            // confirmation keeps the compact two-line preview.
            toast.type === 'success' && 'line-clamp-2'
          )}
        >
          {renderToastMessage(message, handleOpenExternal)}
        </HeroToast.Description>
      </HeroToast.Content>

      {toast.actionLabel && (
        <HeroToast.ActionButton
          variant="ghost"
          size="sm"
          onPress={handleAction}
          className="text-ql-11 text-accent mt-1.5 h-auto justify-start px-0 underline underline-offset-2 hover:bg-transparent hover:opacity-80"
        >
          {t(toast.actionLabel)}
        </HeroToast.ActionButton>
      )}

      <HeroToast.CloseButton
        aria-label={t('close_notification')}
        onPress={handleClose}
        className="end-1 top-1"
      />
    </>
  )
})

export default ToastItem
ToastItem.displayName = 'ToastItem'
