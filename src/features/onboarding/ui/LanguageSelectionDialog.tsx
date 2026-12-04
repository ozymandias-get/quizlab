import { BlurFade } from '@app/components/ui/blur-fade'
import { DialogBackdrop } from '@app/components/ui/dialog'
import { MagicCard } from '@app/components/ui/magic-card'
import { useDialogBehavior } from '@shared/hooks'
import { useLanguage } from '@shared/stores/languageStore'
import { Button } from '@shared/ui/components/primitives'

import { Radio, RadioGroup } from '@heroui/react'
import { memo, useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export function LanguageSelectionDialog() {
  const { isOnboardingDone, languages, setLanguage, completeOnboarding } = useLanguage()
  const { t } = useTranslation()
  const [selectedLang, setSelectedLang] = useState<string | null>(null)
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)

  const handleContinue = useCallback(async () => {
    if (!selectedLang) return
    await setLanguage(selectedLang)
    completeOnboarding()
  }, [selectedLang, setLanguage, completeOnboarding])

  const isVisible = !isOnboardingDone

  // Standardized focus-trap via useDialogBehavior — single source of truth for
  // all modals (dialog.tsx, SettingsModal, HistoryModal). Previously this dialog
  // had a bespoke useLayoutEffect + globalScrollLockCount + Tab handler that
  // diverged from the shared hook and allowed focus to escape to the embedded view
  // / PDF toolbar. Now it uses the same Escape-to-close, Tab trap, scroll lock
  // and focus-restore path as every other dialog.
  useDialogBehavior({
    isOpen: isVisible,
    onClose: () => {},
    dialogRef: dialogRef as React.RefObject<HTMLElement | null>,
    initialFocusRef: undefined
  })

  return (
    <>
      {isVisible && (
        <DialogBackdrop key="language-onboarding">
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className="animate-surface-in border-border bg-overlay text-foreground mx-4 w-full max-w-md rounded-2xl border p-6 text-center shadow-[var(--overlay-shadow)] outline-none"
          >
            <h2 id={titleId} className="text-ql-20 text-foreground font-semibold">
              {t('onboarding_language_title', { lng: 'en' })}
            </h2>
            <p className="text-ql-13 text-muted mt-1">
              {t('onboarding_language_title', { lng: 'tr' })}
            </p>

            <RadioGroup
              value={selectedLang ?? undefined}
              onChange={(value) => setSelectedLang(value)}
              aria-label={t('onboarding_language_title', { lng: 'en' })}
              className="mt-6 flex flex-col gap-2.5"
            >
              {Object.values(languages).map((lang, index) => (
                <BlurFade key={lang.code} delay={index * 0.06} className="w-full">
                  <MagicCard className="border-border w-full rounded-xl">
                    <Radio
                      value={lang.code}
                      className="data-[selected]:bg-default data-[selected]:ring-accent/50 mt-0 w-full rounded-xl bg-transparent data-[selected]:ring-1"
                    >
                      <Radio.Content className="flex w-full items-center gap-3.5 p-3 text-left">
                        <span
                          aria-hidden
                          className="text-ql-20 border-border bg-default flex size-10 shrink-0 items-center justify-center rounded-lg border"
                        >
                          {lang.flag}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-ql-13 text-foreground font-semibold">
                            {lang.nativeName}
                          </span>
                          <span className="text-ql-12 text-muted">{lang.name}</span>
                        </div>
                        <Radio.Control className="ms-auto size-5">
                          <Radio.Indicator />
                        </Radio.Control>
                      </Radio.Content>
                    </Radio>
                  </MagicCard>
                </BlurFade>
              ))}
            </RadioGroup>

            <Button
              type="button"
              onClick={handleContinue}
              disabled={!selectedLang}
              size="default"
              className="mt-6 w-full font-semibold"
            >
              {t('continue')} &rarr;
            </Button>
          </div>
        </DialogBackdrop>
      )}
    </>
  )
}

export default memo(LanguageSelectionDialog)
