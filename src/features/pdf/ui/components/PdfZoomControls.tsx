import {
  isPdfZoomAtMaxScale,
  isPdfZoomAtMinScale,
  PDF_ZOOM_PRESET_PERCENTS,
  pdfZoomPercent
} from '@features/pdf/constants/pdfZoom'

import { cn } from '@shared/lib/uiUtils'
import {
  Button,
  IconButton,
  ToolbarSeparator,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'

import { Popover, Toolbar } from '@heroui/react'
import { type LucideIcon, ZoomIn as ZoomInIcon, ZoomOut as ZoomOutIcon } from 'lucide-react'
import { type ComponentType, memo, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'

interface RenderChildProps {
  onClick: () => void
  scale?: number
}

interface ZoomPresetActions {
  zoomTo?: (scale: number) => void
  fitWidth?: () => void
  fitPage?: () => void
}

export type ZoomComponent = ComponentType<{
  children: (props: RenderChildProps) => ReactElement
}>

export type CurrentScaleComponent = ComponentType<{
  children: (props: { scale: number } & ZoomPresetActions) => ReactElement
}>

interface PdfZoomControlsProps {
  ZoomIn: ZoomComponent
  ZoomOut: ZoomComponent
  CurrentScale: CurrentScaleComponent
}

/** One zoom button, disabled at its limit with the limit as its tooltip. */
function ZoomLimitButton({
  atLimit,
  onClick,
  Icon,
  label,
  limitLabel
}: {
  atLimit: boolean
  onClick: () => void
  Icon: LucideIcon
  label: string
  limitLabel: string
}) {
  const text = atLimit ? limitLabel : label
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton
          variant="ghost"
          size="compact"
          onClick={atLimit ? undefined : onClick}
          aria-disabled={atLimit || undefined}
          className={cn(
            'text-muted',
            atLimit && 'cursor-not-allowed opacity-30 hover:bg-transparent'
          )}
          aria-label={text}
        >
          <Icon className="size-3.5" />
        </IconButton>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

function PdfZoomControls({ ZoomIn, ZoomOut, CurrentScale }: PdfZoomControlsProps) {
  const { t } = useTranslation()

  return (
    <Toolbar
      aria-label={t('zoom_presets')}
      className="border-border bg-surface-secondary flex items-center gap-0.5 rounded-lg border p-0.5"
    >
      <ZoomOut>
        {(props: RenderChildProps) => (
          <ZoomLimitButton
            atLimit={isPdfZoomAtMinScale(props.scale)}
            onClick={props.onClick}
            Icon={ZoomOutIcon}
            label={t('zoom_out')}
            limitLabel={t('zoom_min_reached')}
          />
        )}
      </ZoomOut>

      <ToolbarSeparator className="@max-[430px]:hidden" />

      <div>
        <CurrentScale>
          {(props) => {
            const pct = pdfZoomPercent(props.scale)
            const label = t('zoom_level', { value: pct })
            return (
              <Popover>
                <Popover.Trigger
                  className="text-ql-12 text-foreground @max-[430px]:text-ql-10 focus-visible:ring-focus border-border bg-surface hover:bg-default inline-flex h-7 min-w-[42px] cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 py-0.5 text-center font-medium tabular-nums transition-colors outline-none select-none focus-visible:ring-2"
                  aria-label={t('zoom_presets')}
                  title={label}
                >
                  {pct}%
                </Popover.Trigger>
                <Popover.Content placement="bottom end" offset={8} className="w-44">
                  <Popover.Dialog className="p-1">
                    {PDF_ZOOM_PRESET_PERCENTS.map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => props.zoomTo?.(preset / 100)}
                        disabled={!props.zoomTo}
                        className={cn(
                          'text-ql-12 text-muted hover:text-foreground h-auto w-full justify-between rounded-md px-2.5 py-1.5 text-left',
                          pct === preset && 'text-accent bg-default font-semibold'
                        )}
                      >
                        <span>{preset}%</span>
                      </Button>
                    ))}
                    <div aria-hidden className="bg-border mx-1.5 my-1 h-px" />
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => props.fitWidth?.()}
                      disabled={!props.fitWidth}
                      className="text-ql-12 text-muted hover:text-foreground h-auto w-full justify-start rounded-md px-2.5 py-1.5 text-left"
                    >
                      {t('fit_width')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => props.fitPage?.()}
                      disabled={!props.fitPage}
                      className="text-ql-12 text-muted hover:text-foreground h-auto w-full justify-start rounded-md px-2.5 py-1.5 text-left"
                    >
                      {t('fit_page')}
                    </Button>
                  </Popover.Dialog>
                </Popover.Content>
              </Popover>
            )
          }}
        </CurrentScale>
      </div>

      <ToolbarSeparator className="@max-[430px]:hidden" />

      <ZoomIn>
        {(props: RenderChildProps) => (
          <ZoomLimitButton
            atLimit={isPdfZoomAtMaxScale(props.scale)}
            onClick={props.onClick}
            Icon={ZoomInIcon}
            label={t('zoom_in')}
            limitLabel={t('zoom_max_reached')}
          />
        )}
      </ZoomIn>
    </Toolbar>
  )
}

export default memo(PdfZoomControls)
