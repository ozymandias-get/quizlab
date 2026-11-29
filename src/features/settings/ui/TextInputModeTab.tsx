import type { TextInputMode } from '@shared-core/types'

import { TYPING_SPEED_OPTIONS, useTextInputMode } from '@features/ai'

import { cn } from '@shared/lib/uiUtils'
import {
  SettingsRowDescription,
  SettingsRowHeader,
  SettingsRowIcon,
  SettingsRowTitle,
  SettingsSection,
  SettingsTabIcon,
  SettingsTabIntro
} from '@shared/ui/components/primitives'

import { Radio, RadioGroup, ToggleButton, ToggleButtonGroup } from '@heroui/react'
import {
  ArrowRight,
  ClipboardPaste,
  FileText,
  Gauge,
  Keyboard,
  MessageSquare,
  PenLine,
  Sparkles
} from 'lucide-react'
import { memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

const TEXT_INPUT_MODE_OPTIONS: {
  value: TextInputMode
  labelKey: string
  descKey: string
  icon: typeof Keyboard
}[] = [
  {
    value: 'auto',
    labelKey: 'text_input_mode_auto',
    descKey: 'text_input_mode_auto_desc',
    icon: Sparkles
  },
  {
    value: 'paste',
    labelKey: 'text_input_mode_paste',
    descKey: 'text_input_mode_paste_desc',
    icon: ClipboardPaste
  },
  {
    value: 'typing',
    labelKey: 'text_input_mode_typing',
    descKey: 'text_input_mode_typing_desc',
    icon: PenLine
  }
]

const TEXT_INPUT_MODE_ICON = (
  <SettingsTabIcon>
    <Keyboard className="h-5 w-5" />
  </SettingsTabIcon>
)

function FlowStep({
  icon: Icon,
  label,
  caption,
  active = false
}: {
  icon: typeof Keyboard
  label: string
  caption?: string
  active?: boolean
}) {
  return (
    <span
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5',
        active
          ? 'border-accent/30 bg-default text-accent'
          : 'text-foreground border-border bg-default'
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="text-ql-11 block truncate font-medium">{label}</span>
        {caption && <span className="text-ql-10 text-muted block truncate">{caption}</span>}
      </span>
    </span>
  )
}

const TextInputModeTab = memo(() => {
  const { t } = useTranslation()
  const { textInputMode, typingSpeed, setTextInputMode, setTypingSpeed } = useTextInputMode()

  const handleSelect = useCallback(
    (mode: TextInputMode) => {
      setTextInputMode(mode)
    },
    [setTextInputMode]
  )

  const handleSpeedChange = useCallback(
    (speed: number) => {
      setTypingSpeed(speed)
    },
    [setTypingSpeed]
  )

  const activeMode =
    TEXT_INPUT_MODE_OPTIONS.find((option) => option.value === textInputMode) ??
    TEXT_INPUT_MODE_OPTIONS[0]
  const ActiveModeIcon = activeMode.icon

  return (
    <div className="space-y-4">
      <SettingsTabIntro
        icon={TEXT_INPUT_MODE_ICON}
        description={t('text_input_mode_description')}
      />

      <div className="space-y-4">
        <SettingsSection icon={<Keyboard className="h-4 w-4" />} title={t('text_input_mode')}>
          <RadioGroup
            value={textInputMode}
            onChange={(value) => handleSelect(value as TextInputMode)}
            aria-label={t('text_input_mode_description')}
            className="flex flex-col gap-2 [&>[data-slot=radio]]:mt-0"
          >
            {TEXT_INPUT_MODE_OPTIONS.map((option) => {
              const Icon = option.icon

              return (
                <Radio
                  key={option.value}
                  value={option.value}
                  className={cn(
                    'group motion-normal ease-standard border-border flex w-full cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition-colors',
                    'not-data-[selected]:hover:bg-surface-secondary data-[selected]:border-border data-[selected]:bg-default'
                  )}
                >
                  <Radio.Content className="flex w-full items-start gap-3">
                    <SettingsRowIcon>
                      <Icon className="h-4 w-4" />
                    </SettingsRowIcon>
                    <SettingsRowHeader>
                      <SettingsRowTitle>{t(option.labelKey)}</SettingsRowTitle>
                      <SettingsRowDescription>{t(option.descKey)}</SettingsRowDescription>
                    </SettingsRowHeader>
                    <Radio.Control className="mt-1">
                      <Radio.Indicator />
                    </Radio.Control>
                  </Radio.Content>
                </Radio>
              )
            })}
          </RadioGroup>
        </SettingsSection>

        {/* Two-step working model: the selected mode decides whether a PDF
            selection lands in the draft strip first or goes straight to chat. */}
        <div className="border-border bg-surface rounded-xl border p-3">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <FlowStep icon={FileText} label={t('pdf_document')} />
            <ArrowRight className="text-muted/50 size-3.5 shrink-0" aria-hidden />
            <FlowStep
              icon={ActiveModeIcon}
              label={t(activeMode.labelKey)}
              active
              caption={t('text_input_mode')}
            />
            <ArrowRight className="text-muted/50 size-3.5 shrink-0" aria-hidden />
            <FlowStep
              icon={MessageSquare}
              label={t('api_chat_title')}
              caption={t('text_input_flow_chat')}
            />
          </div>
          <p className="text-ql-11 text-muted mt-2 text-center leading-relaxed">
            {t('text_input_flow_hint')}
          </p>
        </div>

        <SettingsSection
          icon={<Gauge className="h-4 w-4" />}
          title={t('typing_speed')}
          detail={t('typing_speed_description')}
          action={
            <span className="text-muted text-ql-12 shrink-0 font-medium tabular-nums">
              {typingSpeed}ms
            </span>
          }
        >
          <div className="@container">
            <ToggleButtonGroup
              fullWidth
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[String(typingSpeed)]}
              onSelectionChange={(keys) => {
                const next = [...keys][0]
                if (next !== undefined) handleSpeedChange(Number(next))
              }}
              className="grid w-full grid-cols-2 gap-2 @min-[560px]:grid-cols-4"
              aria-label={t('typing_speed')}
            >
              {TYPING_SPEED_OPTIONS.map((option) => (
                <ToggleButton
                  key={option.value}
                  id={String(option.value)}
                  aria-label={t(option.labelKey)}
                  className="text-ql-12 h-auto w-full justify-center rounded-lg py-2.5 font-medium"
                >
                  <span className="text-center">{t(option.labelKey)}</span>
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </div>
        </SettingsSection>
      </div>
    </div>
  )
})

TextInputModeTab.displayName = 'TextInputModeTab'

export default TextInputModeTab
