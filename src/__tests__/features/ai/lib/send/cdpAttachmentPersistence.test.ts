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

  it('does not accept a loading placeholder whose only name is on the remove button', async () => {
    installScope(`
      <div class="composer-attachment-surface">
        <span class="composer-attachment-surface"></span>
        <button aria-label="quizlab-abc123def456.png ekini kaldır"></button>
      </div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(false)
  })

  it('does not accept an action control that is itself the only attachment-shaped node', async () => {
    installScope(`
      <button class="composer-attachment-remove"
        aria-label="quizlab-abc123def456.png ekini kaldır"></button>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(false)
  })

  it('ignores unrelated composer text outside real attachment roots', async () => {
    installScope(`
      <div class="unrelated-helper">quizlab-abc123def456.png</div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(false)
  })

  it('does not accept a partial or extended stem as the transferred identity', async () => {
    installScope(`
      <div class="composer-attachment-surface"
        aria-label="quizlab-abc123def456-extra.webp"></div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(false)
  })

  it('finds every transfer identity when one attribute lists several file names', async () => {
    installScope(`
      <div class="composer-attachment-surface"
        aria-label="eski-ek.png quizlab-abc123def456.webp quizlab-999999999999.webp"></div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, [
        'quizlab-abc123def456.png',
        'quizlab-999999999999.png'
      ])
    ).resolves.toBe(true)
  })

  it('keeps label-only attachment chips working when the root itself is a control', async () => {
    installScope(`
      <button class="composer-attachment-surface"
        aria-label="quizlab-abc123def456.webp"></button>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(true)
  })

  it('keeps label-only chips with visible metadata working', async () => {
    installScope(`
      <button class="composer-attachment-surface"
        aria-label="quizlab-abc123def456.webp">quizlab-abc123def456.webp 1.2 MB</button>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(true)
  })

  it('accepts a real root even when its nested remove control repeats the name', async () => {
    installScope(`
      <div class="composer-attachment-surface" aria-label="quizlab-abc123def456.webp">
        <img alt="quizlab-abc123def456.webp" src="data:image/png;base64,AAAA">
        <button aria-label="quizlab-abc123def456.webp ekini kaldır"></button>
      </div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, ['quizlab-abc123def456.png'])
    ).resolves.toBe(true)
  })

  it('accepts blob-only previews without filename stems when blobOnlyCount is verified', async () => {
    installScope(`
      <div class="composer-attachment-surface">
        <img src="blob:https://chatgpt.com/11111111-2222-3333-4444-555555555555" alt="uploaded image">
      </div>
    `)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, [], 1)
    ).resolves.toBe(true)

    await expect(
      hasAttachmentsPersisted(contentExecutingInPage(), COMPOSER_NODE, [], 2)
    ).resolves.toBe(false)
  })
})
