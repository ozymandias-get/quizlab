import { cn } from '@shared/lib/uiUtils'

import { Popover } from '@heroui/react'
import { Check } from 'lucide-react'
import { type CSSProperties, memo, useMemo, useState } from 'react'
import { HexColorPicker } from 'react-colorful'
import { useTranslation } from 'react-i18next'

/**
 * Quick-pick palette shown above the custom picker. These are deliberately
 * spread across the hue wheel so the five most common accent choices are one
 * click away; anything else still goes through the free-form picker.
 */
const PRESET_COLORS = ['#0ea5e9', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#ec4899'] as const

interface ColorPickerProps {
  color: string
  onChange: (color: string) => void
  label?: string
}

/** Accessible color popover (HeroUI Popover + react-colorful). */
const ColorPicker = memo(({ color, onChange, label }: ColorPickerProps) => {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)

  const swatchStyle = useMemo<CSSProperties>(() => ({ backgroundColor: color }), [color])
  const normalizedColor = color.toLowerCase()

  return (
    <div className="border-border bg-surface flex flex-col gap-3 rounded-xl border p-4">
      {label && (
        <div className="text-muted flex items-center gap-2">
          <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
            {label}
          </span>
          <span aria-hidden className="bg-border h-px flex-1" />
        </div>
      )}

      {/* Round swatch dots: the selected one carries a check. Hover growth is a
          CSS transform so it can be interrupted without a spring timeline. */}
      <div className="flex flex-wrap items-center gap-2.5">
        {PRESET_COLORS.map((preset) => {
          const isSelected = preset.toLowerCase() === normalizedColor
          return (
            <button
              key={preset}
              type="button"
              aria-label={`${t('select_color')} ${preset}`}
              aria-pressed={isSelected}
              onClick={() => onChange(preset)}
              style={{ backgroundColor: preset }}
              className={cn(
                'focus-visible:ring-focus/70 focus-visible:ring-offset-background motion-normal relative flex size-7 shrink-0 items-center justify-center rounded-full transition-[transform,box-shadow] outline-none hover:scale-110 focus-visible:ring-2 focus-visible:ring-offset-2',
                isSelected
                  ? 'ring-focus ring-offset-background ring-2 ring-offset-2'
                  : 'ring-border/60 ring-1'
              )}
            >
              {isSelected && (
                <Check
                  aria-hidden
                  strokeWidth={3}
                  className="size-3.5 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.55)]"
                />
              )}
            </button>
          )
        })}
      </div>

      <Popover isOpen={isOpen} onOpenChange={setIsOpen}>
        {/* The settings dialog owns Escape at the window level. Marking the open
            picker as an Escape-owning layer lets the first Escape dismiss only
            the picker; the next one closes the dialog. */}
        <Popover.Trigger
          data-escape-owned={isOpen ? '' : undefined}
          className={cn(
            'focus-visible:ring-focus/70 flex w-full cursor-pointer items-center gap-3 rounded-lg border p-1.5 transition-colors outline-none focus-visible:ring-2',
            'border-border bg-default hover:bg-default-hover'
          )}
        >
          <span
            aria-hidden
            className="border-border size-8 shrink-0 rounded-lg border"
            style={swatchStyle}
          />
          <span className="text-ql-12 text-foreground truncate font-mono font-medium">{color}</span>
        </Popover.Trigger>

        <Popover.Content
          placement="top"
          offset={8}
          data-escape-owned={isOpen ? '' : undefined}
          className="z-overlay"
        >
          <Popover.Dialog className="p-0">
            <div className="custom-color-picker">
              <HexColorPicker color={color} onChange={onChange} />
            </div>

            <div className="border-border mt-3 flex items-center justify-between gap-3 border-t pt-2.5">
              <span className="text-ql-10 text-muted tracking-ql-label shrink-0 font-semibold uppercase">
                {t('value')}
              </span>
              <span className="text-ql-12 text-foreground truncate font-mono">{color}</span>
            </div>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </div>
  )
})

ColorPicker.displayName = 'ColorPicker'

export default ColorPicker
