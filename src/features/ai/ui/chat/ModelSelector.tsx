import type { ApiConfig } from '@shared-core/types'

import { InlineSelector } from '@app/components/ui/inline-selector'

import { InputGroup, ScrollShadow, TextField } from '@heroui/react'
import { CaretDown, Check, MagnifyingGlass, Sparkle } from '@phosphor-icons/react'
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'

interface ModelSelectorProps {
  activeProvider: ApiConfig['providers'][number] | null
  selectedModel: string
  onSelectModel: (model: string) => void
}

const ModelSelector = memo(function ModelSelector({
  activeProvider,
  selectedModel,
  onSelectModel
}: ModelSelectorProps) {
  const { t } = useTranslation()
  const listboxId = useId()
  const [isOpen, setIsOpen] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const listRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  // A hidden-then-visible popup can make `autoFocus` a no-op, so the option
  // focus path must not run after the selector has already started closing.
  const isOpenRef = useRef(isOpen)
  isOpenRef.current = isOpen

  const allModels = useMemo(() => activeProvider?.models ?? [], [activeProvider])

  // Lowercase each model name once per catalogue, not on every keystroke.
  const searchableModels = useMemo(
    () => allModels.map((model) => ({ model, haystack: model.toLowerCase() })),
    [allModels]
  )

  const filteredModels = useMemo(() => {
    const query = modelSearch.toLowerCase()
    return searchableModels
      .filter((entry) => entry.haystack.includes(query))
      .map((entry) => entry.model)
  }, [searchableModels, modelSearch])

  const handleClose = useCallback(() => {
    setIsOpen(false)
    setModelSearch('')
    setActiveIndex(-1)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }, [])

  const handleSelect = useCallback(
    (model: string) => {
      onSelectModel(model)
      handleClose()
    },
    [onSelectModel, handleClose]
  )

  // Filtering can shrink the list without invalidating the index: the entry at
  // that index is then a *different* model, so the highlight would silently jump
  // and Enter would select a model the user never navigated to. Preserve the
  // highlighted model by identity and fall back to the selected model only when
  // the previous one is no longer in the results.
  const previousFilteredRef = useRef<string[]>([])
  useEffect(() => {
    const previousFiltered = previousFilteredRef.current
    previousFilteredRef.current = filteredModels
    if (!isOpen) return
    setActiveIndex((prev) => {
      const previousModel =
        prev >= 0 && prev < previousFiltered.length ? previousFiltered[prev] : undefined
      if (previousModel !== undefined) {
        const keptIndex = filteredModels.indexOf(previousModel)
        if (keptIndex >= 0) return keptIndex
      }
      const selectedIndex = filteredModels.indexOf(selectedModel)
      return selectedIndex >= 0 ? selectedIndex : -1
    })
  }, [isOpen, filteredModels, selectedModel])

  useEffect(() => {
    if (activeIndex >= 0) {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-model-index="${activeIndex}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (filteredModels.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % filteredModels.length)
    } else if (e.key === 'ArrowUp') {
      if (filteredModels.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => (prev <= 0 ? filteredModels.length - 1 : prev - 1))
    } else if (e.key === 'Enter') {
      // The active index can still be -1 right after typing. With a single
      // match, Enter should accept it instead of doing nothing.
      const target =
        activeIndex >= 0 && activeIndex < filteredModels.length
          ? filteredModels[activeIndex]
          : filteredModels.length === 1
            ? filteredModels[0]
            : undefined
      if (target !== undefined) {
        e.preventDefault()
        handleSelect(target)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      handleClose()
    } else if (e.key === 'Home') {
      if (filteredModels.length === 0) return
      e.preventDefault()
      setActiveIndex(0)
    } else if (e.key === 'End') {
      if (filteredModels.length === 0) return
      e.preventDefault()
      setActiveIndex(filteredModels.length - 1)
    }
  }

  // The active option is a real tab stop as well as an aria-activedescendant
  // target. Tabbing onto it (or letting InlineSelector move focus across the
  // options) must keep the highlight on the focused model, and Enter/Space must
  // select it exactly like the pointer does.
  const handleOptionKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>, model: string) => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
    e.preventDefault()
    e.stopPropagation()
    handleSelect(model)
  }

  if (!activeProvider) return null

  const currentDisplayName =
    selectedModel || activeProvider.defaultModel || t('api_chat_select_model')

  const activeDescendantId = activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined

  return (
    <div className="relative">
      <InlineSelector
        open={isOpen}
        onClose={handleClose}
        closeLabel={t('api_chat_close_selector')}
        popupClassName="max-h-[300px] min-w-[240px]"
        trigger={
          <button
            ref={triggerRef}
            type="button"
            onClick={() => {
              setIsOpen(!isOpen)
              setModelSearch('')
            }}
            className="group/btn text-ql-12 text-muted hover:text-foreground focus-visible:ring-focus border-border bg-default hover:border-border hover:bg-default-hover flex h-7 max-w-[220px] min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-medium shadow-[var(--surface-shadow)] transition-colors focus-visible:ring-2 focus-visible:outline-none"
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            data-state={isOpen ? 'open' : 'closed'}
          >
            <Sparkle className="text-accent/80 h-3 w-3 shrink-0" />

            <span
              className="text-foreground max-w-[140px] min-w-0 truncate font-medium"
              title={currentDisplayName}
            >
              {currentDisplayName}
            </span>
            <CaretDown className="text-muted motion-slow h-3 w-3 shrink-0 opacity-60 transition-transform group-data-[state=open]/btn:rotate-180" />
          </button>
        }
      >
        <div className="border-border relative mb-1 border-b pb-1.5">
          <TextField aria-label={t('api_chat_search_models')} className="w-full">
            <InputGroup variant="secondary" className="h-8 rounded-lg">
              <InputGroup.Prefix className="ps-2 pe-0">
                <MagnifyingGlass className="text-muted/60 size-3" />
              </InputGroup.Prefix>
              <InputGroup.Input
                // eslint-disable-next-line jsx-a11y/no-autofocus -- focus search input when popover opens
                autoFocus
                role="combobox"
                aria-expanded
                aria-controls={listboxId}
                aria-autocomplete="list"
                aria-activedescendant={activeDescendantId}
                aria-label={t('api_chat_search_models')}
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={t('api_chat_search_models')}
                onClick={(e) => e.stopPropagation()}
                className="h-full px-1.5"
              />
            </InputGroup>
          </TextField>
        </div>
        <ScrollShadow
          ref={listRef}
          id={listboxId}
          role="listbox"
          size={24}
          className="custom-scrollbar max-h-[200px] min-h-0 flex-1 space-y-0.5 p-0.5"
          style={{ '--scroll-shadow-scrollbar-size': '5px' } as CSSProperties}
        >
          {allModels.length === 0 ? (
            <div className="text-ql-11 text-muted px-3 py-3 text-center leading-normal">
              {t('api_chat_no_fetched_models')}
            </div>
          ) : filteredModels.length > 0 ? (
            filteredModels.map((model, index) => {
              const isSelected = model === selectedModel
              const isActive = index === activeIndex
              return (
                <div
                  key={model}
                  id={`${listboxId}-option-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={isActive ? 0 : -1}
                  data-model-index={index}
                  onPointerDown={() => handleSelect(model)}
                  onFocus={() => {
                    if (isOpenRef.current) setActiveIndex(index)
                  }}
                  onKeyDown={(e) => handleOptionKeyDown(e, model)}
                  title={model}
                  className={`text-ql-12 flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-mono font-medium transition-colors ${
                    isSelected
                      ? 'bg-default text-accent font-semibold'
                      : isActive
                        ? 'text-foreground bg-default'
                        : 'text-muted hover:text-foreground hover:bg-default'
                  }`}
                >
                  <span className="truncate">{model}</span>
                  {isSelected && <Check className="text-accent h-3.5 w-3.5 shrink-0" />}
                </div>
              )
            })
          ) : (
            <div className="text-ql-11 text-muted px-3 py-3 text-center">
              {t('api_chat_no_models_found')}
            </div>
          )}
        </ScrollShadow>
      </InlineSelector>
    </div>
  )
})

export default ModelSelector
