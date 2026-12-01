import crypto from 'crypto'

export function generateCspNonce(): string {
  return crypto.randomBytes(16).toString('base64')
}

const FRAME_SOURCES =
  'frame-src https://chatgpt.com https://*.chatgpt.com https://claude.ai https://*.claude.ai https://gemini.google.com https://aistudio.google.com https://www.youtube.com https://drive.google.com https://chat.deepseek.com https://chat.qwenlm.ai https://chat.qwen.ai https://kimi.com https://kimi.moonshot.cn https://copilot.microsoft.com https://grok.com https://huggingface.co https://manus.im https://chat.mistral.ai https://perplexity.ai https://accounts.google.com https://myaccount.google.com https://auth.openai.com https://auth0.openai.com https://platform.openai.com https://login.microsoftonline.com https://login.live.com https://login.x.com https://challenges.cloudflare.com https://cdn.cloudflare.com blob:'

function buildCsp(scriptSrc: string): string {
  return [
    "default-src 'self' blob: local-pdf:",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    FRAME_SOURCES,
    'child-src blob:',
    "worker-src 'self' blob:",
    "img-src 'self' data: blob:",
    // connect-src keeps blob/local-pdf for the PDF pipeline.
    "connect-src 'self' blob: local-pdf:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'"
  ].join('; ')
}

export function getStrictCsp(nonce: string): string {
  return buildCsp(`'self' 'nonce-${nonce}' 'wasm-unsafe-eval' blob:`)
}

export function getDevCsp(): string {
  return buildCsp("'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:")
}
