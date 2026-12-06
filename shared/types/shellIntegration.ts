/**
 * State of the per-user Explorer PDF context-menu entry.
 *
 * `installed` keeps its historical meaning: a verb registration is present.
 * `state` adds what the old boolean could not express — a registration that
 * exists but no longer points at a usable QuizLab executable.
 */
type ShellIntegrationState = 'enabled' | 'disabled' | 'repair' | 'unknown' | 'unsupported'

export interface ShellIntegrationStatus {
  supported: boolean
  /** A verb registration exists (enabled or in need of repair). */
  installed: boolean
  label: string | null
  exePath: string | null
  state: ShellIntegrationState
  /**
   * False in an unpackaged development build. DEV reads the real registry for
   * display but must never rewrite the user's production right-click entry.
   */
  canModify: boolean
}
