/**
 * Static contract check for the NSIS include. This is not an installer
 * execution test: it pins the branches that keep an explicitly disabled
 * context-menu entry disabled across upgrades, and the cleanup performed on
 * uninstall. Real install/upgrade verification still needs a Windows VM.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const installer = readFileSync(join(ROOT, 'installer', 'installer.nsh'), 'utf-8')

describe('installer.nsh context-menu preference', () => {
  it('keeps the per-user verb scope', () => {
    expect(installer).toContain(
      'Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\QuizlabReader'
    )
    expect(installer).not.toMatch(/WriteReg(?:Str|DWORD|ExpandStr)\s+HKLM/i)
    expect(installer).not.toMatch(/SetRegView\s+64/i)
  })

  it('captures the previous install and preference before the old uninstaller runs', () => {
    expect(installer).toMatch(/!macro customInit/)
    expect(installer).toContain('${INSTALL_REGISTRY_KEY}')
    expect(installer).toContain('${UNINSTALL_REGISTRY_KEY}')
    expect(installer).toContain('$QuizlabHadPreviousInstall')
    expect(installer).toContain('$QuizlabPdfMenuPreference')
  })

  it('does not recreate the entry when the user disabled it', () => {
    expect(installer).toMatch(/\$QuizlabPdfMenuPreference == "0"/)
    expect(installer).toContain('DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"')
    expect(installer).toContain(
      'WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "0"'
    )
  })

  it('rewrites an enabled entry to the current install directory with %1', () => {
    expect(installer).toContain(
      `WriteRegStr HKCU "\${QUIZLAB_PDF_MENU_KEY}\\command" "" '"$INSTDIR\\Quizlab Reader.exe" "%1"'`
    )
    expect(installer).toContain(
      'WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "1"'
    )
  })

  it('clears the verb, preference and legacy COM key on uninstall', () => {
    expect(installer).toMatch(/!macro customUnInstall/)
    expect(installer).toContain('DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"')
    expect(installer).toContain(
      'DeleteRegValue HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}"'
    )
    expect(installer).toContain(
      'DeleteRegKey HKCU "Software\\Classes\\CLSID\\{C7D9E4A1-5B2F-4C8D-9E1F-2A3B4C5D6E7F}"'
    )
  })
})
