import type { ApiConfig } from '@shared-core/types'

import { Input } from '@app/components/ui/input'

import { ComboBox, ListBox } from '@heroui/react'
import { Sparkles } from 'lucide-react'
import { memo, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

interface ModelSelectorProps {
  activeProvider: ApiConfig['providers'][number] | null
  selectedModel: string
  onSelectModel: (model: string) => void
}

/**
 * Searchable model picker.
 *
 * HeroUI's ComboBox owns the whole popup contract: portal placement, viewport
 * flipping, outside-click dismissal, Escape ownership, focus restoration,
 * active-descendant keyboard navigation, filtering and the empty-collection
 * state. The component only keeps the app's compact trigger and provider
 * catalogue, so none of that behaviour is reimplemented locally.
 */
const ModelSelector = memo(function ModelSelector({
  activeProvider,
  selectedModel,
  onSelectModel
}: ModelSelectorProps) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)

  const allModels = useMemo(() => activeProvider?.models ?? [], [activeProvider])

  if (!activeProvider) return null

  // A configured model can outlive a stale/not-yet-fetched catalogue. Keep it
  // visible as the selected row instead of blanking the field.
  const options =
    selectedModel && !allModels.includes(selectedModel) ? [selectedModel, ...allModels] : allModels
  const effectiveModel = selectedModel || activeProvider.defaultModel
  const selectedKey = effectiveModel && options.includes(effectiveModel) ? effectiveModel : null

  return (
    <ComboBox
      aria-label={t('api_chat_select_model')}
      className="w-[200px] max-w-full min-w-0 shrink"
      allowsEmptyCollection
      selectedKey={selectedKey}
      onOpenChange={(open) => {
        // The closed field shows the selected model. Selecting the text on open
        // lets the user type a new search immediately instead of editing the
        // old model name.
        if (!open) return
        requestAnimationFrame(() => inputRef.current?.select())
      }}
      onSelectionChange={(key) => {
        if (key == null) return
        const next = String(key)
        if (next === selectedModel) return
        onSelectModel(next)
      }}
    >
      <ComboBox.InputGroup className="relative">
        <Sparkles
          aria-hidden
          className="text-accent/80 pointer-events-none absolute start-2.5 z-10 size-3"
        />
        <Input
          ref={inputRef}
          size="sm"
          className="text-foreground ps-7 pe-7 font-medium"
          placeholder={t('api_chat_select_model')}
        />
        <ComboBox.Trigger aria-label={t('api_chat_search_models')} />
      </ComboBox.InputGroup>

      <ComboBox.Popover placement="bottom start" offset={6} className="min-w-[220px]">
        <ListBox
          className="custom-scrollbar max-h-[240px] overflow-y-auto p-0.5"
          renderEmptyState={() => (
            <div className="text-ql-11 text-muted px-3 py-3 text-center leading-normal">
              {options.length === 0
                ? t('api_chat_no_fetched_models')
                : t('api_chat_no_models_found')}
            </div>
          )}
        >
          {options.map((model) => (
            <ListBox.Item key={model} id={model} textValue={model} className="font-mono">
              <span className="truncate">{model}</span>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </ComboBox.Popover>
    </ComboBox>
  )
})

export default ModelSelector
