import { MAX_TOASTS } from '../../../shared/constants/toastLimits.js'
import type {
  ToastOverlayIntent,
  ToastOverlayItem,
  ToastOverlayState,
  ToastOverlayTheme,
  ToastOverlayType
} from '../../../shared/types/toastOverlay.js'

/**
 * Validation for the toast-overlay wire surface.
 *
 * The main renderer is trusted by the existing IPC policy, but the overlay
 * renderer is a second, sandboxed page: treating both payloads as untrusted here
 * keeps a compromised renderer from turning the overlay into an injection point
 * or from making the main process allocate arbitrary rectangles.
 */

const MAX_ID_LENGTH = 128
const MAX_TEXT_LENGTH = 8192
const MAX_LABEL_LENGTH = 256
const MAX_LANGUAGE_LENGTH = 32
const MAX_PARAMS = 32
const MAX_PARAM_KEY_LENGTH = 128
const MAX_PARAM_VALUE_LENGTH = 2048
const MAX_OVERLAY_HEIGHT = 4096

const TOAST_TYPES = new Set<ToastOverlayType>(['success', 'error', 'warning', 'info'])
const TOAST_DECISIONS = new Set<ToastOverlayIntent['decision']>(['close', 'action', 'link'])
const DANGEROUS_PARAM_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  if (value.length === 0 || value.length > maxLength) return null
  return value
}

function parseOptionalText(value: unknown, maxLength: number): string | undefined | null {
  if (value === undefined) return undefined
  return parseText(value, maxLength)
}

function parseParams(value: unknown): Record<string, string> | null | undefined {
  if (value === undefined) return undefined
  if (!isPlainRecord(value)) return null

  const entries = Object.entries(value)
  if (entries.length > MAX_PARAMS) return null

  const params: Record<string, string> = {}
  for (const [key, raw] of entries) {
    if (key.length === 0 || key.length > MAX_PARAM_KEY_LENGTH) return null
    if (DANGEROUS_PARAM_KEYS.has(key)) return null
    const parsed = parseText(raw, MAX_PARAM_VALUE_LENGTH)
    if (parsed === null) return null
    params[key] = parsed
  }
  return params
}

function parseItem(value: unknown): ToastOverlayItem | null {
  if (!isPlainRecord(value)) return null

  const id = parseText(value.id, MAX_ID_LENGTH)
  const message = parseText(value.message, MAX_TEXT_LENGTH)
  const type = typeof value.type === 'string' ? value.type : ''
  if (!id || !message || !TOAST_TYPES.has(type as ToastOverlayType)) return null

  const title = parseOptionalText(value.title, MAX_TEXT_LENGTH)
  const actionLabel = parseOptionalText(value.actionLabel, MAX_LABEL_LENGTH)
  const params = parseParams(value.params)
  if (title === null || actionLabel === null || params === null) return null

  return {
    id,
    message,
    type: type as ToastOverlayType,
    ...(title !== undefined ? { title } : {}),
    ...(actionLabel !== undefined ? { actionLabel } : {}),
    ...(params !== undefined ? { params } : {})
  }
}

export function parseToastOverlayState(value: unknown): ToastOverlayState | null {
  if (!isPlainRecord(value)) return null
  if (!Array.isArray(value.toasts)) return null
  if (value.toasts.length > MAX_TOASTS) return null

  const toasts: ToastOverlayItem[] = []
  const ids = new Set<string>()
  for (const raw of value.toasts) {
    const parsed = parseItem(raw)
    if (!parsed) return null
    // A duplicate id would make the overlay add the same row twice while the
    // store can only hold it once.
    if (ids.has(parsed.id)) return null
    ids.add(parsed.id)
    toasts.push(parsed)
  }

  const language = parseText(value.language, MAX_LANGUAGE_LENGTH)
  const theme = value.theme
  if (!language || (theme !== 'dark' && theme !== 'light')) return null

  return { toasts, language, theme: theme as ToastOverlayTheme }
}

export function parseToastOverlayHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(MAX_OVERLAY_HEIGHT, Math.max(0, Math.round(value)))
}

export function parseToastOverlayIntent(value: unknown): ToastOverlayIntent | null {
  if (!isPlainRecord(value)) return null
  const id = parseText(value.id, MAX_ID_LENGTH)
  const decision = value.decision
  if (!id || typeof decision !== 'string') return null
  if (!TOAST_DECISIONS.has(decision as ToastOverlayIntent['decision'])) return null

  if (decision === 'link') {
    const rawUrl = parseText(value.url, MAX_TEXT_LENGTH)
    if (!rawUrl) return null
    try {
      const url = new URL(rawUrl)
      // The renderer contract only builds http(s) links; refuse anything else
      // before it reaches the shell handler.
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
      return { id, decision: 'link', url: url.toString() }
    } catch {
      return null
    }
  }

  return { id, decision: decision as ToastOverlayIntent['decision'] }
}
