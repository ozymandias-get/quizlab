import { PDF_ZOOM_MAX_SCALE, PDF_ZOOM_MIN_SCALE } from '@features/pdf/constants/pdfZoom'

import { cn } from '@shared/lib/uiUtils'
import {
  IconButton,
  ToolbarGroup,
  ToolbarSeparator,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'

import { Popover, PopoverButton, PopoverPanel, Transition } from '@headlessui/react'
import { ZoomIn as ZoomInIcon, ZoomOut as ZoomOutIcon } from 'lucide-react'
import { type ComponentType, Fragment, memo, type ReactElement } from 'react'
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

function PdfZoomControls({ ZoomIn, ZoomOut, CurrentScale }: PdfZoomControlsProps) {
  const { t } = useTranslation()

  return (
    <ToolbarGroup>
      <ZoomOut>
        {(props: RenderChildProps) => {
          const atMin = typeof props.scale === 'number' && props.scale <= PDF_ZOOM_MIN_SCALE + 1e-6
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton
                  variant="ghost"
                  size="compact"
                  onClick={atMin ? undefined : props.onClick}
                  aria-disabled={atMin || undefined}
                  className={cn(
                    'text-muted',
                    atMin && 'cursor-not-allowed opacity-30 hover:bg-transparent'
                  )}
                  aria-label={atMin ? t('zoom_min_reached') : t('zoom_out')}
                >
                  <ZoomOutIcon className="size-3.5" />
                </IconButton>
              </TooltipTrigger>
              <TooltipContent>{atMin ? t('zoom_min_reached') : t('zoom_out')}</TooltipContent>
            </Tooltip>
          )
        }}
      </ZoomOut>

      <ToolbarSeparator className="@max-[430px]:hidden" />

      <div>
        <CurrentScale>
          {(props) => {
            const pct = Math.round(props.scale * 100)
            const label = t('zoom_level', { value: pct }) || `${pct}%`
            const presets = [50, 100, 150]
            return (
              <Popover className="relative">
                <PopoverButton
                  className="text-ql-12 text-foreground @max-[430px]:text-ql-10 focus-visible:ring-focus/70 border-border bg-surface hover:border-border hover:bg-default inline-flex h-7 min-w-[42px] items-center justify-center gap-1 rounded-full border px-2 py-0.5 text-center font-medium tabular-nums transition-colors outline-none select-none focus-visible:ring-2"
                  aria-label={t('zoom_presets')}
                  title={label}
                >
                  {pct}%
                </PopoverButton>
                <Transition
                  as={Fragment}
                  enter="transition ease-out motion-normal"
                  enterFrom="opacity-0 translate-y-1 scale-98"
                  enterTo="opacity-100 translate-y-0 scale-100"
                  leave="transition ease-in motion-fast"
                  leaveFrom="opacity-100 translate-y-0 scale-100"
                  leaveTo="opacity-0 translate-y-1 scale-98"
                >
                  <PopoverPanel className="text-overlay-foreground shadow-ambient-lg z-dropdown border-border bg-surface absolute top-full right-0 mt-2 w-44 rounded-xl border p-1 backdrop-blur-xl">
                    {presets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => props.zoomTo?.(preset / 100)}
                        disabled={!props.zoomTo}
                        className={cn(
                          'text-ql-12 text-muted hover:text-foreground focus-visible:ring-focus/70 hover:bg-default flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
                          pct === preset && 'text-accent bg-default/10 font-semibold'
                        )}
                      >
                        <span>{preset}%</span>
                      </button>
                    ))}
                    <div aria-hidden className="bg-default mx-1.5 my-1 h-px" />
                    <button
                      type="button"
                      onClick={() => props.fitWidth?.()}
                      disabled={!props.fitWidth}
                      className="text-ql-12 text-muted hover:text-foreground focus-visible:ring-focus/70 hover:bg-default flex w-full items-center rounded-md px-2.5 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      {t('fit_width')}
                    </button>
                    <button
                      type="button"
                      onClick={() => props.fitPage?.()}
                      disabled={!props.fitPage}
                      className="text-ql-12 text-muted hover:text-foreground focus-visible:ring-focus/70 hover:bg-default flex w-full items-center rounded-md px-2.5 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      {t('fit_page')}
                    </button>
                  </PopoverPanel>
                </Transition>
              </Popover>
            )
          }}
        </CurrentScale>
      </div>

      <ToolbarSeparator className="@max-[430px]:hidden" />

      <ZoomIn>
        {(props: RenderChildProps) => {
          const atMax = typeof props.scale === 'number' && props.scale >= PDF_ZOOM_MAX_SCALE - 1e-6
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton
                  variant="ghost"
                  size="compact"
                  onClick={atMax ? undefined : props.onClick}
                  aria-disabled={atMax || undefined}
                  className={cn(
                    'text-muted',
                    atMax && 'cursor-not-allowed opacity-30 hover:bg-transparent'
                  )}
                  aria-label={atMax ? t('zoom_max_reached') : t('zoom_in')}
                >
                  <ZoomInIcon className="size-3.5" />
                </IconButton>
              </TooltipTrigger>
              <TooltipContent>{atMax ? t('zoom_max_reached') : t('zoom_in')}</TooltipContent>
            </Tooltip>
          )
        }}
      </ZoomIn>
    </ToolbarGroup>
  )
}

export default memo(PdfZoomControls)
