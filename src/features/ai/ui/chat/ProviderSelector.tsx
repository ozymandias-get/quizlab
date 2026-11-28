import type { ApiConfig } from '@shared-core/types'

import { InlineSelector } from '@app/components/ui/inline-selector'
import { Button } from '@shared/ui/components/primitives'

import { Check, ChevronDown, Database } from 'lucide-react'
import { memo, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

interface ProviderSelectorProps {
  config: ApiConfig | null
  activeProvider: ApiConfig['providers'][number] | null
  activeProviderId: string
  onSelectProvider: (id: string) => void
}

const ProviderSelector = memo(function ProviderSelector({
  config,
  activeProvider,
  activeProviderId,
  onSelectProvider
}: ProviderSelectorProps) {
  const { t } = useTranslation()
  const [showProviderSelector, setShowProviderSelector] = useState(false)

  const handleSelect = useCallback(
    (id: string) => {
      onSelectProvider(id)
      setShowProviderSelector(false)
    },
    [onSelectProvider]
  )

  if (!config || config.providers?.length === 0) return null

  return (
    <div className="relative">
      <InlineSelector
        open={showProviderSelector}
        onClose={() => setShowProviderSelector(false)}
        closeLabel={t('close')}
        popupClassName="min-w-[200px]"
        trigger={
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-state={showProviderSelector ? 'open' : 'closed'}
            onClick={() => setShowProviderSelector(!showProviderSelector)}
            className="text-ql-12 border-border bg-default hover:border-border hover:bg-default-hover h-7 max-w-[220px] min-w-0 gap-1.5 rounded-lg px-2.5 font-medium shadow-2xs focus-visible:ring-offset-0"
            aria-haspopup="listbox"
            aria-expanded={showProviderSelector}
          >
            <Database className="text-muted/80 h-3.5 w-3.5 shrink-0" />

            <span
              className="text-foreground min-w-0 truncate"
              title={activeProvider?.name || t('api_chat_select_provider')}
            >
              {activeProvider?.name || t('api_chat_select_provider')}
            </span>
            <ChevronDown className="text-muted motion-slow h-3 w-3 opacity-60 transition-transform group-data-[state=open]/button:rotate-180" />
          </Button>
        }
      >
        <div role="listbox" className="space-y-0.5">
          {config.providers.map((p) => {
            const isSelected = p.id === activeProviderId
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelect(p.id)}
                className={`text-ql-12 focus-visible:text-foreground focus-visible:bg-default flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-medium transition-colors focus-visible:outline-none ${
                  isSelected
                    ? 'bg-default text-accent font-semibold'
                    : 'text-muted hover:text-foreground hover:bg-default'
                }`}
              >
                <span className="truncate">{p.name || p.baseUrl}</span>
                {isSelected && <Check className="text-accent h-3.5 w-3.5 shrink-0" />}
              </button>
            )
          })}
        </div>
      </InlineSelector>
    </div>
  )
})

export default ProviderSelector
