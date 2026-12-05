import { useClearAiModelData, useDeleteCustomAi } from '@platform/electron/api/useSettingsAiApi'

import { ConfirmDialog } from '@app/components/ui/confirm-dialog'
import { useToastActions } from '@app/providers'
import {
  useAiContentHostActions,
  useAiModelActions,
  useAiModelsCatalog
} from '@app/providers/ai-context'
import { useConfirmDialog } from '@shared/hooks'
import { Logger } from '@shared/lib/logger'
import { SettingsSection, SettingsTabIcon } from '@shared/ui/components/primitives'
import { GridIcon } from '@ui/components/Icons'

import { memo, type MouseEvent, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import AddAiModelForm from './models/AddAiModelForm'
import AiModelList from './models/AiModelList'
import SettingsCollectionTabShell from './shared/SettingsCollectionTabShell'

const MODELS_ICON = (
  <SettingsTabIcon>
    <GridIcon className="h-5 w-5" />
  </SettingsTabIcon>
)

const ModelsTab = memo(() => {
  const { enabledModels, favoriteModels, aiSites, defaultAiModel } = useAiModelsCatalog()
  const { setEnabledModels, setDefaultAiModel, toggleFavoriteModel } = useAiModelActions()
  const { reloadActiveContent } = useAiContentHostActions()
  const { t } = useTranslation()
  const { showError } = useToastActions()
  const { mutateAsync: deleteCustomAi, isPending: isDeleting } = useDeleteCustomAi()
  const { mutateAsync: clearAiModelData, isPending: isClearingModelData } = useClearAiModelData()
  const [showAddForm, setShowAddForm] = useState(false)
  const MIN_ENABLED_MODELS = 1

  const { confirm, props: confirmProps } = useConfirmDialog()

  const modelsList = useMemo(() => Object.values(aiSites).map((site) => site.id), [aiSites])

  const toggleModel = useCallback(
    (key: string) => {
      if (enabledModels.includes(key)) {
        // Count only ids that are still in the catalogue: a stale id left by an
        // older build must not make the last real AI platform look removable.
        const enabledModelIds = enabledModels.filter((id) => modelsList.includes(id))
        if (enabledModelIds.length <= MIN_ENABLED_MODELS) return

        const newModels = enabledModels.filter((model) => model !== key)
        if (defaultAiModel === key) {
          const nextDefault = newModels.find((id) => modelsList.includes(id))
          if (nextDefault) setDefaultAiModel(nextDefault)
        }
        setEnabledModels(newModels)
        return
      }

      setEnabledModels([...enabledModels, key])
    },
    [enabledModels, modelsList, setEnabledModels, defaultAiModel, setDefaultAiModel]
  )

  const enabledModelsCount = useMemo(
    () => modelsList.filter((id) => enabledModels.includes(id)).length,
    [enabledModels, modelsList]
  )

  const handleDeleteAi = useCallback(
    async (e: MouseEvent, id: string, name: string) => {
      e.stopPropagation()
      if (!(await confirm({ title: t('confirm_delete', { name }), variant: 'destructive' }))) return

      try {
        await deleteCustomAi(id)

        if (enabledModels.includes(id)) {
          const newModels = enabledModels.filter((model) => model !== id)
          const enabledAfterDelete = newModels.filter((modelId) => modelsList.includes(modelId))
          // Deleting the last enabled platform must not leave the app with no
          // platform, and must not switch on every platform the user had turned
          // off. Move to exactly one safe fallback instead.
          const fallbackModel = modelsList.find((modelId) => modelId !== id)
          const nextModels =
            enabledAfterDelete.length > 0 ? newModels : fallbackModel ? [fallbackModel] : []
          setEnabledModels(nextModels)

          if (defaultAiModel === id) {
            const nextDefault = enabledAfterDelete[0] ?? fallbackModel
            if (nextDefault) setDefaultAiModel(nextDefault)
          }
        }
      } catch (error) {
        Logger.error('[ModelsTab] deleteCustomAi failed', error)
        showError('toast_ai_config_delete_failed')
      }
    },
    [
      t,
      enabledModels,
      modelsList,
      setEnabledModels,
      deleteCustomAi,
      defaultAiModel,
      setDefaultAiModel,
      showError,
      confirm
    ]
  )

  const handleAddSuccess = useCallback(
    (id: string) => {
      if (id && !enabledModels.includes(id)) {
        setEnabledModels([...enabledModels, id])
      }
    },
    [enabledModels, setEnabledModels]
  )

  const handleClearModelData = useCallback(
    async (e: MouseEvent, id: string, name: string, onConfirmed?: () => void) => {
      e.stopPropagation()
      if (
        !(await confirm({
          title: t('confirm_clear_ai_model_data', { name }),
          variant: 'destructive'
        }))
      )
        return

      onConfirmed?.()
      try {
        const platform = aiSites[id]
        await clearAiModelData({
          id,
          partition: platform?.partition || 'persist:ai_session'
        })
        reloadActiveContent()
      } catch (error) {
        Logger.error('[ModelsTab] clearAiModelData failed', error)
        showError('toast_ai_model_data_clear_failed')
      }
    },
    [t, aiSites, clearAiModelData, reloadActiveContent, showError, confirm]
  )

  return (
    <>
      <SettingsCollectionTabShell
        icon={MODELS_ICON}
        showAddForm={showAddForm}
        addLabel={t('add_custom_ai')}
        cancelLabel={t('cancel')}
        description={t('ai_platforms_description')}
        onToggleAddForm={() => setShowAddForm((current) => !current)}
        addForm={
          <AddAiModelForm
            showAddForm={showAddForm}
            setShowAddForm={setShowAddForm}
            onSuccess={handleAddSuccess}
            t={t}
          />
        }
        list={
          <SettingsSection icon={<GridIcon className="h-4 w-4" />} title={t('ai_platforms')}>
            <AiModelList
              modelsList={modelsList}
              enabledModels={enabledModels}
              favoriteModels={favoriteModels}
              toggleFavoriteModel={toggleFavoriteModel}
              aiSites={aiSites}
              toggleModel={toggleModel}
              handleDeleteAi={handleDeleteAi}
              handleClearModelData={handleClearModelData}
              isDeleting={isDeleting}
              isClearingModelData={isClearingModelData}
              minEnabledModels={MIN_ENABLED_MODELS}
              defaultAiModel={defaultAiModel}
              setDefaultAiModel={setDefaultAiModel}
              t={t}
            />
          </SettingsSection>
        }
        footer={
          <div className="border-border space-y-1 border-t px-1 pt-4">
            <p className="text-ql-12 text-muted">
              {t('active_platforms')}:{' '}
              <span className="text-foreground tabular-nums">
                {enabledModelsCount} / {modelsList.length}
              </span>{' '}
              {t('ai_platforms_count')}
            </p>
            <p className="text-ql-12 text-muted">{t('ai_platforms_hint')}</p>
          </div>
        }
      />
      <ConfirmDialog {...confirmProps} />
    </>
  )
})

ModelsTab.displayName = 'ModelsTab'

export default ModelsTab
