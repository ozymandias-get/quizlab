import { SettingsSection } from '@shared/ui/components/primitives'
import { SelectionIcon } from '@ui/components/Icons'

import { type CSSProperties, memo, useMemo } from 'react'

import ColorPicker from '../ColorPicker'

interface SelectionColorSettingsProps {
  selectionColor: string
  setSelectionColor: (val: string) => void
  t: (key: string) => string
}

const SelectionColorSettings = memo(
  ({ selectionColor, setSelectionColor, t }: SelectionColorSettingsProps) => {
    const previewStyle = useMemo<CSSProperties>(
      () => ({ backgroundColor: selectionColor }),
      [selectionColor]
    )

    return (
      <SettingsSection
        icon={<SelectionIcon className="h-4 w-4" />}
        title={t('selection_color_settings')}
        detail={t('selection_color_desc')}
      >
        <ColorPicker
          label={t('select_color')}
          color={selectionColor}
          onChange={setSelectionColor}
        />
        <div className="border-border/80 bg-surface-secondary/50 flex items-center gap-3 rounded-xl border px-3.5 py-2.5">
          <div
            aria-hidden
            className="border-border h-6 w-10 shrink-0 rounded-lg border shadow-[var(--surface-shadow)]"
            style={previewStyle}
          />
          <span className="text-ql-12 text-muted truncate">
            {t('selection_color_preview_hint')}
          </span>
        </div>
      </SettingsSection>
    )
  }
)

SelectionColorSettings.displayName = 'SelectionColorSettings'
export default SelectionColorSettings
