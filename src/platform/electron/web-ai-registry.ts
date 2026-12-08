import {
  ADDITIONAL_AI_CHAT_PLATFORMS,
  getAiServiceColor
} from '@shared-core/constants/aiChatCatalog'
import type { AiPlatform } from '@shared-core/types'

export const WEB_AI_REGISTRY: Record<string, AiPlatform> = {
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    displayName: 'ChatGPT',
    url: 'https://chatgpt.com',
    color: getAiServiceColor('chatgpt'),
    submitMode: 'mixed'
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    displayName: 'Gemini',
    url: 'https://gemini.google.com/app',
    color: getAiServiceColor('gemini'),
    submitMode: 'mixed'
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    displayName: 'Claude',
    url: 'https://claude.ai',
    color: getAiServiceColor('claude'),
    submitMode: 'click'
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    displayName: 'DeepSeek',
    url: 'https://chat.deepseek.com',
    color: getAiServiceColor('deepseek'),
    submitMode: 'mixed'
  },
  qwen: {
    id: 'qwen',
    name: 'Qwen',
    displayName: 'Qwen',
    url: 'https://chat.qwen.ai',
    color: getAiServiceColor('qwen'),
    submitMode: 'click'
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi',
    displayName: 'Kimi',
    url: 'https://kimi.com',
    color: getAiServiceColor('kimi'),
    submitMode: 'enter_key'
  },
  aistudio: {
    id: 'aistudio',
    name: 'AI Studio',
    displayName: 'AI Studio',
    url: 'https://aistudio.google.com/welcome',
    icon: 'aistudio',
    color: getAiServiceColor('aistudio'),
    submitMode: 'mixed'
  },
  m365: {
    id: 'm365',
    name: 'M365 Copilot',
    displayName: 'M365 Copilot',
    url: 'https://m365.cloud.microsoft/chat',
    icon: 'copilot',
    color: getAiServiceColor('m365'),
    submitMode: 'mixed'
  },
  ...ADDITIONAL_AI_CHAT_PLATFORMS
}
