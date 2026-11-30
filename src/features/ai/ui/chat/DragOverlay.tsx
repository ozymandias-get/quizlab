import { ImageSquare } from '@phosphor-icons/react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

interface DragOverlayProps {
  onDragLeave: (e: React.DragEvent) => void
  onDrop: (e: React.DragEvent) => void
}

const DragOverlay = memo(function DragOverlay({ onDragLeave, onDrop }: DragOverlayProps) {
  const { t } = useTranslation()

  return (
    <div
      role="presentation"
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onDragLeave(e)
      }}
      onDrop={onDrop}
      className="z-overlay animate-fade-in bg-background/40 absolute inset-0 flex items-end justify-center p-4"
    >
      {/* Drop gate sits next to the composer instead of painting the whole
          panel opaque: the conversation remains readable and the reader can
          see where the image will land. One border, one shadow: the previous
          dashed + ring + blur + pulse stack read as a flickering frame. */}
      <div className="border-accent/35 bg-surface pointer-events-none mb-2 flex w-full max-w-2xl flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-3 text-center shadow-[var(--surface-shadow)]">
        <div className="border-accent/20 bg-default text-accent mb-1.5 flex size-8 items-center justify-center rounded-lg border">
          <ImageSquare className="size-4" />
        </div>
        <h3 className="text-foreground text-ql-13 font-semibold">{t('api_chat_upload_image')}</h3>
        <p className="text-ql-11 text-muted max-w-md">{t('api_chat_drop_image_hint')}</p>
      </div>
    </div>
  )
})

export default DragOverlay
