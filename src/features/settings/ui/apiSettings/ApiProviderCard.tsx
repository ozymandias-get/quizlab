import type { ApiProviderConfig } from '@shared-core/types'

import { Badge } from '@app/components/ui/badge'
import { Input } from '@app/components/ui/input'
import { Label } from '@app/components/ui/label'
import { Button, IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { InputGroup, ListBox, SearchField } from '@heroui/react'
import { Eye, EyeOff, KeyRound, Sparkles, Trash2 } from 'lucide-react'
import { memo, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import SettingsToggleSwitch from '../shared/SettingsToggleSwitch'
import { DEFAULT_PLACEHOLDERS, PROVIDER_PLACEHOLDERS } from './constants'
import {
  validateProviderBaseUrl as validateBaseUrl,
  validateProviderName as validateName
} from './providerValidation'

const FIELD_INPUT_CLASS = 'text-ql-12'

interface ApiProviderCardProps {
  provider: ApiProviderConfig
  testResult: string
  testing: boolean
  fetchingModels: boolean
  onUpdate: (id: string, patch: Partial<ApiProviderConfig>) => void
  onRemove: (id: string) => void
  onTestConnection: (id: string) => void
  onFetchModels: (id: string) => void
}

function ApiProviderCard({
  provider,
  testResult,
  testing,
  fetchingModels,
  onUpdate,
  onRemove,
  onTestConnection,
  onFetchModels
}: ApiProviderCardProps) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [nameError, setNameError] = useState('')
  const [baseUrlError, setBaseUrlError] = useState('')
  const nameId = useId()
  const baseUrlId = useId()
  const apiKeyId = useId()
  const defaultModelId = useId()
  const localNetworkId = useId()
  const localNetworkDescId = useId()
  const nameErrorId = useId()
  const baseUrlErrorId = useId()

  const filteredModels = (provider.models || []).filter((m) =>
    search ? m.toLowerCase().includes(search.toLowerCase()) : true
  )

  const isTestSuccess = testResult.startsWith('OK')
  const placeholders = PROVIDER_PLACEHOLDERS[provider.providerType] || DEFAULT_PLACEHOLDERS

  return (
    <div className="group border-border bg-surface-secondary @container flex flex-col gap-4 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant="muted" className="tracking-ql-label font-mono uppercase">
            {provider.providerType}
          </Badge>
          <span className="text-ql-13 text-foreground truncate font-semibold">
            {provider.name || t('unnamed_provider')}
          </span>
          <Badge
            variant={provider.enabled ? 'success' : 'muted'}
            className="text-ql-10 shrink-0 rounded-full px-2 py-0 font-medium"
          >
            {t(provider.enabled ? 'model_active' : 'model_inactive')}
          </Badge>
        </div>
        <WithTooltip label={t('delete')}>
          <IconButton
            type="button"
            size="compact"
            variant="ghost"
            onClick={() => onRemove(provider.id)}
            aria-label={t('delete')}
            className="text-muted hover:bg-danger/10 hover:text-danger -mr-1 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 motion-reduce:opacity-100 pointer-coarse:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
        </WithTooltip>
      </div>

      <div className="grid grid-cols-1 gap-4 @min-[520px]:grid-cols-2">
        <div className="text-ql-12 flex flex-col gap-1.5">
          <Label htmlFor={nameId} className="text-ql-11 text-muted font-medium">
            {t('name')}
          </Label>
          <Input
            id={nameId}
            value={provider.name}
            onChange={(e) => {
              onUpdate(provider.id, { name: e.target.value })
              if (nameError) setNameError(validateName(e.target.value))
            }}
            onBlur={() => setNameError(validateName(provider.name))}
            placeholder={t('api_chat_placeholder_provider')}
            aria-invalid={!!nameError}
            aria-describedby={nameError ? nameErrorId : undefined}
            className={FIELD_INPUT_CLASS}
          />
          {/* Reserved slot: a validation message mutates this line, never the
              card's height, so the controls underneath stay put. */}
          <span
            id={nameErrorId}
            role="alert"
            aria-live="polite"
            className="text-danger text-ql-11 block min-h-[1.25rem] px-1"
          >
            {nameError ? t(nameError) : ''}
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={baseUrlId} className="text-ql-11 text-muted font-medium">
            {t('api_chat_base_url')}
          </Label>
          <div className="text-ql-12 font-mono">
            <Input
              id={baseUrlId}
              value={provider.baseUrl}
              onChange={(e) => {
                onUpdate(provider.id, { baseUrl: e.target.value })
                if (baseUrlError) setBaseUrlError(validateBaseUrl(e.target.value))
              }}
              onBlur={() => setBaseUrlError(validateBaseUrl(provider.baseUrl))}
              placeholder="https://api.openai.com/v1"
              aria-invalid={!!baseUrlError}
              aria-describedby={baseUrlError ? baseUrlErrorId : undefined}
              className="text-ql-12"
            />
          </div>
          <span
            id={baseUrlErrorId}
            role="alert"
            aria-live="polite"
            className="text-danger text-ql-11 block min-h-[1.25rem] px-1"
          >
            {baseUrlError ? t(baseUrlError) : ''}
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={apiKeyId} className="text-ql-11 text-muted font-medium">
            {t('api_chat_api_key')}
          </Label>
          <InputGroup variant="secondary" className="text-ql-12 h-8.5 rounded-lg font-mono">
            <InputGroup.Prefix className="ps-2.5 pe-0">
              <KeyRound className="text-muted size-3.5" />
            </InputGroup.Prefix>
            <InputGroup.Input
              id={apiKeyId}
              type={showApiKey ? 'text' : 'password'}
              value={provider.apiKey}
              onChange={(e) => onUpdate(provider.id, { apiKey: e.target.value })}
              placeholder={placeholders.apiKey}
              className="text-ql-12 h-full px-2"
            />
            <InputGroup.Suffix className="pe-1">
              <IconButton
                type="button"
                size="compact"
                variant="ghost"
                onClick={() => setShowApiKey((prev) => !prev)}
                className="text-muted hover:text-foreground"
                aria-label={showApiKey ? t('api_chat_hide_api_key') : t('api_chat_show_api_key')}
              >
                {showApiKey ? <EyeOff /> : <Eye />}
              </IconButton>
            </InputGroup.Suffix>
          </InputGroup>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={defaultModelId} className="text-ql-11 text-muted font-medium">
            {t('api_chat_default_model')}
          </Label>
          <InputGroup variant="secondary" className="text-ql-12 h-8.5 rounded-lg font-mono">
            <InputGroup.Prefix className="ps-2.5 pe-0">
              <Sparkles className="text-muted size-3.5" />
            </InputGroup.Prefix>
            <InputGroup.Input
              id={defaultModelId}
              value={provider.defaultModel}
              onChange={(e) => onUpdate(provider.id, { defaultModel: e.target.value })}
              className="text-ql-12 h-full px-2"
              placeholder={placeholders.model}
            />
          </InputGroup>
        </div>
      </div>

      <div className="border-border bg-surface flex items-start gap-3 rounded-xl border p-3">
        <SettingsToggleSwitch
          id={localNetworkId}
          aria-describedby={localNetworkDescId}
          checked={provider.allowLocalNetwork === true}
          onChange={(checked) => onUpdate(provider.id, { allowLocalNetwork: checked })}
          size="sm"
          className="mt-0.5 shrink-0"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <Label htmlFor={localNetworkId} className="text-ql-11 font-medium">
            {t('api_chat_allow_local_network')}
          </Label>
          <p id={localNetworkDescId} className="text-ql-11 text-muted">
            {t('api_chat_allow_local_network_desc')}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onTestConnection(provider.id)}
          disabled={testing}
        >
          <span className="text-ql-11">
            {testing ? t('testing') : t('api_chat_test_connection')}
          </span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onFetchModels(provider.id)}
          disabled={fetchingModels || !provider.apiKey || !provider.baseUrl}
        >
          <span className="text-ql-11">
            {fetchingModels ? t('fetching') : t('api_chat_fetch_models')}
          </span>
        </Button>

        {testResult && (
          <Badge
            variant={isTestSuccess ? 'success' : 'destructive'}
            className="text-ql-11 max-w-full truncate"
          >
            {testResult}
          </Badge>
        )}
      </div>

      {(provider.models || []).length > 0 && (
        <div className="border-border flex flex-col gap-2 border-t pt-4">
          <div className="flex items-center gap-2">
            <label className="text-ql-11 text-muted shrink-0 font-medium tabular-nums">
              {t('api_chat_models_count')} ({provider.models.length})
            </label>
            <SearchField
              fullWidth
              value={search}
              onChange={setSearch}
              onClear={() => setSearch('')}
              aria-label={t('api_chat_search_models')}
              className="text-ql-12 min-w-0 flex-1"
            >
              <SearchField.Group className="border-field-border bg-field focus-within:border-focus/60 h-8 w-full rounded-lg transition-colors">
                <SearchField.SearchIcon className="text-muted ms-2 size-3" />
                <SearchField.Input
                  placeholder={t('api_chat_search_models')}
                  className="text-ql-12 min-w-0 px-1.5"
                />
                {search && (
                  <SearchField.ClearButton
                    aria-label={t('api_chat_clear_search')}
                    className="text-muted hover:text-foreground me-1"
                  />
                )}
              </SearchField.Group>
            </SearchField>
          </div>
          <div className="custom-scrollbar border-border bg-surface max-h-[140px] overflow-y-auto rounded-lg border p-1">
            {filteredModels.length === 0 ? (
              <p className="text-ql-11 text-muted px-2 py-1">{t('api_chat_no_models_found')}</p>
            ) : (
              <ListBox
                aria-label={t('api_chat_default_model')}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={provider.defaultModel ? [provider.defaultModel] : []}
                onSelectionChange={(keys) => {
                  if (keys === 'all') return
                  const next = [...keys][0]
                  if (typeof next === 'string') {
                    onUpdate(provider.id, { defaultModel: next })
                  }
                }}
                className="gap-0 p-0 [&>*+*]:mt-0"
              >
                {filteredModels.map((m) => (
                  <ListBox.Item
                    key={m}
                    id={m}
                    textValue={m}
                    className="text-ql-11 text-muted data-[selected]:bg-default data-[selected]:text-accent data-[hovered]:text-foreground min-h-0 rounded-md px-2.5 py-1 font-mono data-[selected]:font-semibold"
                  >
                    {m}
                  </ListBox.Item>
                ))}
              </ListBox>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default memo(ApiProviderCard)
