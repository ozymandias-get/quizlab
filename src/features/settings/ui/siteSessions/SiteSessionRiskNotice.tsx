import { SettingsSection } from '@shared/ui/components/primitives'
import { CheckIcon, InfoIcon } from '@ui/components/Icons'

import type { ReactNode } from 'react'

/** Risk/mitigation list heading: caps title plus a hairline rule. */
function NoticeListHeading({ title, titleClassName }: { title: string; titleClassName: string }) {
  return (
    <div className="text-muted flex items-center gap-2">
      <span
        className={`text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase ${titleClassName}`}
      >
        {title}
      </span>
      <span aria-hidden className="bg-border h-px flex-1" />
    </div>
  )
}

/** One notice row: round marker plus the item text. */
function NoticeListItem({ marker, children }: { marker: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      {marker}
      <span className="text-ql-12 text-muted leading-relaxed">{children}</span>
    </li>
  )
}

interface SiteSessionRiskNoticeProps {
  t: (key: string) => string
  riskItems: string[]
  mitigationItems: string[]
  /** Render without a Section card when another section already groups it. */
  embedded?: boolean
}

function SiteSessionRiskNotice({
  t,
  riskItems,
  mitigationItems,
  embedded: isEmbedded = false
}: SiteSessionRiskNoticeProps) {
  const content = (
    <>
      <div className="border-border bg-surface-secondary flex flex-col gap-5 rounded-xl border p-4">
        <div className="flex flex-col gap-2.5">
          <NoticeListHeading title={t('ws_risk_list_title')} titleClassName="text-amber-400" />

          <ol className="flex flex-col gap-2">
            {riskItems.map((item, index) => (
              <NoticeListItem
                key={`risk-${item}`}
                marker={
                  <span
                    aria-hidden
                    className="text-ql-11 flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-500/15 font-semibold text-amber-400"
                  >
                    {index + 1}
                  </span>
                }
              >
                {item}
              </NoticeListItem>
            ))}
          </ol>
        </div>

        <div className="flex flex-col gap-2.5">
          <NoticeListHeading title={t('ws_mitigation_title')} titleClassName="text-emerald-400" />

          <ul className="flex flex-col gap-2">
            {mitigationItems.map((item) => (
              <NoticeListItem
                key={`mitigation-${item}`}
                marker={
                  <span
                    aria-hidden
                    className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400"
                  >
                    <CheckIcon className="h-3 w-3" />
                  </span>
                }
              >
                {item}
              </NoticeListItem>
            ))}
          </ul>
        </div>

        <p className="text-ql-12 text-muted leading-relaxed">
          <span className="text-foreground font-semibold">{t('gcli_note')}</span>{' '}
          {t('ws_official_warning')}
        </p>
      </div>
    </>
  )

  if (isEmbedded) return content

  return (
    <SettingsSection
      icon={<InfoIcon className="h-4 w-4" />}
      title={t('ws_warning_title')}
      detail={t('ws_warning_intro')}
    >
      {content}
    </SettingsSection>
  )
}

export default SiteSessionRiskNotice
