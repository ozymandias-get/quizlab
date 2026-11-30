import { usePrompts } from '@features/ai'

import { Label } from '@app/components/ui/label'
import { Textarea } from '@app/components/ui/textarea'
import { useToastActions } from '@app/providers'
import { useGridDragReorder } from '@shared/hooks/useGridDragReorder'
import {
  Button,
  EmptyState,
  SettingsTabIcon,
  SettingsTabIntro
} from '@shared/ui/components/primitives'

import { Accordion } from '@heroui/react'
import { Books, CaretDown, Check, Lightning, MagicWand, Plus, X } from '@phosphor-icons/react'
import { type FormEvent, memo, type ReactNode, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptItem } from './prompts/PromptItem'
import { QuickPresetsSection } from './prompts/QuickPresetsSection'

interface PromptSectionHeaderProps {
  icon: ReactNode
  title: string
  description: string
  count?: number
  activeLabel?: string
}

/**
 * Shared accordion header for the two prompt sections. The leading tile borrows
 * the intro chip's selection tint, while the chevron stays a plain glyph so the
 * header keeps one visual anchor instead of two competing boxes.
 */
const PromptSectionHeader = memo(function PromptSectionHeader({
  icon,
  title,
  description,
  count,
  activeLabel
}: PromptSectionHeaderProps) {
  return (
    <Accordion.Heading className="m-0">
      <Accordion.Trigger className="group focus-visible:ring-focus motion-normal ease-standard hover:bg-surface-secondary flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-xl border"
          style={{
            color: 'var(--selection-color-source, var(--accent))',
            backgroundColor:
              'color-mix(in srgb, var(--selection-color-source, var(--accent)) 12%, transparent)',
            borderColor:
              'color-mix(in srgb, var(--selection-color-source, var(--accent)) 26%, transparent)'
          }}
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-ql-13 text-foreground truncate font-semibold">{title}</span>
            {typeof count === 'number' && (
              <span className="text-ql-10 text-muted border-border bg-default rounded-full border px-1.5 py-px font-medium tabular-nums">
                {count}
              </span>
            )}
            {activeLabel && (
              <span className="text-ql-10 text-accent border-accent/25 bg-accent/10 inline-flex items-center gap-1 rounded-full border px-1.5 py-px font-medium">
                <span aria-hidden className="bg-accent size-1.5 rounded-full" />
                {activeLabel}
              </span>
            )}
          </div>
          <p className="text-ql-12 text-muted mt-0.5 line-clamp-1">{description}</p>
        </div>
        <span
          aria-hidden
          className="text-muted group-hover:text-foreground group-hover:bg-default flex size-7 shrink-0 items-center justify-center rounded-full transition-colors"
        >
          <Accordion.Indicator className="ms-0 h-4 w-4">
            <CaretDown />
          </Accordion.Indicator>
        </span>
      </Accordion.Trigger>
    </Accordion.Heading>
  )
})

const PromptsTab = memo(() => {
  const { t } = useTranslation()
  const { showSuccess, showError } = useToastActions()
  const {
    allPrompts,
    selectedPromptId,
    addPrompt,
    deletePrompt,
    selectPrompt,
    reorderPrompts,
    pinPrompt
  } = usePrompts()
  const [newPromptText, setNewPromptText] = useState('')

  const handleAddPrompt = useCallback(
    (e: FormEvent) => {
      e.preventDefault()
      if (!newPromptText.trim()) {
        showError(t('prompt_empty_error'))
        return
      }
      addPrompt(newPromptText)
      setNewPromptText('')
      showSuccess(t('prompt_added'))
    },
    [newPromptText, addPrompt, showSuccess, showError, t]
  )

  const handleDeletePrompt = useCallback(
    (id: string) => {
      deletePrompt(id)
      showSuccess(t('prompt_deleted'))
    },
    [deletePrompt, showSuccess, t]
  )

  const customPrompts = allPrompts.filter((p) => !p.isDefault)
  const defaultPrompts = allPrompts.filter((p) => p.isDefault)
  const selectedPrompt = allPrompts.find((prompt) => prompt.id === selectedPromptId)

  // Master reordered custom prompts by pointer drag. The arrow buttons remain
  // as the keyboard/assistive path; both end in the same persisted order.
  const {
    draggingId: draggingPromptId,
    dragOverId: dragOverPromptId,
    handleDragStart: handlePromptDragStart,
    handleDragOver: handlePromptDragOver,
    handleDragLeave: handlePromptDragLeave,
    handleDrop: handlePromptDrop,
    handleDragEnd: handlePromptDragEnd
  } = useGridDragReorder(
    customPrompts.map((prompt) => prompt.id),
    reorderPrompts
  )

  const promptGroups = [
    { title: t('custom_prompts'), items: customPrompts },
    { title: t('prompts_default_title'), items: defaultPrompts }
  ].filter((group) => group.items.length > 0)

  return (
    <div className="space-y-4 pb-4">
      <SettingsTabIntro
        icon={
          <SettingsTabIcon>
            <MagicWand className="h-5 w-5" />
          </SettingsTabIcon>
        }
        description={t('prompts_description')}
      />

      {/* HeroUI owns the open/close height, opacity and indicator rotation for
          both prompt sections. `allowsMultipleExpanded` keeps the previous
          behaviour where quick presets and the library can stay open together. */}
      <Accordion allowsMultipleExpanded hideSeparator className="flex flex-col gap-4">
        <Accordion.Item
          id="quick-prompts"
          className="border-border bg-surface hover:border-border-secondary overflow-hidden rounded-2xl border border-solid transition-colors"
        >
          <PromptSectionHeader
            icon={<Lightning className="h-4 w-4" />}
            title={t('prompts_quick_title')}
            description={t('prompts_quick_desc')}
          />
          <Accordion.Panel>
            <Accordion.Body className="border-border border-t px-4 py-4">
              <QuickPresetsSection />
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item
          id="prompt-library"
          className="border-border bg-surface hover:border-border-secondary overflow-hidden rounded-2xl border border-solid transition-colors"
        >
          <PromptSectionHeader
            icon={<Books className="h-4 w-4" />}
            title={t('prompts_title')}
            description={t('prompts_library_desc')}
            count={allPrompts.length}
            activeLabel={selectedPrompt ? t('prompts_selected_badge') : undefined}
          />
          <Accordion.Panel>
            <Accordion.Body className="border-border space-y-4 border-t px-4 py-4">
              <p className="text-ql-12 text-muted leading-relaxed">
                {t('prompts_auto_append_desc')}
              </p>

              {selectedPrompt && (
                <div className="border-accent/25 bg-accent/[0.06] flex items-start gap-2.5 rounded-xl border p-3">
                  <span
                    aria-hidden
                    className="bg-accent text-accent-foreground mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full"
                  >
                    <Check className="h-3 w-3" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-ql-10 text-accent tracking-ql-label font-semibold uppercase">
                      {t('active_prompt')}
                    </div>
                    <p className="text-ql-12 text-foreground mt-0.5 line-clamp-2 leading-snug">
                      {selectedPrompt.text}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => selectPrompt(selectedPrompt.id)}
                    className="text-muted hover:text-foreground -mt-1 -mr-1 shrink-0 gap-1 px-1.5"
                  >
                    <X className="h-3 w-3" />
                    <span className="text-ql-11">{t('prompts_clear_selection')}</span>
                  </Button>
                </div>
              )}

              {/* Ekle — tek satır, projeye uygun minimal */}
              <form
                onSubmit={handleAddPrompt}
                className="border-border bg-surface-secondary/60 focus-within:border-border-secondary rounded-xl border p-2.5 transition-colors"
              >
                <Label
                  htmlFor="prompt-textarea"
                  className="text-ql-10 text-muted tracking-ql-label mb-1 px-1 font-semibold uppercase"
                >
                  {t('prompts_new_label')}
                </Label>
                <Textarea
                  id="prompt-textarea"
                  value={newPromptText}
                  onChange={(e) => setNewPromptText(e.target.value)}
                  placeholder={t('prompt_placeholder')}
                  rows={2}
                  className="custom-scrollbar text-ql-13 min-h-[52px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                />
                <div className="border-border mt-1 flex justify-end border-t pt-2">
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    className="h-8 gap-1.5 rounded-lg px-3.5"
                    disabled={!newPromptText.trim()}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span className="text-ql-12">{t('add')}</span>
                  </Button>
                </div>
              </form>

              {/* Liste — sade, yoğunluk azaltılmış */}
              <div className="space-y-4">
                {promptGroups.map((group) => (
                  <div key={group.title} className="space-y-2">
                    <div className="text-muted flex items-center gap-2">
                      <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
                        {group.title}
                      </span>
                      <span className="text-ql-10 border-border bg-default shrink-0 rounded-full border px-1.5 py-px font-medium tabular-nums">
                        {group.items.length}
                      </span>
                      <span aria-hidden className="bg-border h-px flex-1" />
                    </div>
                    {group.items === customPrompts ? (
                      <div className="space-y-1.5" role="group" aria-label={group.title}>
                        {customPrompts.map((prompt, index) => (
                          <PromptItem
                            key={prompt.id}
                            prompt={prompt}
                            isSelected={selectedPromptId === prompt.id}
                            onSelect={selectPrompt}
                            onDelete={handleDeletePrompt}
                            onPin={pinPrompt}
                            onMoveUp={() => {
                              const ids = customPrompts.map((item) => item.id)
                              if (index <= 0) return
                              ;[ids[index - 1], ids[index]] = [ids[index], ids[index - 1]]
                              reorderPrompts(ids)
                            }}
                            onMoveDown={() => {
                              const ids = customPrompts.map((item) => item.id)
                              if (index >= ids.length - 1) return
                              ;[ids[index], ids[index + 1]] = [ids[index + 1], ids[index]]
                              reorderPrompts(ids)
                            }}
                            canMoveUp={index > 0}
                            canMoveDown={index < customPrompts.length - 1}
                            draggable
                            isDragging={draggingPromptId === prompt.id}
                            isDragOver={dragOverPromptId === prompt.id}
                            onDragStart={() => handlePromptDragStart(prompt.id)}
                            onDragOver={(event) => handlePromptDragOver(event, prompt.id)}
                            onDragLeave={(event) => handlePromptDragLeave(event, prompt.id)}
                            onDrop={handlePromptDrop}
                            onDragEnd={handlePromptDragEnd}
                            t={t}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-1.5" role="group" aria-label={group.title}>
                        {group.items.map((prompt) => (
                          <PromptItem
                            key={prompt.id}
                            prompt={prompt}
                            isSelected={selectedPromptId === prompt.id}
                            onSelect={selectPrompt}
                            onDelete={handleDeletePrompt}
                            t={t}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {allPrompts.length === 0 && (
                  <EmptyState
                    title={t('prompts_empty')}
                    size="sm"
                    bare
                    className="border-border bg-surface rounded-xl border border-dashed py-6"
                  />
                )}
              </div>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </div>
  )
})

PromptsTab.displayName = 'PromptsTab'

export default PromptsTab
