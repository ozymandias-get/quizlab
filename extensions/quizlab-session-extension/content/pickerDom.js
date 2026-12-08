/**
 * DOM helpers shared by the picker and behavioral learning content scripts.
 *
 * Both scripts are injected on demand as classic scripts into the same
 * isolated world, so the helpers they both need live here once, published as
 * one global, instead of as two copies that can drift apart. `background.js`
 * lists this file first in every injection that loads either consumer, so
 * the global always exists before a consumer's IIFE runs.
 *
 * `isUserEvent` also accepts the test-only trusted-event set next to real
 * browser-trusted events; a production page never carries that set.
 */
;(() => {
  'use strict'

  function isUserEvent(event) {
    if (!event) return false
    if (event.isTrusted === true) return true
    const testTrusted = globalThis.__quizlabPickerTestTrustedEvents
    return Boolean(testTrusted) && typeof testTrusted.has === 'function' && testTrusted.has(event)
  }

  function elementOf(node) {
    if (!node) return null
    if (node.nodeType === 1) return node
    return node.parentElement || null
  }

  globalThis.QuizlabPickerDom = { elementOf, isUserEvent }
})()
