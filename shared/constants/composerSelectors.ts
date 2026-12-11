/**
 * Canonical DOM container selectors used when scoping composer discovery,
 * fallback automation scripts, and CDP file-input probes to an active chat box.
 */
export const COMPOSER_CONTAINER_SELECTORS = [
  '[data-composer-body]',
  '[data-composer-input]',
  '[data-composer-layout]',
  '[data-composer-footer]',
  '[data-testid*="composer" i]',
  '[data-testid*="prompt" i]',
  '[class*="composer" i]',
  'form',
  '[role="form"]'
] as const
