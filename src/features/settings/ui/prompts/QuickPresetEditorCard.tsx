import type { QuickPresetItem } from '@features/ai'

import { Input } from '@app/components/ui/input'
import { Label } from '@app/components/ui/label'
import { Textarea } from '@app/components/ui/textarea'
import { cn } from '@shared/lib/uiUtils'
import { Button } from '@shared/ui/components/primitives'

import { ArrowCounterClockwise, Check, PencilSimple } from '@phosphor-icons/react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

interface QuickPresetEditorCardProps {
  preset: QuickPresetItem
  onUpdate: (updates: { label?: string; value?: string }) => void
  onReset: () => void
}

export const QuickPresetEditorCard = memo(function QuickPresetEditorCard({
  preset,
  onUpdate,
  onReset
}: QuickPresetEditorCardProps) {
  const { t } = useTranslation()
  const [labelError, setLabelError] = useState('')
  const [isEditing, setIsEditing] = useState(false)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const labelInputRef = useRef<HTMLInputElement>(null)
  const wasEditingRef = useRef(false)
  const Icon = preset.icon

  // Opening the editor moves focus into the form; closing it returns focus to
  // the control that opened it instead of dropping it on the document body.
  useEffect(() => {
    if (isEditing) labelInputRef.current?.focus()
    else if (wasEditingRef.current) editButtonRef.current?.focus()
    wasEditingRef.current = isEditing
  }, [isEditing])

  const handleLabelChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdate({ label: e.target.value })
      if (labelError) setLabelError(e.target.value.trim() ? '' : 'error_name_required')
    },
    [labelError, onUpdate]
  )

  const handleValueChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      onUpdate({ value: e.target.value })
    },
    [onUpdate]
  )

  const closeEditor = useCallback(() => {
    if (!preset.label.trim()) {
      setLabelError('error_name_required')
      return
    }
    setIsEditing(false)
  }, [preset.label])

  const handleReset = useCallback(() => {
    onReset()
    setLabelError('')
  }, [onReset])

  return (
    <div
      className={cn(
        'border-border bg-surface-secondary rounded-xl border transition-colors',
        isEditing ? 'border-accent/30' : 'hover:border-border-secondary',
        preset.isCustomized && !isEditing && 'border-border-secondary'
      )}
    >
      <div className="flex items-center gap-2.5 px-4 py-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-lg border"
          style={{
            color: 'var(--selection-color-source, var(--accent))',
            backgroundColor:
              'color-mix(in srgb, var(--selection-color-source, var(--accent)) 12%, transparent)',
            borderColor:
              'color-mix(in srgb, var(--selection-color-source, var(--accent)) 26%, transparent)'
          }}
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-ql-13 text-foreground truncate font-semibold">
              {preset.label || preset.defaultLabel}
            </span>
            <span className="text-ql-10 text-muted shrink-0">
              · {preset.isPrimary ? t('preset_primary_short') : t('preset_menu_short')}
            </span>
          </div>
          {!isEditing && (
            <p
              className="text-ql-11 text-muted mt-0.5 line-clamp-2 leading-relaxed"
              title={preset.value || preset.defaultValue}
            >
              {preset.value || preset.defaultValue}
            </p>
          )}
        </div>
        {!isEditing && (
          <div className="flex shrink-0 items-center gap-1">
            {preset.isCustomized && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={handleReset}
                className="text-muted hover:text-foreground shrink-0 gap-1 px-1.5"
              >
                <ArrowCounterClockwise className="h-3 w-3" />
                <span className="text-ql-10">{t('reset')}</span>
              </Button>
            )}
            <Button
              ref={editButtonRef}
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setIsEditing(true)}
              className="text-muted hover:text-foreground shrink-0 gap-1 px-2"
            >
              <PencilSimple className="h-3 w-3" />
              <span className="text-ql-10">{t('preset_edit')}</span>
            </Button>
          </div>
        )}
      </div>

      {isEditing && (
        <div className="border-border mx-4 border-t pb-3">
          <div className="space-y-2.5 pt-3">
            <div className="space-y-1">
              <Label
                htmlFor={`preset-label-${preset.key}`}
                className="text-ql-10 text-muted tracking-ql-label px-0.5 font-semibold uppercase"
              >
                {t('prompt_label')}
              </Label>
              <Input
                id={`preset-label-${preset.key}`}
                ref={labelInputRef}
                value={preset.label}
                onChange={handleLabelChange}
                onBlur={() => setLabelError(preset.label.trim() ? '' : 'error_name_required')}
                placeholder={preset.defaultLabel}
                className="text-ql-12 h-8"
                aria-invalid={!!labelError}
                aria-describedby={labelError ? `preset-label-error-${preset.key}` : undefined}
              />
              {labelError && (
                <span
                  id={`preset-label-error-${preset.key}`}
                  role="alert"
                  className="text-danger text-ql-11 block px-1"
                >
                  {t(labelError)}
                </span>
              )}
            </div>
            <div className="space-y-1">
              <Label
                htmlFor={`preset-value-${preset.key}`}
                className="text-ql-10 text-muted tracking-ql-label px-0.5 font-semibold uppercase"
              >
                {t('prompt_prompt')}
              </Label>
              <Textarea
                id={`preset-value-${preset.key}`}
                value={preset.value}
                onChange={handleValueChange}
                placeholder={preset.defaultValue}
                rows={2}
                size="sm"
                className="text-ql-12 min-h-[52px] resize-none py-1.5 leading-snug"
              />
            </div>
          </div>

          <div className="border-border mt-3 flex items-center justify-center gap-2 border-t pt-2.5">
            {preset.isCustomized && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleReset}
                className="text-muted hover:text-foreground h-7 shrink-0 gap-1.5 px-3"
              >
                <ArrowCounterClockwise className="h-3.5 w-3.5" />
                <span className="text-ql-11">{t('reset')}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={closeEditor}
              className="h-7 shrink-0 gap-1.5 px-3"
            >
              <Check className="h-3.5 w-3.5" />
              <span className="text-ql-11">{t('preset_done')}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
})
