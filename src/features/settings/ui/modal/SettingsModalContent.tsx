import { SettingsTabIcon } from '@shared/ui/components/primitives'
import { SettingsIcon } from '@ui/components/Icons'

import { ScrollShadow, Skeleton } from '@heroui/react'
import {
  type CSSProperties,
  memo,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'

import { SETTINGS_TAB_COMPONENTS } from './settingsTabComponents'
import {
  SETTINGS_MODAL_MAIN_PANEL_ID,
  type SettingsTabId,
  type TabDef
} from './settingsTabDefinitions'

interface SettingsModalContentProps {
  activeTab: SettingsTabId | null
  activeTabMeta: TabDef | null
  onClose: () => void
  setActiveTab: (id: string) => void
}

/**
 * Loading placeholder shaped like a settings tab: a compact intro strip and
 * three section cards. Matching the real rhythm means switching to a lazy tab
 * settles into place instead of collapsing to a single spinner.
 */
function SettingsTabSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4 pb-4">
      <div className="flex items-center gap-3">
        <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-3.5 w-40 max-w-full rounded-full" />
          <Skeleton className="h-2.5 w-72 max-w-full rounded-full" />
        </div>
      </div>
      {[0, 1, 2].map((row) => (
        <div key={row} className="border-border bg-surface space-y-4 rounded-2xl border p-4">
          <Skeleton className="h-3 w-32 max-w-full rounded-full" />
          <Skeleton className="h-8 w-full rounded-lg" />
          <div className="flex gap-3">
            <Skeleton className="h-8 flex-1 rounded-lg" />
            <Skeleton className="h-8 w-24 shrink-0 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  )
}

const TabPanel = memo(function TabPanel({
  tabId,
  isActive,
  onClose,
  setActiveTab
}: {
  tabId: SettingsTabId
  isActive: boolean
  onClose: () => void
  setActiveTab: (id: string) => void
}) {
  const TabComponent = SETTINGS_TAB_COMPONENTS[tabId]
  return (
    <div
      role="presentation"
      aria-hidden={!isActive}
      inert={!isActive ? true : undefined}
      style={{ display: isActive ? 'block' : 'none' }}
    >
      {/* Once a tab has been visited it stays mounted (hidden, inert) so
          drafts and local form state survive switching away and back. */}
      <Suspense fallback={<SettingsTabSkeleton />}>
        <TabComponent onClose={onClose} setActiveTab={setActiveTab} />
      </Suspense>
    </div>
  )
})

export default memo(function SettingsModalContent({
  activeTab,
  activeTabMeta,
  onClose,
  setActiveTab
}: SettingsModalContentProps) {
  const { t } = useTranslation()
  const [visitedTabs, setVisitedTabs] = useState<Set<SettingsTabId>>(new Set())
  const mainRef = useRef<HTMLElement>(null)

  // Tabs share one scroll container. Without this reset, opening a tab while
  // the previous one was scrolled down starts the new tab mid-page with its
  // title and first controls above the viewport.
  useLayoutEffect(() => {
    if (!activeTab) return
    const viewport = mainRef.current?.querySelector<HTMLElement>('[data-slot="scroll-shadow"]')
    if (viewport) viewport.scrollTop = 0
  }, [activeTab])

  useEffect(() => {
    if (!activeTab) return
    setVisitedTabs((prev) => {
      if (prev.has(activeTab)) return prev
      const next = new Set(prev)
      next.add(activeTab)
      return next
    })
  }, [activeTab])

  const visitedTabsList = useMemo(() => [...visitedTabs], [visitedTabs])

  return (
    <main
      ref={mainRef}
      id={SETTINGS_MODAL_MAIN_PANEL_ID}
      className="flex min-w-0 flex-1 flex-col overflow-hidden"
    >
      <ScrollShadow
        className="custom-scrollbar min-h-0 flex-1 overflow-x-hidden px-4 py-4 sm:px-6 sm:py-5 md:px-7 md:py-5 lg:px-8"
        size={32}
        style={{ '--scroll-shadow-scrollbar-size': '5px' } as CSSProperties}
      >
        {visitedTabsList.length === 0 || !activeTabMeta ? (
          <div
            key="empty"
            className="animate-surface-in flex h-full min-h-[300px] items-center justify-center"
          >
            <div className="border-border bg-surface relative flex w-full max-w-sm flex-col items-center gap-3.5 rounded-2xl border px-6 py-7 text-center">
              <SettingsTabIcon>
                <SettingsIcon className="h-5 w-5" />
              </SettingsTabIcon>
              <p className="text-ql-13 text-foreground font-semibold">
                {t('select_setting_from_list')}
              </p>
            </div>
          </div>
        ) : (
          <div
            // A single stable key: keying by tab would remount the whole
            // container and throw away the state we just kept mounted.
            key="tabs"
            className="mx-auto w-full max-w-3xl 2xl:max-w-4xl"
          >
            {visitedTabsList.map((tabId) => (
              <TabPanel
                key={tabId}
                tabId={tabId}
                isActive={activeTab === tabId}
                onClose={onClose}
                setActiveTab={setActiveTab}
              />
            ))}
          </div>
        )}
      </ScrollShadow>
    </main>
  )
})
