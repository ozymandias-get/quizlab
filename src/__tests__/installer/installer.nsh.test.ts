/**
 * Static contract check for the NSIS include plus the installed
 * electron-builder template order. This is not an installer execution test:
 * real fresh-install / upgrade / uninstall verification still needs a Windows
 * VM or an isolated test account.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const installer = readFileSync(join(ROOT, 'installer', 'installer.nsh'), 'utf-8')
const customInit = installer.slice(
  installer.indexOf('!macro customInit'),
  installer.indexOf('!macro customInstall')
)
const customInstall = installer.slice(
  installer.indexOf('!macro customInstall'),
  installer.indexOf('!macro customUnInstall')
)
const unknownBranch = customInstall.slice(
  customInstall.indexOf('$QuizlabPdfMenuPreference == "unknown"'),
  customInstall.indexOf('${ElseIf} $QuizlabPdfMenuPreference == "0"')
)

const nsisTemplates = join(ROOT, 'node_modules', 'app-builder-lib', 'templates', 'nsis')
const installerTemplate = readFileSync(join(nsisTemplates, 'installer.nsi'), 'utf-8')
const installSectionTemplate = readFileSync(join(nsisTemplates, 'installSection.nsh'), 'utf-8')
const uninstallerTemplate = readFileSync(join(nsisTemplates, 'uninstaller.nsh'), 'utf-8')

function indexOfOrFail(source: string, needle: string): number {
  const index = source.indexOf(needle)
  expect(index, `missing: ${needle}`).toBeGreaterThanOrEqual(0)
  return index
}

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

  it('probes registry readability and reads both label and command', () => {
    expect(installer).toContain('EnumRegKey $0 HKCU "Software" 0')
    expect(installer).toContain('StrCpy $QuizlabPdfMenuPreference "unknown"')
    expect(installer).toContain('ReadRegStr $QuizlabPdfMenuLabel HKCU "${QUIZLAB_PDF_MENU_KEY}" ""')
    expect(installer).toContain(
      `ReadRegStr $QuizlabPdfMenuCommand HKCU "\${QUIZLAB_PDF_MENU_KEY}\\command" ""`
    )
    expect(installer).toContain('${OrIf} $QuizlabPdfMenuCommand != ""')
    expect(installer).toContain(
      'EnumRegKey $1 HKCU "Software\\Classes\\SystemFileAssociations\\.pdf\\shell" $0'
    )
    expect(installer).toContain('StrCmp $1 "QuizlabReader"')
  })

  it('does not recreate the entry when the user disabled it', () => {
    expect(installer).toMatch(/\$QuizlabPdfMenuPreference == "0"/)
    expect(installer).toContain('DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"')
    expect(installer).toContain(
      'WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "0"'
    )
  })

  it('records the preference before changing the verb in either branch', () => {
    const disabledPref = indexOfOrFail(
      customInstall,
      'WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "0"'
    )
    const deleteVerb = indexOfOrFail(customInstall, 'DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"')
    const enabledPref = indexOfOrFail(
      customInstall,
      'WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "1"'
    )
    const enabledBranch = customInstall.slice(enabledPref)

    expect(disabledPref).toBeLessThan(deleteVerb)
    expect(enabledBranch).toContain(
      'WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}" "" "$QuizlabPdfMenuLabel"'
    )
  })

  it('keeps explicit 0/1 stronger than the coarse hive probe', () => {
    const explicitZero = indexOfOrFail(customInit, '$QuizlabPdfMenuPreference == "0"')
    const explicitOne = indexOfOrFail(customInit, '$QuizlabPdfMenuPreference == "1"')
    const unreadable = indexOfOrFail(customInit, '$QuizlabRegistryReadable == "0"')

    expect(explicitZero).toBeLessThan(unreadable)
    expect(explicitOne).toBeLessThan(unreadable)
  })

  it('recovers with the current command instead of restoring an unverified one', () => {
    expect(unknownBranch).toContain('$QuizlabPdfMenuCommand != ""')
    expect(unknownBranch).toContain(
      `WriteRegStr HKCU "\${QUIZLAB_PDF_MENU_KEY}\\command" "" '"$INSTDIR\\Quizlab Reader.exe" "%1"'`
    )
    expect(unknownBranch).toContain(
      'WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}" "Icon" "$INSTDIR\\Quizlab Reader.exe,0"'
    )
    expect(unknownBranch).not.toContain(
      `WriteRegStr HKCU "\${QUIZLAB_PDF_MENU_KEY}\\command" "" "$QuizlabPdfMenuCommand"`
    )
    expect(unknownBranch).not.toContain('QUIZLAB_INTEGRATIONS_KEY')
    expect(installer).not.toContain('$QuizlabPdfMenuIcon')
  })

  it('rewrites an enabled entry to the current install directory with %1', () => {
    expect(installer).toContain(
      `WriteRegStr HKCU "\${QUIZLAB_PDF_MENU_KEY}\\command" "" '"$INSTDIR\\Quizlab Reader.exe" "%1"'`
    )
    expect(installer).toContain(
      'WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "1"'
    )
  })

  it('clears the preference, verb and legacy COM key on uninstall', () => {
    const uninstall = installer.slice(installer.indexOf('!macro customUnInstall'))
    const clearPreference = indexOfOrFail(
      uninstall,
      'DeleteRegValue HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}"'
    )
    const deleteVerb = indexOfOrFail(uninstall, 'DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"')

    expect(clearPreference).toBeLessThan(deleteVerb)
    expect(installer).toContain(
      'DeleteRegKey HKCU "Software\\Classes\\CLSID\\{C7D9E4A1-5B2F-4C8D-9E1F-2A3B4C5D6E7F}"'
    )
  })
})

describe('electron-builder NSIS template order', () => {
  it('runs customInit after initMultiUser and before the old uninstaller', () => {
    const initMultiUser = indexOfOrFail(installerTemplate, '!insertmacro initMultiUser')
    const customInit = indexOfOrFail(installerTemplate, '!insertmacro customInit')
    const installSection = indexOfOrFail(installSectionTemplate, '!insertmacro customInstall')
    const uninstallOld = indexOfOrFail(
      installSectionTemplate,
      '!insertmacro uninstallOldVersion SHELL_CONTEXT'
    )

    expect(initMultiUser).toBeLessThan(customInit)
    expect(uninstallOld).toBeLessThan(installSection)
  })

  it('runs customUnInstall before the uninstaller removes the install registry keys', () => {
    const customUnInstall = indexOfOrFail(uninstallerTemplate, '!insertmacro customUnInstall')
    const deleteUninstallKey = indexOfOrFail(
      uninstallerTemplate,
      'DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"'
    )

    expect(customUnInstall).toBeLessThan(deleteUninstallKey)
  })
})
