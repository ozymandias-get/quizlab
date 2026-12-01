/**
 * The renderer's clipboard write ladder.
 *
 * Electron's main-process write is preferred because it applies the same
 * sanitisation as every other copy in the app. The async Clipboard API is the
 * browser fallback, and `execCommand` is the last resort for insecure
 * contexts. Every branch returns a boolean instead of throwing so callers can
 * decide whether a failure deserves a toast.
 */
export async function writeClipboardText(text: string): Promise<boolean> {
  if (typeof window !== 'undefined') {
    const electronCopy = (
      window as unknown as {
        electronAPI?: { copyTextToClipboard?: (t: string) => Promise<boolean> }
      }
    )?.electronAPI?.copyTextToClipboard
    if (typeof electronCopy === 'function') {
      try {
        if (await electronCopy(text)) return true
      } catch {
        // Fall through to the browser APIs.
      }
    }
  }

  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fall through to execCommand.
  }

  if (typeof document === 'undefined') return false

  let textarea: HTMLTextAreaElement | null = null
  try {
    textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    textarea.style.pointerEvents = 'none'
    document.body.appendChild(textarea)
    textarea.select()
    textarea.setSelectionRange(0, textarea.value.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea?.remove()
  }
}
