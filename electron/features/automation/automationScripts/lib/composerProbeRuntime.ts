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

            const probeSendSignalPattern = /\\b(send|gönder|gonder|submit|env(í|i)ar|envoyer|senden|yanıtla|yanitla)\\b|send-?message|sendmessage|send_message|composer-?send|send-button|sendbutton|submit_message|message_send/i;
            const probeBlockedControlPattern = /(^|\\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio|attach|attachment|upload|file|dosya|ekle|camera|kamera|image|photo|görsel|gorsel|add-file|search|ara|new-chat|newchat|menu|menü|more options|sidebar|settings|ayarlar|stop|durdur|regenerate|copy|kopyala|feedback|thumb|rate|close|kapat|dismiss)(\\s|-|_|$)/i;

            const readProbeControlSignal = (control) => [
                control.getAttribute('aria-label') || '',
                control.getAttribute('title') || '',
                control.getAttribute('data-testid') || '',
                control.getAttribute('data-test-id') || '',
                control.getAttribute('name') || '',
                control.getAttribute('id') || '',
                typeof control.className === 'string' ? control.className : '',
                String(control.innerText || control.textContent || '').slice(0, 160)
            ].join(' ');

            const isProbeControlUsable = (control) => {
                if (!control || control.isConnected === false) return false;
                if (control.disabled === true || control.getAttribute('aria-disabled') === 'true') return false;
                try { if (control.closest('[inert]')) return false; } catch (_) { return false; }
                return true;
            };

            /** Resolves the clicked control through shadow roots and retargeting. */
            const probeControlFromEvent = (event) => {
                const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
                for (const node of path) {
                    if (!node || node.nodeType !== 1) continue;
                    try {
                        const control = node.closest('button, [role="button"], input[type="submit"], input[type="button"]');
                        if (control) return control;
                    } catch (_) {}
                }
                const target = event.target;
                if (target && target.nodeType === 1) {
                    try {
                        return target.closest('button, [role="button"], input[type="submit"], input[type="button"]');
                    } catch (_) {}
                }
                return null;
            };

            /** True when the event path passes through the composer region (shadow-safe). */
            const probeEventInsideRegion = (event, region) => {
                if (!region) return false;
                const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
                for (const node of path) {
                    if (!node || node.nodeType !== 1) continue;
                    try {
                        if (node === region || region.contains(node)) return true;
                    } catch (_) {}
                }
                const target = event.target;
                if (target && target.nodeType === 1) {
                    try {
                        return region === target || region.contains(target);
                    } catch (_) {}
                }
                return false;
            };

            /**
             * True when a click on this control is a send action. A label is not
             * required: an icon-only control that is the only usable control in
             * the composer region is treated as send-like. Blocklisted controls
             * (mic, attach, menu, stop, ...) never qualify.
             */
            const isProbeSendControl = (control, region, forceContained) => {
                if (!control || !region || !isProbeControlUsable(control)) return false;
                if (!forceContained) {
                    let contained = false;
                    try { contained = region === control || region.contains(control); } catch (_) {}
                    if (!contained) return false;
                }
                const signal = readProbeControlSignal(control);
                if (probeBlockedControlPattern.test(signal)) return false;
                const type = String(control.getAttribute('type') || '').toLowerCase();
                if (
                    control.hasAttribute('data-composer-submit') ||
                    type === 'submit' ||
                    probeSendSignalPattern.test(signal)
                ) {
                    return true;
                }
                // Icon-only send controls often carry no label at all. Only the
                // sole usable control inside the composer region gets this pass.
                let usable = 0;
                try {
                    const controls = region.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]');
                    for (const candidate of controls) {
                        if (!isProbeControlUsable(candidate)) continue;
                        if (probeBlockedControlPattern.test(readProbeControlSignal(candidate))) continue;
                        usable += 1;
                        if (usable > 1) break;
                    }
                } catch (_) {
                    return false;
                }
                return usable === 1;
            };

            const probeDeepActiveElement = () => {
                let active = document.activeElement;
                let depth = 0;
                while (active && depth < 8) {
                    const shadow = active.shadowRoot;
                    if (!shadow || !shadow.activeElement) break;
                    active = shadow.activeElement;
                    depth += 1;
                }
                return active;
            };

            /**
             * Removes exactly the probe character this run prepended, even when
             * the user typed real text after it. Only the *leading* occurrence is
             * removed; if the user's own text starts with the same character the
             * function gives up rather than deleting their content.
             */
            const removeLeadingProbeCharacter = (element, probeText) => {
                if (!element || !probeText) return false;
                const tag = (element.tagName || '').toLowerCase();
                if (tag === 'textarea' || tag === 'input') {
                    const value = String(element.value || '');
                    if (!value.startsWith(probeText)) return false;
                    const next = value.slice(probeText.length);
                    const setter = resolveNativeValueSetter(element);
                    if (setter) setter.call(element, next);
                    else element.value = next;
                    try {
                        element.dispatchEvent(new InputEvent('input', {
                            bubbles: true,
                            composed: true,
                            inputType: 'deleteContentBackward'
                        }));
                    } catch (_) {
                        element.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    return true;
                }
                try {
                    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                    let node = walker.nextNode();
                    while (node) {
                        const text = node.nodeValue || '';
                        if (text.length > 0) {
                            if (!text.startsWith(probeText)) return false;
                            const range = document.createRange();
                            range.setStart(node, 0);
                            range.setEnd(node, probeText.length);
                            range.deleteContents();
                            try {
                                element.dispatchEvent(new InputEvent('input', {
                                    bubbles: true,
                                    composed: true,
                                    inputType: 'deleteContentBackward'
                                }));
                            } catch (_) {}
                            return true;
                        }
                        node = walker.nextNode();
                    }
                } catch (_) {}
                return false;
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
