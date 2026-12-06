import {
  GOOGLE_AI_WEB_SESSION_PARTITION,
  GOOGLE_WEB_SESSION_APPS
} from '@shared-core/constants/googleAiWebApps'
import { getSiteSessionMemberAppName } from '@shared-core/constants/siteSessionMemberApps'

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
import { SettingsTabIcon } from '@shared/ui/components/primitives'
import { GridIcon } from '@ui/components/Icons'

import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import AddAiModelForm from './models/AddAiModelForm'
import AiModelList from './models/AiModelList'
import ChromeIntegrationSection from './models/ChromeIntegrationSection'
import GoogleSharedSessionSection from './models/GoogleSharedSessionSection'
import PlatformDetails from './models/PlatformDetails'
import {
  findGoogleSessionView,
  findPlatformSessionView,
  isGoogleSharedSessionView
} from './models/platformSessionMapping'
import { useSelectorsTabController } from './selectors/hooks/useSelectorsTabController'
import { resolveSelectorView } from './selectors/selectorView'
import SettingsCollectionTabShell from './shared/SettingsCollectionTabShell'
import { useSiteSessionsState } from './siteSessions/useSiteSessionsState'

const MODELS_ICON = (
  <SettingsTabIcon>
    <GridIcon className="h-5 w-5" />
  </SettingsTabIcon>
)

interface ModelsTabProps {
  onClose?: () => void
}

const ModelsTab = memo(function ModelsTab({ onClose }: ModelsTabProps = {}) {
  const { enabledModels, favoriteModels, aiSites, defaultAiModel } = useAiModelsCatalog()
  const { setEnabledModels, setDefaultAiModel, toggleFavoriteModel } = useAiModelActions()
  const { reloadActiveContent } = useAiContentHostActions()
  const { t } = useTranslation()
  const translate = useCallback(
    (key: string, params?: Record<string, string>) => (params ? t(key, params) : t(key)),
    [t]
  )
  const { showError } = useToastActions()
  const { mutateAsync: deleteCustomAi, isPending: isDeleting } = useDeleteCustomAi()
  const { mutateAsync: clearAiModelData, isPending: isClearingModelData } = useClearAiModelData()
  const [showAddForm, setShowAddForm] = useState(false)
  const [expandedPlatformId, setExpandedPlatformId] = useState<string | null>(null)
  const [exitingPlatformId, setExitingPlatformId] = useState<string | null>(null)
  const expandedPlatformIdRef = useRef<string | null>(null)
  expandedPlatformIdRef.current = expandedPlatformId
  const MIN_ENABLED_MODELS = 1

  const { confirm, props: confirmProps } = useConfirmDialog()
  const sessions = useSiteSessionsState()
  const selectorsController = useSelectorsTabController({ onCloseSettings: onClose })
  const googleSectionRef = useRef<HTMLDivElement>(null)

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

  const performDeleteAi = useCallback(
    async (id: string, name: string) => {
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

  const performClearModelData = useCallback(
    async (id: string, name: string) => {
      const platform = aiSites[id]
      const usesGooglePartition = platform?.partition === GOOGLE_AI_WEB_SESSION_PARTITION
      // The Google apps share one partition. Naming the affected apps here is
      // the only place the destructive confirmation can tell the user that
      // resetting Gemini also signs AI Studio, NotebookLM and Drive out.
      const title = usesGooglePartition
        ? t('confirm_clear_ai_model_data_google', {
            name,
            apps: GOOGLE_WEB_SESSION_APPS.map((app) => getSiteSessionMemberAppName(app.id)).join(
              ', '
            )
          })
        : t('confirm_clear_ai_model_data', { name })

      if (!(await confirm({ title, variant: 'destructive' }))) return

      try {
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

  const handleToggleExpanded = useCallback((key: string) => {
    const current = expandedPlatformIdRef.current

    if (current === key) {
      // Keep the heavy details mounted while HeroUI animates the panel closed.
      setExitingPlatformId(key)
      setExpandedPlatformId(null)
      return
    }

    // Opening another platform starts its close immediately, so a quick switch
    // never waits for the previous panel. At most the closing and opening rows
    // hold details during the transition.
    if (current) {
      setExitingPlatformId(current)
    } else {
      // Reopening a row that is still collapsing cancels its exit.
      setExitingPlatformId((previous) => (previous === key ? null : previous))
    }
    setExpandedPlatformId(key)
  }, [])

  const handleCloseAnimationEnd = useCallback((key: string) => {
    setExitingPlatformId((current) => (current === key ? null : current))
  }, [])

  const handleManageGoogleSession = useCallback(() => {
    const element = googleSectionRef.current
    if (!element) return
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    element.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'nearest'
    })
  }, [])

  const googleView = useMemo(() => findGoogleSessionView(sessions.views), [sessions.views])

  const renderDetails = useCallback(
    (key: string) => {
      const site = aiSites[key]
      if (!site) return null
      const sessionView = findPlatformSessionView(key, sessions.views)
      const selectorView = resolveSelectorView({
        aiKey: key,
        ai: site,
        selectors: selectorsController.selectors,
        tabs: selectorsController.tabs,
        currentAI: selectorsController.currentAI,
        hasContent: selectorsController.hasContent,
        validation: selectorsController.validationState[key]
      })

      return (
        <PlatformDetails
          aiKey={key}
          site={site}
          t={translate}
          isEnabled={enabledModels.includes(key)}
          isDefault={defaultAiModel === key}
          isDeleting={isDeleting}
          isClearingData={isClearingModelData}
          onSetDefault={() => setDefaultAiModel(key)}
          onClearData={() => void performClearModelData(site.id, site.name)}
          onDelete={() => void performDeleteAi(site.id, site.name)}
          selectorView={selectorView}
          isSavingSelectors={selectorsController.isSaving}
          isDeletingSelectors={selectorsController.isDeleting}
          isTestingSelectors={selectorsController.isTesting}
          onOpenSite={selectorsController.handleOpenSite}
          onSubmitModeChange={selectorsController.handleSubmitModeChange}
          onTestSelectors={selectorsController.handleTestSelectors}
          onDeleteSelectors={selectorsController.handleDeleteSelectors}
          sessionView={sessionView}
          sessionQueryState={sessions.queryState}
          isGoogleSharedSession={isGoogleSharedSessionView(sessionView)}
          isSessionBusy={sessions.isBusy}
          onToggleSession={sessions.onToggle}
          onManageGoogleSession={handleManageGoogleSession}
        />
      )
    },
    [
      aiSites,
      sessions.views,
      sessions.queryState,
      sessions.isBusy,
      sessions.onToggle,
      selectorsController.selectors,
      selectorsController.tabs,
      selectorsController.currentAI,
      selectorsController.hasContent,
      selectorsController.validationState,
      selectorsController.isSaving,
      selectorsController.isDeleting,
      selectorsController.isTesting,
      selectorsController.handleOpenSite,
      selectorsController.handleSubmitModeChange,
      selectorsController.handleTestSelectors,
      selectorsController.handleDeleteSelectors,
      enabledModels,
      defaultAiModel,
      isDeleting,
      isClearingModelData,
      setDefaultAiModel,
      performClearModelData,
      performDeleteAi,
      handleManageGoogleSession,
      translate
    ]
  )

  return (
    <>
      <SettingsCollectionTabShell
        icon={MODELS_ICON}
        showAddForm={showAddForm}
        addLabel={t('add_custom_ai')}
        cancelLabel={t('cancel')}
        description={t('ai_platforms_unified_description')}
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
          <div className="flex flex-col gap-4">
            <ChromeIntegrationSection
              t={sessions.t}
              isBusy={sessions.isBusy}
              canClearAll={sessions.canClearAll}
              clearProgress={sessions.clearProgress}
              failedClearSites={sessions.failedClearSites}
              onClearAll={sessions.onClearAll}
              onRetryFailedClear={sessions.onRetryFailedClear}
              confirmProps={sessions.confirmProps}
              riskItems={sessions.riskItems}
              mitigationItems={sessions.mitigationItems}
              pairingOpen={sessions.pairingOpen}
              openPairing={sessions.openPairing}
              closePairing={sessions.closePairing}
            />

            <GoogleSharedSessionSection
              ref={googleSectionRef}
              view={googleView}
              queryState={sessions.queryState}
              isBusy={sessions.isBusy}
              onToggle={sessions.onToggle}
              t={sessions.t}
            />

            <AiModelList
              modelsList={modelsList}
              enabledModels={enabledModels}
              favoriteModels={favoriteModels}
              toggleFavoriteModel={toggleFavoriteModel}
              aiSites={aiSites}
              toggleModel={toggleModel}
              minEnabledModels={MIN_ENABLED_MODELS}
              t={t}
              expandedPlatformId={expandedPlatformId}
              exitingPlatformId={exitingPlatformId}
              onToggleExpanded={handleToggleExpanded}
              onCloseAnimationEnd={handleCloseAnimationEnd}
              renderDetails={renderDetails}
            />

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
          </div>
        }
      />
      <ConfirmDialog {...confirmProps} />
    </>
  )
})

ModelsTab.displayName = 'ModelsTab'

export default ModelsTab
