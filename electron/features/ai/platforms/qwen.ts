import type { AiPlatform } from '@shared-core/types'

const qwen: AiPlatform = {
  id: 'qwen',
  name: 'Qwen',
  url: 'https://chat.qwen.ai',
  partition: 'persist:ai_qwen',
  icon: 'qwen',
  color: '#6366f1',
  selectors: {
    input: null,
    button: null,
    waitFor: null
  },
  meta: {
    displayName: 'Qwen',
    submitMode: 'click',
    domainRegex: '^https://chat\\.(qwenlm|qwen)\\.ai(/.*)?$'
  }
}

export default qwen
