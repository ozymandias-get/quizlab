import type { ApiConfig } from '@shared-core/types'

import { ListBox, Select } from '@heroui/react'
import { Database } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

interface ProviderSelectorProps {
  config: ApiConfig | null
  activeProvider: ApiConfig['providers'][number] | null
  activeProviderId: string
  onSelectProvider: (id: string) => void
}

const ProviderSelector = memo(function ProviderSelector({
  config,
  activeProviderId,
  onSelectProvider
}: ProviderSelectorProps) {
  const { t } = useTranslation()

  if (!config || config.providers?.length === 0) return null

  return (
    <Select
      selectedKey={activeProviderId || null}
      onSelectionChange={(key) => onSelectProvider(String(key))}
      aria-label={t('api_chat_select_provider')}
    >
      <Select.Trigger className="text-ql-12 border-border bg-default hover:border-border hover:bg-default-hover focus-visible:ring-focus flex h-7 max-w-[220px] min-w-0 items-center gap-1.5 rounded-lg border px-2.5 font-medium shadow-[var(--surface-shadow)] transition-colors outline-none focus-visible:ring-2">
        <Database className="text-muted/80 size-3.5 shrink-0" />
        <Select.Value className="text-foreground min-w-0 truncate" />
        <Select.Indicator className="text-muted size-3 opacity-60" />
      </Select.Trigger>

      <Select.Popover
        data-escape-owned=""
        placement="bottom start"
        offset={8}
        className="min-w-[200px]"
      >
        <ListBox>
          {config.providers.map((provider) => {
            const name = provider.name || provider.baseUrl
            return (
              <ListBox.Item key={provider.id} id={provider.id} textValue={name}>
                <span className="truncate">{name}</span>
                <ListBox.ItemIndicator />
              </ListBox.Item>
            )
          })}
        </ListBox>
      </Select.Popover>
    </Select>
  )
})

export default ProviderSelector
