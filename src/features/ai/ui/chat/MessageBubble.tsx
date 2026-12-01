import type { ApiChatMessage } from '@shared-core/types'

import MessageContent from '@features/ai/lib/parseMessageContent'

import { BlurFade } from '@app/components/ui/blur-fade'
import { Textarea } from '@app/components/ui/textarea'
import { Button, IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { Pencil, RefreshCw } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Timestamp } from './Avatars'
import { CopyButton, DeleteButton, FeedbackButtons, TtsButton } from './MessageActions'
import MessageImagePreview from './MessageImagePreview'

interface MessageBubbleProps {
  message: ApiChatMessage
  isUser: boolean
  /**
   * Delete handler. Receives the message id so the parent can pass a single
   * stable callback for all bubbles in a list — otherwise the per-row arrow
   * wrapper would defeat this component's `memo`.
   */
  onDelete: (messageId: string) => void
  /**
   * Edit handler. Receives the message id + new content. Same rationale as
   * `onDelete`.
   */
  onEdit?: (messageId: string, newContent: string) => void
  isLastAssistant?: boolean
  onRegenerate?: () => void
  /** Keeps a row mounted while it is editing or speaking inside a virtual list. */
  onKeepAliveChange?: (messageId: string, keepAlive: boolean) => void
}

const MessageBubble = memo(function MessageBubble({
  message,
  isUser,
  onDelete,
  onEdit,
  isLastAssistant,
  onRegenerate,
  onKeepAliveChange
}: MessageBubbleProps) {
  const { t } = useTranslation()
  // The transcript is model prose: a message that happens to begin with
  // "Error:" or "Hata:" is still a normal answer. Only the explicit flag that
  // `buildErrorReply` sets may paint the destructive shell.
  const isError = message.isError === true
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editVal, setEditVal] = useState(message.content)
  const [previewImage, setPreviewImage] = useState<string | null>(null)
  const editAreaRef = useRef<HTMLTextAreaElement>(null)

  const openPreview = (src: string) => setPreviewImage(src)
  const closePreview = () => setPreviewImage(null)

  // A virtualized list unmounts off-screen rows. Editing text and active TTS
  // must survive that scroll, so the list pins this row while either is true.
  useEffect(() => {
    onKeepAliveChange?.(message.id, isEditing || isSpeaking)
    return () => onKeepAliveChange?.(message.id, false)
  }, [isEditing, isSpeaking, message.id, onKeepAliveChange])

  useEffect(() => {
    if (isEditing && editAreaRef.current) {
      editAreaRef.current.focus()
      editAreaRef.current.style.height = 'auto'
      editAreaRef.current.style.height = `${editAreaRef.current.scrollHeight}px`
    }
  }, [isEditing])

  const canSaveEdit = editVal.trim().length > 0 && editVal.trim() !== message.content

  const handleEditSave = () => {
    if (!canSaveEdit) return
    if (onEdit) onEdit(message.id, editVal.trim())
    setIsEditing(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleEditSave()
    } else if (e.key === 'Escape') {
      setIsEditing(false)
      setEditVal(message.content)
    }
  }

  return (
    <BlurFade className="group" duration={0.3}>
      <div
        data-message-error={isError ? 'true' : undefined}
        className={`motion-normal relative rounded-2xl border px-4 py-3 transition-colors ${
          isError
            ? 'border-danger/40 bg-danger/10 text-danger'
            : isSpeaking
              ? 'border-accent/40 text-foreground shadow-primary/10 bg-surface shadow-[var(--surface-shadow)]'
              : isUser
                ? 'border-border bg-surface text-foreground ml-auto w-fit max-w-[85%] rounded-br-md'
                : 'text-foreground border-border bg-surface w-full rounded-bl-md'
        }`}
      >
        {message.images && message.images.length > 0 && (
          <div className="relative mb-2 flex flex-wrap gap-2">
            {message.images.map((img, i) => (
              <Button
                // eslint-disable-next-line react/no-array-index-key -- Static content parts, stable order
                key={i}
                type="button"
                variant="ghost"
                onClick={() => openPreview(img)}
                className="border-border h-auto w-auto shrink-0 cursor-zoom-in justify-start overflow-hidden rounded-lg border p-0 md:h-auto"
                aria-label={t('api_chat_open_image')}
              >
                <img src={img} alt="" className="max-h-[200px] max-w-[200px] object-cover" />
              </Button>
            ))}
          </div>
        )}

        {previewImage && <MessageImagePreview src={previewImage} onClose={closePreview} />}

        {isEditing ? (
          <div className="relative z-10 -mx-1 flex flex-col gap-2 py-1">
            <Textarea
              ref={editAreaRef}
              value={editVal}
              onChange={(e) => setEditVal(e.target.value)}
              onKeyDown={handleKeyDown}
              className="text-ql-13 text-foreground min-h-[60px]"
              aria-label={t('api_chat_edit')}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsEditing(false)
                  setEditVal(message.content)
                }}
                className="text-ql-12"
              >
                {t('api_chat_cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleEditSave}
                disabled={!canSaveEdit}
                className="text-ql-12"
              >
                {t('api_chat_save')}
              </Button>
            </div>
          </div>
        ) : (
          <div
            className={`relative ${isUser ? 'text-ql-13 leading-relaxed' : 'text-ql-14 leading-7'} ${
              isError ? 'text-danger' : 'text-foreground'
            } min-w-0 [overflow-wrap:anywhere] break-words`}
          >
            <MessageContent content={message.content} />
          </div>
        )}
      </div>

      {!isEditing && (
        <>
          {isUser ? (
            <div className="mt-1 flex items-center justify-end gap-2.5 px-1">
              {!isError && (
                <div className="motion-normal flex items-center gap-1 opacity-80 transition-opacity group-hover:opacity-100 has-[[data-copied=true]]:opacity-100">
                  {onEdit && (
                    <WithTooltip label={t('api_chat_edit')}>
                      <IconButton
                        type="button"
                        size="compact"
                        variant="ghost"
                        onClick={() => setIsEditing(true)}
                        className="text-ql-10 text-muted"
                        aria-label={t('api_chat_edit')}
                      >
                        <Pencil />
                      </IconButton>
                    </WithTooltip>
                  )}
                  <CopyButton content={message.content} />
                  <DeleteButton onDelete={onDelete} messageId={message.id} />
                </div>
              )}
              <Timestamp ts={message.timestamp} />
            </div>
          ) : (
            <div className="mt-1 flex items-center gap-2.5 px-1">
              {message.model && (
                <span
                  className="text-ql-10 text-muted/80 max-w-[180px] truncate font-mono select-none"
                  title={message.model}
                >
                  {message.model}
                </span>
              )}
              <Timestamp ts={message.timestamp} />
              {!isError && (
                <div className="motion-normal flex items-center gap-1 opacity-80 transition-opacity group-hover:opacity-100 has-[[data-copied=true]]:opacity-100">
                  <TtsButton content={message.content} onSpeakingChange={setIsSpeaking} />
                  {isLastAssistant && onRegenerate && (
                    <WithTooltip label={t('api_chat_regenerate_tooltip')}>
                      <IconButton
                        type="button"
                        size="compact"
                        variant="ghost"
                        onClick={onRegenerate}
                        className="text-ql-10 text-muted"
                        aria-label={t('api_chat_regenerate_tooltip')}
                      >
                        <RefreshCw />
                      </IconButton>
                    </WithTooltip>
                  )}
                  <CopyButton content={message.content} />
                  <FeedbackButtons />
                  <DeleteButton onDelete={onDelete} messageId={message.id} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </BlurFade>
  )
})

export default MessageBubble
