; QuizLab Reader - NSIS custom installer logic (electron-builder `nsis.include`).
;
; Install model: per-user (perMachine=false, allowElevation=false,
; customInstallMode=currentUser). The installer runs asInvoker, so no UAC
; prompt appears and "Launch QuizLab" at the end starts the app in the
; normal user context - never elevated.
;
; Identity lock (do NOT rename - existing installs key off these values):
;   appId          = com.quizlab.reader
;   productName    = Quizlab Reader
;   executable     = Quizlab Reader.exe
;   default dir    = %LocalAppData%\Programs\Quizlab Reader
;   shell verb     = SystemFileAssociations\.pdf\shell\QuizlabReader
;
; electron-builder already handles: running-app detection on upgrade,
; single-version registry identity, shortcut creation without duplicates,
; and full $INSTDIR removal on uninstall. No custom process killing is
; used here - silently killing a running app could destroy user work.

!include "LogicLib.nsh"
!include "WordFunc.nsh"
!include "FileFunc.nsh"

; --- Explorer context menu identity + user preference -----------------------
; The verb key is installer/app owned and per-user. The preference value only
; answers "did the user deliberately turn the entry off?"; the verb key itself
; remains the source of truth for whether the entry exists.
!define QUIZLAB_PDF_MENU_KEY "Software\Classes\SystemFileAssociations\.pdf\shell\QuizlabReader"
!define QUIZLAB_INTEGRATIONS_KEY "Software\Quizlab Reader\Integrations"
!define QUIZLAB_PDF_MENU_PREF "PdfContextMenu"

Var QuizlabHadPreviousInstall
Var QuizlabPdfMenuPreference
Var QuizlabPdfMenuLabel
Var QuizlabPdfMenuCommand
Var QuizlabPdfMenuVerbExists
Var QuizlabRegistryReadable

!macro customHeader
  !system "echo QuizLab Reader custom NSIS header loaded"
!macroend

!macro preInit
  ; Per-user install writes only HKCU + user-writable $INSTDIR, so no
  ; SetRegView override is needed. (HKCU is shared across registry views;
  ; forcing 64-bit view here would only add surprise on ARM64/32-bit.)
!macroend

!macro customInit
  ; This runs before electron-builder's old-version uninstaller, which deletes
  ; the verb key on upgrade. Capture the previous install + preference here so
  ; customInstall can tell "fresh install" from "user turned it off".
  StrCpy $QuizlabHadPreviousInstall "0"
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $1 HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ${If} $0 != ""
  ${OrIf} $1 != ""
    StrCpy $QuizlabHadPreviousInstall "1"
  ${EndIf}

  ; Probe read access without requiring a value that may legitimately be
  ; absent. HKCU\Software always exists; EnumRegKey only succeeds when the
  ; hive is readable, which separates "missing" from "cannot read".
  ClearErrors
  EnumRegKey $0 HKCU "Software" 0
  ${If} ${Errors}
    StrCpy $QuizlabRegistryReadable "0"
  ${Else}
    StrCpy $QuizlabRegistryReadable "1"
  ${EndIf}

  ClearErrors
  ReadRegStr $QuizlabPdfMenuPreference HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}"
  ${If} ${Errors}
    StrCpy $QuizlabPdfMenuPreference ""
  ${EndIf}
  ReadRegStr $QuizlabPdfMenuLabel HKCU "${QUIZLAB_PDF_MENU_KEY}" ""
  ReadRegStr $QuizlabPdfMenuCommand HKCU "${QUIZLAB_PDF_MENU_KEY}\command" ""

  ; A label alone is not proof that the verb was intentionally disabled: an
  ; old/partial write can leave the label out while the command still exists.
  ; Either value is evidence of an existing verb. When both are missing, also
  ; check the key itself so an empty/corrupt verb is not mistaken for opt-out.
  StrCpy $QuizlabPdfMenuVerbExists "0"
  ${If} $QuizlabPdfMenuLabel != ""
  ${OrIf} $QuizlabPdfMenuCommand != ""
    StrCpy $QuizlabPdfMenuVerbExists "1"
  ${Else}
    StrCpy $0 "0"
    quizlab_enum_verb:
      ClearErrors
      EnumRegKey $1 HKCU "Software\Classes\SystemFileAssociations\.pdf\shell" $0
      IfErrors quizlab_enum_verb_done
      StrCmp $1 "" quizlab_enum_verb_done
      StrCmp $1 "QuizlabReader" 0 quizlab_enum_verb_next
        StrCpy $QuizlabPdfMenuVerbExists "1"
        Goto quizlab_enum_verb_done
      quizlab_enum_verb_next:
      IntOp $0 $0 + 1
      Goto quizlab_enum_verb
    quizlab_enum_verb_done:
  ${EndIf}

  ; An explicitly readable 0/1 wins even if the coarse hive probe failed:
  ; the value itself is stronger evidence than the probe.
  ${If} $QuizlabPdfMenuPreference == "0"
    ; keep the explicit opt-out
  ${ElseIf} $QuizlabPdfMenuPreference == "1"
    ; keep the explicit opt-in
  ${ElseIf} $QuizlabRegistryReadable == "0"
    ; No usable preference and the hive probe failed: do not guess.
    StrCpy $QuizlabPdfMenuPreference "unknown"
  ${Else}
    ; Installs from before this preference always created the verb. An
    ; existing verb (label, command or the key itself) is migrated as enabled.
    ; Only a fully absent verb on an existing install is treated as opt-out.
    ; Fresh installs keep the historical default (enabled).
    ${If} $QuizlabPdfMenuVerbExists == "1"
      StrCpy $QuizlabPdfMenuPreference "1"
    ${ElseIf} $QuizlabHadPreviousInstall == "1"
      StrCpy $QuizlabPdfMenuPreference "0"
    ${Else}
      StrCpy $QuizlabPdfMenuPreference "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ; --- Explorer context menu: "QuizLab ile Aç" (see docs/windows-installer.md).
  ; Per-user HKCU only (no UAC, asInvoker-safe). This does NOT hijack the
  ; default PDF handler — it only adds an extra right-click entry for .pdf
  ; files under SystemFileAssociations (ProgID-independent).
  ${If} $QuizlabPdfMenuPreference == "unknown"
    ; The preference/state could not be read. A non-empty captured command is
    ; only evidence that a verb existed; it may point at an old install, be
    ; malformed, or not belong to QuizLab. Never restore it verbatim. Recover
    ; the known QuizLab command shape with the current install directory
    ; instead. Never invent a preference in this branch.
    ${If} $QuizlabPdfMenuVerbExists == "1"
    ${AndIf} $QuizlabPdfMenuCommand != ""
      ${If} $QuizlabPdfMenuLabel == ""
        ${If} $LANGUAGE == 1055
          StrCpy $QuizlabPdfMenuLabel "QuizLab ile Aç"
        ${Else}
          StrCpy $QuizlabPdfMenuLabel "Open with QuizLab"
        ${EndIf}
      ${EndIf}
      WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}" "" "$QuizlabPdfMenuLabel"
      WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}" "Icon" "$INSTDIR\Quizlab Reader.exe,0"
      WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}\command" "" '"$INSTDIR\Quizlab Reader.exe" "%1"'
    ${EndIf}
  ${ElseIf} $QuizlabPdfMenuPreference == "0"
    ; Explicitly disabled by the user: an upgrade must not re-enable it.
    ; Record the intent first; if the preference cannot be written, leave the
    ; existing verb untouched rather than letting the two diverge.
    ClearErrors
    WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "0"
    ${IfNot} ${Errors}
      DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"
    ${EndIf}
  ${Else}
    ; Keep an existing label (the app can relabel from Settings) so an upgrade
    ; does not silently reset the user's language. Fresh installs use the
    ; installer language: Turkish setup writes "QuizLab ile Aç" (LANG_TR = 1055),
    ; every other language writes "Open with QuizLab".
    ${If} $QuizlabPdfMenuLabel == ""
      ${If} $LANGUAGE == 1055
        StrCpy $QuizlabPdfMenuLabel "QuizLab ile Aç"
      ${Else}
        StrCpy $QuizlabPdfMenuLabel "Open with QuizLab"
      ${EndIf}
    ${EndIf}
    ClearErrors
    WriteRegStr HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}" "1"
    ${IfNot} ${Errors}
      WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}" "" "$QuizlabPdfMenuLabel"
      WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}" "Icon" "$INSTDIR\Quizlab Reader.exe,0"
      WriteRegStr HKCU "${QUIZLAB_PDF_MENU_KEY}\command" "" '"$INSTDIR\Quizlab Reader.exe" "%1"'
    ${EndIf}
  ${EndIf}

  ; --- Chrome extension bridge ---
  ; The session bridge is a loopback HTTP server plus an unpacked extension
  ; the user loads from Settings. It uses no native messaging host, so the
  ; installer no longer registers a Chrome NativeMessagingHosts key. Old
  ; installs that still carry the key are cleaned up by customUnInstall.
!macroend

!macro customUnInstall
  ; --- Explorer context menu: remove the "QuizLab ile Aç" entry. ---
  ; Clear the preference first: a later fresh install is a new choice, not a
  ; resurrection of an old one. During an upgrade this runs after customInit
  ; captured the value, and customInstall writes it back.
  DeleteRegValue HKCU "${QUIZLAB_INTEGRATIONS_KEY}" "${QUIZLAB_PDF_MENU_PREF}"
  DeleteRegKey /ifempty HKCU "${QUIZLAB_INTEGRATIONS_KEY}"
  DeleteRegKey HKCU "${QUIZLAB_PDF_MENU_KEY}"
  ; --- Legacy IExplorerCommand COM extension (removed after v6.0.4). ---
  ; Installs up to v6.0.4 registered an in-proc COM shell extension under
  ; this CLSID to give the classic verb multi-select. It is no longer
  ; built or registered, so the key is deleted here purely to clean up
  ; existing machines: a leftover handler points at a DLL that is no
  ; longer shipped. New installs never create it.
  DeleteRegKey HKCU "Software\Classes\CLSID\{C7D9E4A1-5B2F-4C8D-9E1F-2A3B4C5D6E7F}"

  ; Remove the legacy Chrome Native Messaging host registration. The bridge
  ; no longer uses native messaging; this deletes keys written by older
  ; installers or older app versions.
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.quizlab.reader"

  ; The installer-owned manifest copy of older versions lives under $INSTDIR;
  ; this explicit delete covers custom install locations.
  Delete "$INSTDIR\resources\extensions\quizlab-session-extension\com.quizlab.reader.json"

  ; Intentionally NOT deleting %AppData%\Quizlab Reader (settings, bridge
  ; info, extension copy): uninstall must never destroy user data
  ; (deleteAppDataOnUninstall=false). Those files are inert without the
  ; registry key above and are re-used by a later reinstall.
!macroend

!macro customInstallMode
  ; Explicit per-user mode, matching perMachine=false + allowElevation=false.
  StrCpy $0 "currentUser"
!macroend
