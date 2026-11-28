import { BlurFade } from '@app/components/ui/blur-fade'
import { DialogBackdrop } from '@app/components/ui/dialog'
import { MagicCard } from '@app/components/ui/magic-card'
import { useDialogBehavior } from '@shared/hooks'
import { useLanguage } from '@shared/stores/languageStore'
import { Button } from '@shared/ui/components/primitives'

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
            className="animate-surface-in border-border bg-surface text-foreground mx-4 w-full max-w-md rounded-2xl border p-6 text-center shadow-[var(--overlay-shadow)] outline-none"
          >
            <h2 id={titleId} className="text-ql-20 text-foreground font-semibold">
              {t('onboarding_language_title', { lng: 'en' })}
            </h2>
            <p className="text-ql-13 text-muted mt-1">
              {t('onboarding_language_title', { lng: 'tr' })}
            </p>

            <div
              className="mt-6 flex flex-col gap-2.5"
              role="radiogroup"
              aria-label={t('onboarding_language_title', { lng: 'en' })}
            >
              {Object.values(languages).map((lang, index) => {
                const isSelected = selectedLang === lang.code
                return (
                  <BlurFade key={lang.code} delay={index * 0.06} className="w-full">
                    <MagicCard
                      className="border-border w-full rounded-xl"
                      gradientFrom="#27272a"
                      gradientTo="#18181b"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => setSelectedLang(lang.code)}
                        className={`focus-visible:inset-ring-focus/70 motion-normal group relative flex w-full items-center gap-3.5 overflow-hidden rounded-xl p-3 text-left transition-[background-color,box-shadow] focus-visible:inset-ring-2 focus-visible:outline-none ${
                          isSelected
                            ? 'bg-default ring-focus/50 ring-1'
                            : 'hover:bg-default bg-transparent'
                        } `}
                      >
                        <span className="text-ql-20 border-border bg-default flex h-10 w-10 items-center justify-center rounded-lg border transition-transform group-hover:scale-105">
                          {lang.flag}
                        </span>
                        <div className="flex flex-col">
                          <span className="text-ql-13 text-foreground font-semibold">
                            {lang.nativeName}
                          </span>
                          <span className="text-ql-12 text-muted">{lang.name}</span>
                        </div>
                        {isSelected && (
                          <span className="bg-default text-accent-foreground text-ql-11 ml-auto flex h-5 w-5 items-center justify-center rounded-full font-bold">
                            ✓
                          </span>
                        )}
                      </button>
                    </MagicCard>
                  </BlurFade>
                )
              })}
            </div>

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
