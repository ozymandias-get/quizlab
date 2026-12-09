import type { SelectorSiteTarget } from '../features/ai/selectorTargets.js'

/** The ChatGPT site target both selector-ingest suites drive transfers with. */
export const CHATGPT: SelectorSiteTarget = {
  siteId: 'chatgpt',
  displayName: 'ChatGPT',
  hostname: 'chatgpt.com',
  hosts: ['chatgpt.com', 'openai.com'],
  fields: ['input', 'button'],
  canonicalHostname: 'openai.com',
  submitMode: 'mixed'
}

export const INPUT_FINGERPRINT = {
  tag: 'textarea',
  dataTestId: 'prompt',
  placeholder: 'Ask anything'
}

export const BUTTON_FINGERPRINT = { tag: 'button', type: 'submit', ariaLabel: 'Send message' }

/** A staged pair transfer for the ChatGPT composer and its submit button. */
export function pairPayload(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    requestId: 'request-0123456789abcdef',
    hostname: 'chatgpt.com',
    field: 'pair',
    input: {
      selector: '#composer',
      candidates: ['#composer'],
      fingerprint: INPUT_FINGERPRINT,
      sourceUrl: 'https://chatgpt.com/'
    },
    button: {
      selector: '#send',
      candidates: ['#send'],
      fingerprint: BUTTON_FINGERPRINT,
      sourceUrl: 'https://chatgpt.com/'
    },
    sourceUrl: 'https://chatgpt.com/',
    ...overrides
  }
}
