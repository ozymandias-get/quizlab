import { useNativeViewOcclusion } from '@shared/hooks'
import { InlineSpinner } from '@shared/ui/components/primitives'

import { lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

const SettingsModal = lazy(() =>
  import('@features/settings').then((module) => ({ default: module.SettingsModal }))
)

interface SettingsModalHostProps {
  isOpen: boolean
  onClose: () => void
  initialTab?: string
}

/** Full-screen lazy-loading fallback — panel-level loading uses `InlineSpinner` at `xl` size. */
function SettingsModalFallback() {
  const { t } = useTranslation()
  return (
    <div className="z-overlay bg-surface fixed inset-0 flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <InlineSpinner size="xl" className="border-border border-t-primary" />
        <span className="text-ql-12 text-muted tracking-ql-caps font-medium uppercase">
          {t('loading')}
        </span>
      </div>
    </div>
  )
}

/**
 * Single app-level owner of the settings dialog.
 *
 * The workspace and the focus overlay both host an AI tab strip, so the modal
 * cannot live under either surface. Keeping one portal at `App` level means the
 * AI Home, the tab strip and any future caller share the same instance, and the
 * dialog keeps its existing `document.body` portal and native-view occlusion
 * contract.
 */
function SettingsModalHost({ isOpen, onClose, initialTab }: SettingsModalHostProps) {
  // The host owns native occlusion for the whole open period, so the lazy
  // fallback and the loaded dialog share one uninterrupted cover. This is a
  // full-window occluder, not a dialog: it does not touch body scroll lock.
  useNativeViewOcclusion(isOpen, 'all')

  return createPortal(
    <Suspense fallback={<SettingsModalFallback />}>
      {isOpen && <SettingsModal isOpen={isOpen} onClose={onClose} initialTab={initialTab} />}
    </Suspense>,
    document.body
  )
}

export default SettingsModalHost
