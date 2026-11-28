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
import { ChevronDown, Library, Plus, WandSparkles, Zap } from 'lucide-react'
import { type FormEvent, memo, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptItem } from './prompts/PromptItem'
import { QuickPresetsSection } from './prompts/QuickPresetsSection'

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
            <WandSparkles className="h-5 w-5" />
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
          className="border-border bg-surface overflow-hidden rounded-2xl border border-solid"
        >
          <Accordion.Heading className="m-0">
            <Accordion.Trigger className="focus-visible:ring-focus motion-normal ease-standard hover:bg-surface-secondary flex w-full items-center gap-2.5 px-4 py-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none">
              <span
                aria-hidden
                className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border"
              >
                <Zap className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1 text-left">
                <div className="text-ql-13 text-foreground truncate font-semibold">
                  {t('prompts_quick_title')}
                </div>
                <div className="text-ql-12 text-muted mt-0.5 line-clamp-1">
                  {t('prompts_quick_desc')}
                </div>
              </div>
              <span
                aria-hidden
                className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border"
              >
                <Accordion.Indicator className="ms-0 h-4 w-4">
                  <ChevronDown />
                </Accordion.Indicator>
              </span>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body className="border-border border-t px-4 py-4">
              <QuickPresetsSection />
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item
          id="prompt-library"
          className="border-border bg-surface overflow-hidden rounded-2xl border border-solid"
        >
          <Accordion.Heading className="m-0">
            <Accordion.Trigger className="focus-visible:ring-focus motion-normal ease-standard hover:bg-surface-secondary flex w-full items-center gap-2.5 px-4 py-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none">
              <span
                aria-hidden
                className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border"
              >
                <Library className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1 text-left">
                <div className="flex items-center gap-2">
                  <span className="text-ql-13 text-foreground truncate font-semibold">
                    {t('prompts_title')}
                  </span>
                  <span className="text-muted text-ql-10 border-border bg-default rounded-full border px-2 py-0.5 font-medium">
                    {allPrompts.length}
                  </span>
                  {selectedPromptId && (
                    <span className="bg-default text-accent border-accent/20 text-ql-10 shrink-0 rounded-full border px-2 py-0.5">
                      {t('prompts_selected_badge')}
                    </span>
                  )}
                </div>
                <p className="text-ql-12 text-muted mt-0.5 line-clamp-1">
                  {t('prompts_library_desc')}
                </p>
              </div>
              <span
                aria-hidden
                className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border"
              >
                <Accordion.Indicator className="ms-0 h-4 w-4">
                  <ChevronDown />
                </Accordion.Indicator>
              </span>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body className="border-border space-y-4 border-t px-4 py-4">
              <p className="text-ql-12 text-muted leading-relaxed">
                {t('prompts_auto_append_desc')}
              </p>

              {/* Ekle — tek satır, projeye uygun minimal */}
              <form
                onSubmit={handleAddPrompt}
                className="border-border bg-surface-secondary flex flex-col gap-2.5 rounded-xl border p-3"
              >
                <div className="text-ql-13 min-w-0 flex-1">
                  <Label htmlFor="prompt-textarea" className="sr-only">
                    {t('prompt_text')}
                  </Label>
                  <Textarea
                    id="prompt-textarea"
                    value={newPromptText}
                    onChange={(e) => setNewPromptText(e.target.value)}
                    placeholder={t('prompt_placeholder')}
                    rows={2}
                    className="custom-scrollbar text-ql-13 min-h-[56px] resize-none"
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    className="border-border-secondary bg-surface-tertiary text-foreground hover:bg-default-hover h-8 shrink-0 gap-1.5 rounded-lg border px-3.5"
                    disabled={!newPromptText.trim()}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span className="text-ql-12">{t('add')}</span>
                  </Button>
                </div>
              </form>

              {/* Durum */}
              <div className="text-ql-12 text-muted font-medium">
                {selectedPromptId ? (
                  <span className="text-accent">✓ {t('active_prompt')}</span>
                ) : (
                  <span>{t('no_prompt_selected')}</span>
                )}
                <span className="ml-2">· {allPrompts.length} prompt</span>
              </div>

              {/* Liste — sade, yoğunluk azaltılmış */}
              <div className="space-y-4">
                {promptGroups.map((group) => (
                  <div key={group.title} className="space-y-2">
                    <div className="text-muted flex items-center gap-2">
                      <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
                        {group.title}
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

              {selectedPromptId && (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => selectPrompt(selectedPromptId)}
                    className="text-muted h-7"
                  >
                    <span className="text-ql-12">{t('prompts_clear_selection')}</span>
                  </Button>
                </div>
              )}
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </div>
  )
})

PromptsTab.displayName = 'PromptsTab'

export default PromptsTab
