/**
 * The read-only probe that decides whether a site's composer is accessible yet.
 *
 * This deliberately does not depend on the injected discovery runtime: that
 * runtime is assembled from `.toString()` function sources, and the readiness
 * check has to be a plain, self-contained script that runs identically in the
 * main process and in a hidden `WebContentsView`.
 *
 * A node is accepted only when it has a real rendered rectangle and computed
 * visibility. A hidden title template, a 1px accessibility textarea or an
 * `aria-disabled` control therefore cannot make a page look ready.
 */
import type { AiPlatform } from '../../../shared/types/ai.js'

/**
 * Entry controls the runtime treats as a composer when a site has no specific
 * selector of its own. Deliberately excludes plain `input` fields: a signed-out
 * page's email box is an input too and must not count as a usable composer.
 */
export const GENERIC_READINESS_SELECTORS = [
  'div[contenteditable="true"][role="textbox"]',
  '[contenteditable="true"]',
  'textarea:not([disabled]):not([readonly])',
  '[role="textbox"]'
] as const

/** Bound on how many platform selectors one readiness pass may try. */
export const MAX_READINESS_SELECTORS = 24

/**
 * A bounded, content-free hint that the page is a signed-out surface.
 *
 * It returns a boolean only: no page text is logged, stored or sent anywhere.
 * The href rules catch providers that link to their auth domain; the label
 * rules catch the common case where "Sign in" / "Oturum aç" is a plain button
 * on the product's own landing page (ChatGPT and Gemini both do this).
 */
export const SIGN_IN_HINT_SCRIPT = `(() => {
    try {
        const visible = (node) => {
            if (!(node instanceof HTMLElement)) return false;
            const rect = node.getBoundingClientRect();
            if (rect.width < 8 || rect.height < 8) return false;
            const style = getComputedStyle(node);
            return style.display !== 'none' && style.visibility !== 'hidden';
        };
        const authHrefs = 'a[href*="/login"],a[href*="/signin"],a[href*="/sign-in"],a[href*="/log-in"],' +
            'a[href*="accounts.google.com"],a[href*="ServiceLogin"],a[href*="/oauth"],' +
            'button[data-testid*="login" i],[role="link"][href*="/login"]';
        for (const node of document.querySelectorAll(authHrefs)) {
            if (visible(node)) return true;
        }
        const labels = [
            'sign in', 'log in', 'login', 'signin', 'sign-in',
            'oturum aç', 'oturum açın', 'giriş yap', 'giriş yapın'
        ];
        for (const node of document.querySelectorAll('a,button,[role="button"]')) {
            if (!visible(node)) continue;
            const text = String(node.innerText || '');
            const aria = String(node.getAttribute('aria-label') || '');
            const label = (text + ' ' + aria).replace(/\\s+/g, ' ').trim().toLowerCase();
            if (!label || label.length > 120) continue;
            if (labels.some((candidate) => label === candidate || label.startsWith(candidate + ' '))) {
                return true;
            }
        }
        return false;
    } catch (_) {
        return false;
    }
})()`

/**
 * The selectors the readiness probe tries, most specific first.
 *
 * These are the same `waitFor` / input selectors the automation runtime uses for
 * the site, plus the generic entry controls it already falls back to. They are
 * read from the registry, never from the Chrome payload.
 */
export function readinessSelectorsForPlatform(platform: AiPlatform | null): string[] {
  const candidates = [
    platform?.waitFor,
    platform?.input,
    platform?.selectors?.waitFor,
    platform?.selectors?.input,
    ...GENERIC_READINESS_SELECTORS
  ]
  const selectors: string[] = []
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const selector = candidate.trim()
    if (!selector || selector.length > 2000 || selectors.includes(selector)) continue
    selectors.push(selector)
    if (selectors.length >= MAX_READINESS_SELECTORS) break
  }
  return selectors
}

/**
 * The probe itself. Selectors come from main-process registry state, so they are
 * JSON-encoded into the script rather than interpolated as raw text.
 */
export function buildReadinessScript(selectors: readonly string[]): string {
  return `(() => {
    try {
        if (document.readyState === 'loading' || !document.body) {
            return { ready: false, reason: 'document_loading' };
        }
        const selectors = ${JSON.stringify(selectors)};
        for (const selector of selectors) {
            let nodes;
            try {
                nodes = document.querySelectorAll(selector);
            } catch (_) {
                continue;
            }
            for (const node of nodes) {
                if (!(node instanceof HTMLElement)) continue;
                if (node.disabled === true || node.readOnly === true) continue;
                if (node.getAttribute('aria-disabled') === 'true') continue;
                try { if (node.closest('[inert]')) continue; } catch (_) {}
                const rect = node.getBoundingClientRect();
                if (rect.width < 8 || rect.height < 8) continue;
                const style = getComputedStyle(node);
                if (style.display === 'none' || style.visibility === 'hidden') continue;
                return { ready: true, reason: 'ready' };
            }
        }
        return { ready: false, reason: 'composer_not_ready' };
    } catch (_) {
        return { ready: false, reason: 'document_error' };
    }
})()`
}
