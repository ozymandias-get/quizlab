import { ScrollShadow } from '@heroui/react'
import { type CSSProperties, memo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import SettingsNavItem from '../shared/SettingsNavItem'
import { type SettingsSidebarSection, type SettingsTabId } from './settingsTabDefinitions'

interface SettingsModalSidebarProps {
  activeTab: SettingsTabId | null
  setActiveTab: (id: string) => void
  sidebarScrollRef: RefObject<HTMLDivElement | null>
  sidebarSections: SettingsSidebarSection[]
  sidebarWidth: number
  isCompact: boolean
}

const SettingsModalSidebar = memo(function SettingsModalSidebar({
  activeTab,
  setActiveTab,
  sidebarScrollRef,
  sidebarSections,
  sidebarWidth,
  isCompact
}: SettingsModalSidebarProps) {
  const { t } = useTranslation()

  return (
    <aside
      className="border-border relative flex min-w-0 shrink-0 flex-col border-r bg-[var(--background-secondary)]"
      style={{ width: sidebarWidth }}
    >
      <div
        className={`relative flex h-full min-h-0 flex-col ${isCompact ? 'p-1.5' : 'p-3 sm:p-4'}`}
      >
        {/* HeroUI owns the overflow measurement, the resize/mutation observers
            and the edge fade. The fade only exists while the nav can actually
            scroll; when the list shrinks to fit, the mask disappears with it. */}
        <ScrollShadow
          ref={sidebarScrollRef}
          className={`custom-scrollbar h-full ${isCompact ? '' : 'pr-1'}`}
          size={32}
          style={{ '--scroll-shadow-scrollbar-size': '5px' } as CSSProperties}
        >
          <nav
            aria-label={t('settings_title')}
            className={`flex flex-col ${isCompact ? 'gap-2' : 'gap-5'}`}
          >
            {sidebarSections.map((section) => (
              <div key={section.id} className={`flex flex-col ${isCompact ? 'gap-1' : 'gap-1.5'}`}>
                {!isCompact && (
                  <div className="text-muted text-ql-10 tracking-ql-label px-2 leading-tight font-semibold uppercase select-none">
                    {section.label}
                  </div>
                )}

                <div className="flex flex-col gap-0.5">
                  {section.tabs.map((tab) => (
                    <SettingsNavItem
                      key={tab.id}
                      label={tab.label}
                      icon={tab.icon}
                      tabId={tab.id}
                      isActive={activeTab === tab.id}
                      onSelect={setActiveTab}
                      compact={isCompact}
                    />
                  ))}
                </div>
              </div>
            ))}
          </nav>
        </ScrollShadow>
      </div>
    </aside>
  )
})

export default SettingsModalSidebar
