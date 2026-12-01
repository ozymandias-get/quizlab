import { useClipboard } from '@shared/hooks/useClipboard'
import { createIssueLogReport } from '@shared/lib/logger'
import { useToastActions } from '@shared/stores/toastStore'
import { Button, SettingsRowIcon } from '@shared/ui/components/primitives'

import { Disclosure } from '@heroui/react'
import { Bug, Copy, Loader2 } from 'lucide-react'
import { memo, useCallback, useMemo, useState } from 'react'

import AboutActionCard from './AboutActionCard'

interface IssueReportCardProps {
  t: (key: string) => string
  appVersion: string | null
}

const IssueReportCard = memo(({ t, appVersion }: IssueReportCardProps) => {
  const [isCopying, setIsCopying] = useState(false)
  const [isPreviewOpen, setIsPreviewOpen] = useState(false)
  const { copy } = useClipboard()
  const { showSuccess } = useToastActions()

  // The exact text that will be written to the clipboard, so the disclosure
  // below can show it before the user commits.
  const report = useMemo(
    () =>
      createIssueLogReport({
        appVersion: appVersion ?? 'unknown',
        language: typeof navigator !== 'undefined' ? navigator.language : 'unknown'
      }),
    [appVersion]
  )

  const handleCopy = useCallback(async () => {
    if (isCopying) return
    setIsCopying(true)

    try {
      // `useClipboard` owns the Electron -> Clipboard API -> execCommand
      // fallback ladder and its failure toast; this card only reports success.
      if (await copy(report)) {
        showSuccess(t('toast_logs_copied'), t('toast_system_title'))
      }
    } finally {
      setIsCopying(false)
    }
  }, [copy, isCopying, report, showSuccess, t])

  return (
    <>
      <AboutActionCard
        title={t('report_issue_title')}
        description={t('report_issue_desc')}
        leading={
          <SettingsRowIcon>
            <Bug className="h-4 w-4" />
          </SettingsRowIcon>
        }
        trailing={
          <Button
            type="button"
            onClick={handleCopy}
            disabled={isCopying}
            variant="outline"
            size="sm"
            className="gap-1.5"
          >
            {isCopying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span className="text-ql-12 font-medium">
              {isCopying ? t('loading') : t('copy_logs')}
            </span>
          </Button>
        }
      />

      <div className="border-border bg-surface mt-2 rounded-xl border">
        <Disclosure isExpanded={isPreviewOpen} onExpandedChange={setIsPreviewOpen}>
          <Disclosure.Heading className="m-0">
            <Disclosure.Trigger className="text-ql-11 text-muted hover:text-foreground focus-visible:ring-focus flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left font-medium select-none focus-visible:ring-2 focus-visible:outline-none">
              {t('preview_report_data')}
              <Disclosure.Indicator className="ms-0 size-3.5 shrink-0" />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <pre className="custom-scrollbar text-ql-11 text-muted border-border max-h-56 overflow-auto border-t p-3 font-mono break-words whitespace-pre-wrap">
              {report}
            </pre>
          </Disclosure.Content>
        </Disclosure>
      </div>
    </>
  )
})

IssueReportCard.displayName = 'IssueReportCard'

export default IssueReportCard
