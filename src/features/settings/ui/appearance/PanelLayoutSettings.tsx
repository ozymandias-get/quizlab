import { useAppearance } from '@app/providers'
import { SettingsSection } from '@shared/ui/components/primitives'

import { ToggleButton, ToggleButtonGroup } from '@heroui/react'
import { Columns2, LayoutPanelLeft } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'

const LAYOUT_MODES = ['pdf-ai', 'ai-pdf'] as const
type LayoutMode = (typeof LAYOUT_MODES)[number]

const LAYOUT_LABEL_KEYS: Record<LayoutMode, string> = {
  'pdf-ai': 'panel_layout_pdf_left',
  'ai-pdf': 'panel_layout_ai_left'
}

const LAYOUT_ICONS: Record<LayoutMode, typeof Columns2> = {
  'pdf-ai': LayoutPanelLeft,
  'ai-pdf': Columns2
}

/**
 * Panel arrangement moved here when the floating dock was removed. The store
 * keeps the same persisted `isLayoutSwapped` value, so the choice survives a
 * restart and the existing window-edge/native-bounds behaviour is unchanged.
 */
const PanelLayoutSettings = memo(function PanelLayoutSettings() {
  const { isLayoutSwapped, setIsLayoutSwapped } = useAppearance(
    useShallow((s) => ({
      isLayoutSwapped: s.isLayoutSwapped,
      setIsLayoutSwapped: s.setIsLayoutSwapped
    }))
  )
  const { t } = useTranslation()

  const selectedMode: LayoutMode = isLayoutSwapped ? 'ai-pdf' : 'pdf-ai'

  const handleSelectionChange = (keys: 'all' | Set<React.Key>) => {
    if (keys === 'all') return
    const next = [...keys][0]
    if (next === 'pdf-ai') setIsLayoutSwapped(false)
    else if (next === 'ai-pdf') setIsLayoutSwapped(true)
  }

  return (
    <SettingsSection
      icon={<Columns2 className="h-4 w-4" />}
      title={t('panel_layout')}
      detail={t('panel_layout_desc')}
    >
      <ToggleButtonGroup
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[selectedMode]}
        onSelectionChange={handleSelectionChange}
        className="w-full"
        size="sm"
      >
        {LAYOUT_MODES.map((mode) => {
          const Icon = LAYOUT_ICONS[mode]
          return (
            <ToggleButton
              key={mode}
              id={mode}
              aria-label={t(LAYOUT_LABEL_KEYS[mode])}
              className="flex-1 justify-center gap-1.5"
            >
              <Icon className="size-3.5" />
              <span className="text-ql-12">{t(LAYOUT_LABEL_KEYS[mode])}</span>
            </ToggleButton>
          )
        })}
      </ToggleButtonGroup>
    </SettingsSection>
  )
})

PanelLayoutSettings.displayName = 'PanelLayoutSettings'

export default PanelLayoutSettings
