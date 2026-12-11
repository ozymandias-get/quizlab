import { cn } from '@shared/lib/uiUtils'

import {
  ColorArea,
  ColorField,
  ColorPicker as HeroColorPicker,
  ColorSlider,
  ColorSwatch,
  ColorSwatchPicker
} from '@heroui/react'
import { memo, useCallback } from 'react'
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

/**
 * HeroUI's ColorPicker is a string-first boundary here: the persisted value is
 * a `#rrggbb` string, while React Aria's color state is an object. The adapter
 * converts only at the edge and keeps every write in the same lowercase hex
 * format the existing settings and PDF text layer already store.
 */
function toHex(
  value: string | { toString: (format: 'hex') => string } | null | undefined
): string | null {
  if (!value) return null
  const next = (typeof value === 'string' ? value : value.toString('hex')).toLowerCase()
  return /^#[0-9a-f]{6}$/.test(next) ? next : null
}

/** Accessible color popover (HeroUI ColorPicker + ColorArea + ColorSlider). */
const ColorPicker = memo(({ color, onChange, label }: ColorPickerProps) => {
  const { t } = useTranslation()

  const handleColorChange = useCallback(
    (next: string | { toString: (format: 'hex') => string } | null) => {
      const hex = toHex(next)
      if (hex && hex !== color.toLowerCase()) onChange(hex)
    },
    [color, onChange]
  )

  return (
    <div className="border-border/80 bg-surface-secondary/50 flex flex-col gap-3 rounded-xl border p-3.5">
      {label && (
        <div className="text-muted flex items-center gap-2">
          <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
            {label}
          </span>
          <span aria-hidden className="bg-border h-px flex-1" />
        </div>
      )}

      {/* HeroUI owns swatch selection, the selected check mark and the
          keyboard model; the palette stays exactly the same. */}
      <ColorSwatchPicker
        aria-label={label ?? t('select_color')}
        value={color}
        onChange={handleColorChange}
        size="xs"
        className="flex flex-wrap items-center gap-2"
      >
        {PRESET_COLORS.map((preset) => (
          <ColorSwatchPicker.Item
            key={preset}
            color={preset}
            aria-label={`${t('select_color')} ${preset}`}
          >
            <ColorSwatchPicker.Swatch className="size-7 rounded-full" />
            <ColorSwatchPicker.Indicator />
          </ColorSwatchPicker.Item>
        ))}
      </ColorSwatchPicker>

      <HeroColorPicker value={color} onChange={handleColorChange}>
        <HeroColorPicker.Trigger
          className={cn(
            'focus-visible:ring-focus flex w-full cursor-pointer items-center gap-3 rounded-lg border p-1.5 transition-colors outline-none focus-visible:ring-2',
            'border-border/80 bg-surface hover:bg-surface-secondary hover:border-border-secondary'
          )}
        >
          <ColorSwatch size="lg" className="border-border size-8 shrink-0 rounded-lg border" />
          <span className="text-ql-12 text-foreground truncate font-mono font-medium">{color}</span>
        </HeroColorPicker.Trigger>

        {/* The settings dialog owns Escape at the window level. Marking the open
            picker as an Escape-owning layer lets the first Escape dismiss only
            the picker; the next one closes the dialog. */}
        <HeroColorPicker.Popover
          data-escape-owned=""
          placement="top"
          offset={8}
          className="z-overlay w-64"
        >
          <ColorArea
            aria-label={t('select_color')}
            className="max-w-full"
            colorSpace="hsb"
            xChannel="saturation"
            yChannel="brightness"
          >
            <ColorArea.Thumb />
          </ColorArea>

          <ColorSlider
            aria-label={t('select_color')}
            channel="hue"
            colorSpace="hsb"
            className="gap-1 px-1"
          >
            <ColorSlider.Track>
              <ColorSlider.Thumb />
            </ColorSlider.Track>
          </ColorSlider>

          <ColorField aria-label={t('value')} className="px-1">
            <ColorField.Group variant="secondary" className="h-8 rounded-lg">
              <ColorField.Input className="text-ql-12 font-mono" />
            </ColorField.Group>
          </ColorField>
        </HeroColorPicker.Popover>
      </HeroColorPicker>
    </div>
  )
})

ColorPicker.displayName = 'ColorPicker'

export default ColorPicker
