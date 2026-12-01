import { useToastActions } from '@app/providers'
import { useDialogBehavior } from '@shared/hooks'
import { Button, IconButton } from '@shared/ui/components/primitives'

import { Toolbar } from '@heroui/react'
import { Copy, Download, Maximize2, Minus, Plus, X } from 'lucide-react'
import { memo, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

/** Re-encode any clipboard-supported image to PNG (the only type Chromium accepts). */
function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return Promise.resolve(blob)
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const image = new window.Image()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d')
        if (!context) throw new Error('no 2d context')
        context.drawImage(image, 0, 0)
        canvas.toBlob(
          (png) => (png ? resolve(png) : reject(new Error('png encode failed'))),
          'image/png'
        )
      } catch (error) {
        reject(error)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('image decode failed'))
    }
    image.src = url
  })
}

interface MessageImagePreviewProps {
  src: string
  onClose: () => void
}

/**
 * Full-screen preview for an image attached to a chat message.
 *
 * Its own dialog lifecycle and zoom/copy/save controls live together here; the
 * message bubble only owns the thumbnail that opens it.
 */
const MessageImagePreview = memo(function MessageImagePreview({
  src,
  onClose
}: MessageImagePreviewProps) {
  const { t } = useTranslation()
  const { showError } = useToastActions()
  const [zoom, setZoom] = useState(1)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const titleId = useId()

  useDialogBehavior({
    isOpen: true,
    onClose,
    dialogRef,
    initialFocusRef: closeRef
  })

  const zoomBy = (delta: number) => {
    setZoom((current) => Math.min(4, Math.max(0.5, Number((current + delta).toFixed(2)))))
  }

  const showActualSize = () => {
    const image = imageRef.current
    const container = image?.parentElement
    if (!image || !container || !image.naturalWidth) return
    setZoom(
      Math.min(4, Math.max(0.5, Number((image.naturalWidth / container.clientWidth).toFixed(2))))
    )
  }

  const copyImage = async () => {
    try {
      const blob = await (await fetch(src)).blob()
      // Chromium's async clipboard only accepts image/png; JPEG/WebP photos
      // have to be re-encoded before they can be written.
      const png = await toPngBlob(blob)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    } catch {
      showError('toast_clipboard_failed')
    }
  }

  const saveImage = () => {
    const mime = /^data:image\/([a-zA-Z0-9.+-]+)/.exec(src)?.[1]?.toLowerCase()
    const extension = mime === 'jpeg' ? 'jpg' : (mime?.split('+')[0] ?? 'png')
    const link = document.createElement('a')
    link.href = src
    link.download = `quizlab-image-${Date.now()}.${extension}`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="z-modal fixed inset-0 flex cursor-zoom-out items-center justify-center overflow-hidden bg-black/70 p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <h2 id={titleId} className="sr-only">
        {t('api_chat_open_image')}
      </h2>
      <IconButton
        ref={closeRef}
        type="button"
        size="compact"
        variant="ghost"
        onClick={onClose}
        aria-label={t('api_chat_close_image')}
        className="border-border absolute top-4 right-4 z-20 size-9 rounded-full border bg-black/40 text-white/90 hover:bg-black/60 hover:text-white"
      >
        <X />
      </IconButton>

      <div
        role="presentation"
        className="custom-scrollbar flex h-full w-full cursor-auto items-start justify-start overflow-auto px-2 pt-14 pb-24"
        onClick={(event) => {
          // Only the empty backdrop closes; clicks on the image or the
          // control bar must keep the preview open.
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <img
          ref={imageRef}
          src={src}
          alt=""
          style={zoom === 1 ? undefined : { width: `${zoom * 100}%`, maxWidth: 'none' }}
          className={`m-auto cursor-default rounded-lg object-contain shadow-[var(--overlay-shadow)] ${zoom === 1 ? 'max-h-full max-w-full' : 'h-auto'}`}
        />
      </div>

      {/* Floating control bar: zoom, actual size, copy and save. */}
      <Toolbar
        aria-label={t('api_chat_open_image')}
        className="border-border absolute bottom-5 left-1/2 z-20 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-1 rounded-full border bg-black/55 px-2 py-1.5 text-white/90 shadow-[var(--overlay-shadow)]"
      >
        <IconButton
          type="button"
          size="compact"
          variant="ghost"
          onClick={() => zoomBy(-0.25)}
          aria-label={t('zoom_out')}
          title={t('zoom_out')}
          className="hover:bg-default text-white/80 hover:text-white disabled:opacity-40"
          disabled={zoom <= 0.5}
        >
          <Minus />
        </IconButton>
        <span className="text-ql-11 w-12 shrink-0 text-center font-mono tabular-nums select-none">
          {Math.round(zoom * 100)}%
        </span>
        <IconButton
          type="button"
          size="compact"
          variant="ghost"
          onClick={() => zoomBy(0.25)}
          aria-label={t('zoom_in')}
          title={t('zoom_in')}
          className="hover:bg-default text-white/80 hover:text-white disabled:opacity-40"
          disabled={zoom >= 4}
        >
          <Plus />
        </IconButton>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setZoom(1)}
          className="text-ql-11 hover:bg-default h-auto rounded-full px-2.5 py-1 font-medium text-white/80 hover:text-white"
        >
          {t('fit_to_screen')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={showActualSize}
          className="text-ql-11 hover:bg-default h-auto rounded-full px-2.5 py-1 font-medium text-white/80 hover:text-white"
        >
          <Maximize2 className="size-3" aria-hidden />
          100%
        </Button>
        <span aria-hidden className="bg-default mx-0.5 h-4 w-px" />
        <IconButton
          type="button"
          size="compact"
          variant="ghost"
          onClick={() => void copyImage()}
          aria-label={t('copy_image')}
          title={t('copy_image')}
          className="hover:bg-default text-white/80 hover:text-white"
        >
          <Copy />
        </IconButton>
        <IconButton
          type="button"
          size="compact"
          variant="ghost"
          onClick={saveImage}
          aria-label={t('save_image')}
          title={t('save_image')}
          className="hover:bg-default text-white/80 hover:text-white"
        >
          <Download />
        </IconButton>
      </Toolbar>
    </div>,
    document.body
  )
})

export default MessageImagePreview
