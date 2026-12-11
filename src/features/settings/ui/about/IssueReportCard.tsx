import { useClipboard } from '@shared/hooks/useClipboard'
import { createIssueLogReport } from '@shared/lib/logger'
import { useToastActions } from '@shared/stores/toastStore'
import { Button, InlineSpinner } from '@shared/ui/components/primitives'

import { Accordion } from '@heroui/react'
import { Bug, Copy, RefreshCw } from 'lucide-react'
import { memo, useCallback, useState } from 'react'

import SettingsAccordionHeader from '../shared/SettingsAccordionHeader'

interface IssueReportCardProps {
  t: (key: string) => string
  appVersion: string | null
  language: string
}

const IssueReportCard = memo(({ t, appVersion, language }: IssueReportCardProps) => {
  const [isCopying, setIsCopying] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)
  // Snapshot shown in the preview. Generated when the panel opens (and on an
  // explicit refresh), so logs written after the About tab mounted are present
  // instead of being frozen by a `useMemo([appVersion])`.
  const [report, setReport] = useState('')
  const { copy } = useClipboard()
  const { showSuccess } = useToastActions()

  const buildReport = useCallback(
    () =>
      createIssueLogReport({
        appVersion: appVersion ?? 'unknown',
        language
      }),
    [appVersion, language]
  )

  const handleExpandedChange = useCallback(
    (isNextExpanded: boolean) => {
      setIsExpanded(isNextExpanded)
      if (isNextExpanded) setReport(buildReport())
    },
    [buildReport]
  )

  const handleRefresh = useCallback(() => {
    setReport(buildReport())
  }, [buildReport])

  const handleCopy = useCallback(async () => {
    if (isCopying) return
    setIsCopying(true)

    // Never copy a different string than the one on screen. When no snapshot
    // exists yet, build one and store it so the preview matches the clipboard
    // on the next render.
    const text = report || buildReport()
    if (!report) setReport(text)

    try {
      // `useClipboard` owns the Electron -> Clipboard API -> execCommand
      // fallback ladder and its failure toast; this card only reports success.
      if (await copy(text)) {
        showSuccess(t('toast_logs_copied'), t('toast_system_title'))
      }
    } finally {
      setIsCopying(false)
    }
  }, [buildReport, copy, isCopying, report, showSuccess, t])

  return (
    <section aria-labelledby="about-support-title" className="border-border border-t px-4 py-3">
      <h3
        id="about-support-title"
        className="text-ql-12 text-foreground tracking-ql-tight font-semibold"
      >
        {t('support')}
      </h3>

      <Accordion
        hideSeparator
        className="mt-1 flex flex-col"
        expandedKeys={isExpanded ? new Set(['issue-report']) : new Set()}
        onExpandedChange={(keys) => handleExpandedChange(keys.size > 0)}
      >
        <Accordion.Item id="issue-report">
          <SettingsAccordionHeader
            icon={<Bug className="size-3.5" aria-hidden />}
            title={t('report_issue_title')}
            detail={t('report_issue_desc')}
            className="-mx-2 rounded-lg px-2 py-1"
          />

          <Accordion.Panel>
            <Accordion.Body className="space-y-2 px-0 pt-2 pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-ql-11 text-muted">{t('preview_report_data')}</p>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={handleRefresh}
                    disabled={isCopying}
                    className="gap-1"
                  >
                    <RefreshCw className="size-3" aria-hidden />
                    <span className="text-ql-11 font-medium">{t('refresh_report')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => void handleCopy()}
                    disabled={isCopying}
                    aria-busy={isCopying}
                    className="gap-1"
                  >
                    {isCopying ? (
                      <InlineSpinner size="xs" aria-label={t('loading')} />
                    ) : (
                      <Copy className="size-3" aria-hidden />
                    )}
                    <span className="text-ql-11 font-medium">{t('copy_logs')}</span>
                  </Button>
                </div>
              </div>

              <pre className="custom-scrollbar text-ql-11 text-muted border-border/80 bg-surface-secondary/60 max-h-56 overflow-auto rounded-lg border p-3 font-mono break-words whitespace-pre-wrap">
                {report}
              </pre>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </section>
  )
})

IssueReportCard.displayName = 'IssueReportCard'

export default IssueReportCard
