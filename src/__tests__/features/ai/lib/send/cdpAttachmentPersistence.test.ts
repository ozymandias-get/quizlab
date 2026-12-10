import type { AiContentController } from '@shared-core/types/aiContent'

import { hasAttachmentsPersisted } from '@features/ai/lib/send/cdpTransfer'

import { afterEach, describe, expect, it } from 'vitest'

/**
 * `hasAttachmentsPersisted` gerçek sayfa betiğini jsdom'da çalıştırır.
 *
 * ChatGPT büyük PNG'leri WebP'ye çevirip uzantıyı (bazen kopya sonekini)
 * değiştiriyor. Kalıcılık denetimi aktarıma özgü dosya kökünü aramalı;
 * tam ad eşleşmesi yüklenmiş görseli "eksik" saymamalıdır.
 */
function contentExecutingInPage(): AiContentController {
  return {
    executeJavaScript: async (script: string) => new Function(`return ${script}`)()
  } as unknown as AiContentController
}

const COMPOSER_NODE = 'qznode-persist01'

function installScope(inner: string): void {
  document.body.innerHTML = `
    <div data-testid="composer-scope">
      <div data-quizlab-cdp-node="${COMPOSER_NODE}" contenteditable="true"></div>
      <div data-composer-attachments>${inner}</div>
    </div>
  `
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('hasAttachmentsPersisted', () => {
  it('accepts a server-renamed preview (png -> webp) by its transfer stem', async () => {
    installScope(`
      <div class="composer-attachment-surface" aria-label="quizlab-abc123def456.webp">
        <img alt="quizlab-abc123def456.webp" src="data:image/png;base64,AAAA">
      </div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(true)
  })

  it('accepts a preview whose name got a copy suffix during re-encoding', async () => {
    installScope(`
      <div class="composer-attachment-surface" aria-label="quizlab-abc123def456(1).webp">
        <img alt="quizlab-abc123def456(1).webp" src="data:image/png;base64,AAAA">
      </div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(true)
  })

  it('accepts an aria-label-only preview without alt or visible text', async () => {
    installScope(`
      <div class="composer-attachment-surface" aria-label="quizlab-abc123def456.webp"></div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(true)
  })

  it('still rejects a genuinely missing attachment', async () => {
    installScope(`
      <div class="composer-attachment-surface" aria-label="quizlab-ffffffffffff.webp">
        <img alt="quizlab-ffffffffffff.webp" src="data:image/png;base64,BBBB">
      </div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(false)
  })

  it('requires every accepted attachment, not just one of them', async () => {
    installScope(`
      <div class="composer-attachment-surface" aria-label="quizlab-abc123def456.webp"></div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, [
        'quizlab-abc123def456.png',
        'quizlab-999999999999.png'
      ])
    ).resolves.toBe(false)
  })
})
