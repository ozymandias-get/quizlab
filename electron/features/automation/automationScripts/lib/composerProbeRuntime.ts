/**
 * Composer probe primitives shared by every script that may write a temporary
 * character into a user's message box.
 *
 * Extracted from `verifyLocator.ts` so the pick verifier and the automatic
 * discovery probe cannot drift apart on the rules that matter:
 *
 *   - a textarea/input is read through `value`, an editor through its rendered
 *     text (a ProseMirror empty paragraph is not a draft);
 *   - attachments, mentions and nested editors count as content;
 *   - a native value setter is used for inputs so React/Vue state follows;
 *   - an editor is written through `execCommand` when available, with a
 *     `textContent` fallback.
 *
 * The block is emitted into an already-assembled runtime; it references only
 * DOM APIs and `InputEvent`.
 */
export const composerProbeWriteHelpers = `
            const readComposerText = (element) => {
                if (!element) return '';
                const tag = (element.tagName || '').toLowerCase();
                if (tag === 'textarea' || tag === 'input') {
                    return String(element.value || '');
                }
                return String(element.innerText || element.textContent || '');
            };

            // A contenteditable composer reports a structural newline (or a
            // <p><br></p> paragraph) when it is empty. Only *visible* characters
            // count as a draft, so a real whitespace-only draft still blocks the
            // probe instead of being overwritten.
            const normalizeComposerText = (element) => {
                const text = readComposerText(element);
                const tag = (element && element.tagName || '').toLowerCase();
                if (tag === 'textarea' || tag === 'input') return text;
                return text.replace(/[\\n\\r\\u200b]/g, '');
            };

            const hasMeaningfulComposerContent = (element) => {
                try {
                    if (element.querySelector('img, figure, picture, video, audio, a[href]')) {
                        return true;
                    }
                    if (element.querySelector('[data-mention], [data-testid="mention"]')) return true;
                    const nestedEditable = element.querySelector('[contenteditable="true"], textarea, input');
                    if (nestedEditable && nestedEditable !== element) return true;
                } catch (_) {}
                return false;
            };

            const isComposerEmpty = (element) => {
                if (!element) return false;
                return (
                    normalizeComposerText(element).length === 0 &&
                    !hasMeaningfulComposerContent(element)
                );
            };

            const resolveComposerInput = () => {
                const inputCfg = config.input;
                if (!inputCfg) return null;
                const expectedTag = String(inputCfg.fingerprint?.tag || '').toLowerCase();
                const expectedRole = String(inputCfg.fingerprint?.role || '').toLowerCase();
                const expectedAria = String(inputCfg.fingerprint?.ariaLabel || '');
                const expectedEditable = inputCfg.fingerprint?.contentEditable === true;
                const accept = (element) => {
                    if (!element || !element.isConnected) return null;
                    const tag = (element.tagName || '').toLowerCase();
                    if (element.disabled === true || element.readOnly === true) return null;
                    if (element.getAttribute('aria-disabled') === 'true') return null;
                    try { if (element.closest('[inert]')) return null; } catch (_) { return null; }
                    const editable =
                        element.isContentEditable === true ||
                        element.getAttribute('contenteditable') === 'true';
                    const isEntry = tag === 'textarea' || tag === 'input' || editable;
                    if (!isEntry) return null;
                    // Writing into the wrong editor is worse than not probing. A
                    // second empty editor on the page must not be mistaken for the
                    // verified composer, so every identity trait the pick carried
                    // has to agree when both sides expose it.
                    if (expectedTag && tag !== expectedTag) return null;
                    if (expectedEditable && !editable) return null;
                    if (expectedRole) {
                        const role = (element.getAttribute('role') || '').toLowerCase();
                        if (role && role !== expectedRole) return null;
                    }
                    if (expectedAria) {
                        const aria = element.getAttribute('aria-label') || '';
                        if (aria && aria !== expectedAria) return null;
                    }
                    return element;
                };
                const inputSelectors = Array.isArray(inputCfg.selectors) ? inputCfg.selectors : [];
                for (const sel of inputSelectors) {
                    try {
                        const match = findUniqueSelectorMatch(sel, inputCfg.fingerprint);
                        const accepted = accept(match && match.element);
                        if (accepted) return accepted;
                    } catch (_) {}
                }
                // Fingerprint recovery is a fallback for a config without usable
                // selectors only; with selectors present it would widen the target.
                if (inputSelectors.length === 0 && inputCfg.fingerprint) {
                    try {
                        const fpMatch = findElementByFingerprint(inputCfg.fingerprint);
                        const accepted = accept(fpMatch && fpMatch.element);
                        if (accepted) return accepted;
                    } catch (_) {}
                }
                return null;
            };

            const resolveNativeValueSetter = (element) => {
                const proto = Object.getPrototypeOf(element);
                return (
                    (proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set) ||
                    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement?.prototype || {}, 'value')?.set ||
                    Object.getOwnPropertyDescriptor(window.HTMLInputElement?.prototype || {}, 'value')?.set ||
                    null
                );
            };

            const writeProbeText = (element, text, focus) => {
                const isEditable = Boolean(
                    element.isContentEditable || element.getAttribute('contenteditable') === 'true'
                );
                // Cleanup must never pull focus back into the composer.
                if (focus !== false && typeof element.focus === 'function') element.focus();
                if (!isEditable) {
                    const setter = resolveNativeValueSetter(element);
                    if (setter) setter.call(element, text);
                    else element.value = text;
                    try {
                        element.dispatchEvent(new InputEvent('input', {
                            bubbles: true,
                            composed: true,
                            inputType: text ? 'insertText' : 'deleteContentBackward',
                            data: text || null
                        }));
                    } catch (_) {
                        element.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    element.dispatchEvent(new Event('change', { bubbles: true }));
                    return;
                }
                try {
                    const sel = window.getSelection ? window.getSelection() : null;
                    if (sel && typeof document.createRange === 'function') {
                        const range = document.createRange();
                        range.selectNodeContents(element);
                        if (text) range.collapse(false);
                        sel.removeAllRanges();
                        sel.addRange(range);
                    }
                } catch (_) {}
                let applied = false;
                if (typeof document.execCommand === 'function') {
                    try {
                        applied = text
                            ? Boolean(document.execCommand('insertText', false, text))
                            : Boolean(document.execCommand('delete', false, null));
                    } catch (_) {
                        applied = false;
                    }
                }
                if (!applied || (text === '' && readComposerText(element).replace(/[\\s\\n\\r\\u200b]/g, '').length > 0)) {
                    try {
                        element.textContent = text;
                        element.dispatchEvent(new InputEvent('input', {
                            bubbles: true,
                            composed: true,
                            inputType: text ? 'insertText' : 'deleteContentBackward',
                            data: text || null
                        }));
                    } catch (_) {}
                }
            };
`
