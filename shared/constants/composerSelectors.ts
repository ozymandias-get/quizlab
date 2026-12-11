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

/**
 * Attribute the focus script puts on the composer it resolved, so the CDP
 * transfer targets exactly that element.
 *
 * The tag is written by a generated page script (main/automation), read by the
 * CDP probe scripts (main/ai-view) and cleared by the renderer after the send.
 * All three have to agree on the spelling, so it lives here rather than as a
 * literal in each process half.
 */
export const CDP_COMPOSER_TAG_ATTRIBUTE = 'data-quizlab-cdp-composer'
