/** The zoom toolbar's step, as a fraction of 1 (e.g. 0.1 = 10%). */
export const PDF_ZOOM_STEP = 0.1

export const PDF_ZOOM_MIN_SCALE = 0.1
export const PDF_ZOOM_MAX_SCALE = 5.0

/** The preset percentages the zoom popover and the compact menu both offer. */
export const PDF_ZOOM_PRESET_PERCENTS = [50, 100, 150] as const

/** A scale counts as "at the bound" within this epsilon (float noise around the clamp). */
const PDF_ZOOM_LIMIT_EPSILON = 1e-6

export function isPdfZoomAtMinScale(scale: number | undefined): boolean {
  return typeof scale === 'number' && scale <= PDF_ZOOM_MIN_SCALE + PDF_ZOOM_LIMIT_EPSILON
}

export function isPdfZoomAtMaxScale(scale: number | undefined): boolean {
  return typeof scale === 'number' && scale >= PDF_ZOOM_MAX_SCALE - PDF_ZOOM_LIMIT_EPSILON
}

/**
 * One zoom step from `scale`, clamped on the side the step moves toward.
 * `1` zooms in, `-1` zooms out — the exact step rule the wheel and IPC zoom
 * sources share.
 */
export function stepPdfZoomScale(scale: number, direction: 1 | -1): number {
  return direction > 0
    ? Math.min(PDF_ZOOM_MAX_SCALE, scale + PDF_ZOOM_STEP)
    : Math.max(PDF_ZOOM_MIN_SCALE, scale - PDF_ZOOM_STEP)
}

/** The whole-percent readout every zoom surface renders for a scale. */
export function pdfZoomPercent(scale: number): number {
  return Math.round(scale * 100)
}

/** Debounce before refitting to the fit scale after resize settles (ms). */
export const PDF_RESIZE_REFIT_DEBOUNCE_MS = 150

/* Zoom level persistence: not implemented - resize refit always returns to the fit scale per product rules. */
