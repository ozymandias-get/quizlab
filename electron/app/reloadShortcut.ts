/**
 * The keyboard shortcuts that reload the renderer.
 *
 * The main process owns these shortcuts so a reload cannot race a window
 * close that is already saving its state. Kept as a pure predicate so the
 * binding can be tested without an Electron window.
 */
export interface ReloadShortcutInput {
  type: string
  key: string
  control: boolean
  meta: boolean
}

export function isReloadShortcut(input: ReloadShortcutInput): boolean {
  if (input.type !== 'keyDown') return false
  if (input.key === 'F5') return true
  return (input.control || input.meta) && input.key.toLowerCase() === 'r'
}
