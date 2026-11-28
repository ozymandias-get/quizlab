import { useLanguage } from '@app/providers'
import {
  SettingsSection,
  SettingsTabIcon,
  SettingsTabIntro
} from '@shared/ui/components/primitives'
import { LanguageIcon } from '@ui/components/Icons'

import { Radio, RadioGroup } from '@heroui/react'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

const LANGUAGE_ICON = (
  <SettingsTabIcon>
    <LanguageIcon className="h-5 w-5" />
  </SettingsTabIcon>
)

const LanguageTab = memo(() => {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const setLanguage = useLanguage((s) => s.setLanguage)
  const languages = useLanguage((s) => s.languages)
  const languageList = useMemo(() => Object.values(languages), [languages])

  return (
    <div className="space-y-4">
      <SettingsTabIntro icon={LANGUAGE_ICON} description={t('language_description')} />

      <SettingsSection icon={<LanguageIcon className="h-4 w-4" />} title={t('language')}>
        <RadioGroup
          value={language}
          onChange={setLanguage}
          aria-label={t('language')}
          className="flex flex-col gap-2"
        >
          {languageList.map((lang) => (
            <Radio
              key={lang.code}
              value={lang.code}
              className="group motion-normal ease-standard border-border not-data-[selected]:hover:bg-surface-secondary data-[selected]:border-border-secondary data-[selected]:bg-surface-secondary flex w-full cursor-pointer items-center gap-3 rounded-xl border p-3.5 text-left transition-colors"
            >
              <Radio.Content className="flex w-full items-center gap-3">
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>

                <div
                  aria-hidden
                  className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border"
                >
                  <span className="text-ql-14 leading-none">{lang.flag}</span>
                </div>

                <div className="min-w-0 flex-1">
                  <span className="text-foreground text-ql-13 block truncate font-semibold">
                    {lang.nativeName}
                  </span>
                  <span className="text-muted text-ql-12 mt-0.5 block truncate">{lang.name}</span>
                </div>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>

        <div className="border-border border-t pt-4">
          <p className="text-muted text-ql-12">
            {t('current_language')}:{' '}
            <span className="text-foreground font-semibold">
              {languages[language]?.nativeName || language}
            </span>
          </p>
        </div>
      </SettingsSection>
    </div>
  )
})

LanguageTab.displayName = 'LanguageTab'

export default LanguageTab
