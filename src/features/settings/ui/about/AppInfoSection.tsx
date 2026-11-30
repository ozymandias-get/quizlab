import { useClipboard } from '@shared/hooks/useClipboard'
import { Button } from '@shared/ui/components/primitives'

import { Check } from '@phosphor-icons/react'
import { memo } from 'react'

interface AppInfoSectionProps {
  t: (key: string) => string
  appVersion: string | null
}

const AppInfoSection = memo(({ t, appVersion }: AppInfoSectionProps) => {
  const { copy, isCopied } = useClipboard()

  return (
    <header className="border-border bg-surface flex flex-col items-center rounded-2xl border p-5">
      <div className="mb-4">
        <img
          // `BASE_URL` is `'/'` under the dev server and `'./'` in the packaged
          // build; an absolute `/icon.png` would resolve to the drive root once
          // the renderer is loaded over `file://`, leaving the logo blank.
          src={`${import.meta.env.BASE_URL}icon.png`}
          alt=""
          aria-hidden
          className="border-border size-16 rounded-xl border"
        />
      </div>

      <div className="flex flex-col items-center gap-2 text-center">
        <h3 className="text-ql-18 text-foreground tracking-ql-tight font-semibold">
          {t('app_name')}
        </h3>
        <div className="flex items-center justify-center gap-2">
          <span className="text-muted text-ql-10 tracking-ql-label font-semibold uppercase">
            {t('version')}
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              if (appVersion) void copy(appVersion)
            }}
            disabled={!appVersion}
            title={t('copy_version')}
            aria-label={t('copy_version')}
            className="text-ql-12 border-border bg-surface-tertiary text-foreground hover:bg-default-hover gap-1 px-2 py-0.5 font-mono font-semibold"
          >
            {appVersion}
            {isCopied && <Check className="text-success m-0 size-3" aria-hidden />}
          </Button>
        </div>
      </div>
    </header>
  )
})

AppInfoSection.displayName = 'AppInfoSection'
export default AppInfoSection
