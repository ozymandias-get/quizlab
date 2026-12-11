import { APP_CONSTANTS } from '@shared/constants/appConstants'
import { useClipboard } from '@shared/hooks/useClipboard'
import { Button, WithTooltip } from '@shared/ui/components/primitives'
import { GithubIcon } from '@ui/components/Icons'

import { Check, ExternalLink } from 'lucide-react'
import { memo } from 'react'

interface AppInfoSectionProps {
  t: (key: string) => string
  appVersion: string | null
}

const AppInfoSection = memo(({ t, appVersion }: AppInfoSectionProps) => {
  const { copy, isCopied } = useClipboard()

  return (
    <header className="flex items-start justify-between gap-3 px-4 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <img
          // `BASE_URL` is `'/'` under the dev server and `'./'` in the packaged
          // build; an absolute `/icon.png` would resolve to the drive root once
          // the renderer is loaded over `file://`, leaving the logo blank.
          src={`${import.meta.env.BASE_URL}icon.png`}
          alt=""
          aria-hidden
          className="border-border size-10 shrink-0 rounded-xl border"
        />

        <div className="min-w-0">
          <h2 className="text-ql-15 text-foreground tracking-ql-tight truncate font-semibold">
            {t('app_name')}
          </h2>
          <div className="mt-1 flex min-w-0 items-center gap-1.5">
            <span className="text-ql-11 text-muted shrink-0">{t('version')}</span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                if (appVersion) void copy(appVersion)
              }}
              disabled={!appVersion}
              title={isCopied ? t('copied') : t('copy_version')}
              aria-label={t('copy_version')}
              className="text-ql-12 text-foreground hover:bg-surface-secondary min-w-0 gap-1 px-2 font-mono font-semibold"
            >
              <span className="truncate">{appVersion ?? t('loading')}</span>
              {isCopied && <Check className="text-success size-3 shrink-0" aria-hidden />}
            </Button>
          </div>
        </div>
      </div>

      <WithTooltip label={t('github_repository')}>
        <a
          href={APP_CONSTANTS.GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('github_repository')}
          className="text-muted hover:text-foreground hover:bg-surface-secondary focus-visible:ring-focus flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          <GithubIcon className="size-4" aria-hidden />
          <span className="text-ql-12 hidden font-medium sm:inline">{t('github_repository')}</span>
          <ExternalLink className="size-3 shrink-0" aria-hidden />
        </a>
      </WithTooltip>
    </header>
  )
})

AppInfoSection.displayName = 'AppInfoSection'
export default AppInfoSection
