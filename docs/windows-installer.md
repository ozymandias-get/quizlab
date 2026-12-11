# Windows Installer (QuizLab Reader)

This document describes the Windows install story: identity, install mode,
artifact naming, Chrome bridge packaging, and code-signing readiness.

## Identity lock (do not rename)

Existing installations are keyed off these values. Renaming any of them
makes Windows treat the next release as a _second_ application (duplicate
"Installed Apps" entries, orphaned shortcuts, stale registry keys).

| Field          | Value                                    | Source                         |
| -------------- | ---------------------------------------- | ------------------------------ |
| `appId`        | `com.quizlab.reader`                     | `package.json` → `build.appId` |
| `productName`  | `Quizlab Reader`                         | `package.json` → `build`       |
| executable     | `Quizlab Reader.exe`                     | `build.win.executableName`     |
| default folder | `%LocalAppData%\Programs\Quizlab Reader` | NSIS per-user default          |

Cosmetic casing fixes (e.g. `QuizLab.exe`) were deliberately **rejected**:
the upgrade cost for existing users outweighs the cosmetic gain.

## Install mode: per-user

- `nsis.perMachine: false`, `allowElevation: false`,
  `win.requestedExecutionLevel: asInvoker`.
- No UAC prompt. "Launch QuizLab" on the finish page starts the app in the
  normal user context (additionally enforced by electron-builder, which
  launches the app via `ExecShellAsUser`).
- Users may change the install folder
  (`allowToChangeInstallationDirectory: true`); Unicode paths are supported
  by the Unicode NSIS build electron-builder ships.

## Installer artifact

```
QuizLab-Setup-<version>-x64.exe   (NSIS, x64, per-user)
```

- Built with `npm run build:win` (renderer + backend + `electron-builder --win`).
- `latest.yml` next to the `.exe` is emitted by electron-builder; the app's
  in-app updater is a GitHub-Releases notifier (see
  `electron/core/updater.ts`) and does not consume it — the file is kept for
  CI/release-tooling compatibility.

## Shortcuts and Apps & Features

- Start Menu: `Quizlab Reader` (`createStartMenuShortcut`, `shortcutName`).
- Desktop: `Quizlab Reader` (`createDesktopShortcut: true`, existing UX kept).
- electron-builder keys shortcuts and the uninstall registry entry off the
  stable `appId`, so upgrades/reinstalls never duplicate them.
- "Installed Apps" shows product name, version and icon from the build
  metadata; no `Electron` / `electron-builder` strings are user-visible.

## Upgrade / reinstall / uninstall behavior

- **Same-version reinstall**: in-place overwrite, no duplicates.
- **Upgrade (vN → vN+1)**: in-place upgrade. If the app is running,
  electron-builder's assisted installer detects the lock and asks the user
  to close the app first — there is intentionally no silent process kill,
  so open work is never destroyed.
- **Downgrade**: not blocked by a custom version gate (custom gates are a
  reliability risk); installing an older build overwrites in place under the
  same registry identity, so no duplicate entries appear.
- **Uninstall**: removes binaries, installer-owned shortcuts and the
  installer registry entries. `deleteAppDataOnUninstall: false`, so
  `%AppData%\Quizlab Reader` (settings, caches, bridge info) is preserved.
  User documents are never touched.

## Chrome session bridge

The bridge is a loopback HTTP server (`127.0.0.1:51999–52009`) plus a Chrome
extension that ships inside the app and is installed from Settings → AI Platforms
→ Chrome Integration. It does **not** use Chrome Native Messaging:

- No `NativeMessagingHosts` registry key is written by the installer or by
  the app. Older installs that still carry the legacy
  `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.quizlab.reader` key
  have it removed on uninstall.
- The app bundles the extension as an extra resource and copies it to a stable
  folder under its user-data directory when **Install** is pressed in Settings
  → AI Platforms → Chrome Integration. The user loads that folder unpacked in
  `chrome://extensions`. CI also publishes the extension as a standalone zip
  artifact.
- The user pairs the extension by copying the code from Settings → AI Platforms
  → Chrome Integration and pasting it into the extension panel. The code is the
  HMAC secret; it is stored in the extension's `chrome.storage.local` and is
  never returned by the HTTP health endpoint or written into the extension
  package.
- The app keeps its own copy of the secret in
  `%AppData%\Quizlab Reader\bridge-secret.json`.

The allowed HTTP origin
(`chrome-extension://follalbajmbjmkejipfikekdiodbkggp`) is the id derived from
the extension key pinned in
`extensions/quizlab-session-extension/manifest.json`. The id is pinned in
`shared/constants/extensionRelease.ts` and checked against the manifest by the
extension contract test. If the extension key rotates, both must be updated.

## Explorer right-click menu ("QuizLab ile Aç")

The installer adds a per-user Explorer context-menu entry for `.pdf`
files — right-click → `QuizLab ile Aç` / `Open with QuizLab`. On
Windows 10 it appears directly; on Windows 11 it lives under
**"Show more options"** — that is the expected behavior for an
unpackaged (NSIS, no MSIX identity) app.

Registry verb (the only mechanism; always registered):

```
HKCU\Software\Classes\SystemFileAssociations\.pdf\shell\QuizlabReader
  (Default) = "<label>"
  Icon      = "$INSTDIR\Quizlab Reader.exe,0"
  command   = '"$INSTDIR\Quizlab Reader.exe" "%1"'
```

> Windows 11 top-level note: promoting this entry to the new (sade)
> top-level menu requires **package identity** (MSIX packaging or a
> Sparse Package with `windows.fileExplorerContextMenus`, see "Grant
> package identity to unpackaged apps"). That is not implemented, so
> "Show more options" is the correct/expected home. Do not "fix" this by
> duplicating verbs — one verb only.

Rules:

- **No default-handler hijacking.** Double-click still opens the user's
  previous PDF app. Only the extra right-click entry is added.
- **Per-user (HKCU), no UAC** — same install model as the rest of the
  installer.
- **Label follows the installer language**, and the app can relabel it
  later from Settings ("Onar / Dili Güncelle"), which writes the label
  from the current UI locale. Upgrades keep an existing label instead of
  resetting it.
- **Explicit opt-out survives upgrades.** The app writes
  `HKCU\Software\Quizlab Reader\Integrations\PdfContextMenu` (`1` enabled,
  `0` disabled) before it changes the verb, and verifies the value can be read
  back. The installer reads it in `customInit` (before the old uninstaller
  removes the verb) and skips recreating the entry when it is `0`. A fresh
  install still creates the entry by default. An install from before this
  preference existed is migrated from the verb itself: a label, command value,
  or the key itself means the verb exists and is treated as enabled (a missing
  label alone does not prove an opt-out); a completely absent verb on an
  existing install is treated as the user's opt-out. An explicitly readable
  `0`/`1` wins even if the coarse hive probe fails. If no usable preference can
  be read and the hive probe fails, the preference stays `unknown`; the
  installer does not invent a preference. A non-empty captured command is used
  only as evidence that a verb existed: recovery recreates the known
  `"$INSTDIR\Quizlab Reader.exe" "%1"` shape with the current install directory
  and current icon. The captured command is never restored verbatim, because a
  non-empty value does not prove it is a valid QuizLab command or that it points
  at the current install. If the command was empty/unreadable, the unknown
  branch does not recreate the verb; the old uninstaller may already have
  removed it. Uninstall clears both the verb and the preference.
- **Preference-first writes.** Both the runtime manager and the installer
  record the intended preference before changing the verb. A failed label,
  icon, command or delete step is reported as a failure and leaves the
  preference pointing at the user's last explicit choice; the next run can
  repair or finish the cleanup instead of silently reversing that choice.
- **Legacy COM cleanup is best-effort.** The v6.0.4 CLSID is inert and is not
  part of the user-visible menu. A failure to delete it does not turn a
  successful menu removal into a failed operation the off switch cannot retry;
  the next install/uninstall retries it. The main verb removal, the `0`
  preference and the disabled status remain authoritative.
- **Multi-select** starts one process per selected file (Explorer
  behavior for a plain verb). Each instance forwards its path to the
  running window via `second-instance`, so every selected PDF still
  opens in its own tab — see "Shell → app flow" below.
- **Shell → app flow:** Explorer launches
  `"Quizlab Reader.exe" "%1"`. The main process parses `process.argv`
  (`parseShellPdfPaths`), forwards each path to the running window via
  `second-instance` (or queues it when the window isn't ready yet), and
  the renderer opens every PDF in a new tab (`openPdfInTab`) — the
  split-screen / AI panel is untouched.
- **Runtime manager:** `electron/features/shell-open/shellIntegrationManager.ts`
  (status / install / remove) and the Settings → About row. It only
  writes and deletes the verb key above.
- **Status is validated, not just detected.** The manager reads the registry
  command and accepts only the exact `"<exe>" "%1"` shape QuizLab writes. It
  requires the executable to match the running app and exist. A registration
  pointing at an old install, missing/unquoted `%1`, extra arguments, broken
  quotes, malformed values, or an unreadable key is reported as
  `repair`/`unknown` instead of "installed". Exit code 1 from `reg.exe` is not
  treated as "missing" on its own: the parent listing (walking up one ancestor
  at a time only when that listing is unreadable) must confirm the key is
  absent; an unreadable branch and an unprovable branch are `error`. An
  unpackaged DEV build is read-only and never rewrites the production entry.
- **Upgrade** rewrites the keys idempotently (no duplicate entries).
  **Uninstall** deletes the `QuizlabReader` verb key and the preference.
- Out of scope on purpose: no default `.pdf` association, no custom URL
  protocol, no COM shell extension.

### Removed: `IExplorerCommand` COM extension (≤ v6.0.4)

Up to v6.0.4 the build also compiled `shell-ext/` (a Rust
`IExplorerCommand` in-proc DLL) and registered it under
`HKCU\...\CLSID\{C7D9E4A1-5B2F-4C8D-9E1F-2A3B4C5D6E7F}` as the verb's
`ExplorerCommandHandler`. It was removed because:

- it did **not** achieve its goal — an `ExplorerCommandHandler` alone
  does not promote the entry to the Windows 11 top-level menu (package
  identity is required, see the note above);
- its only remaining benefit was starting a single process for a
  multi-selection, which the plain verb already achieves functionally
  through `second-instance`;
- it forced a Rust toolchain on every Windows build.

The PDF-only filter and the localized title are both covered by the
plain verb (it lives under `SystemFileAssociations\.pdf`, and Settings
writes the label from the current locale).

The CLSID is **not** reused. Both the installer (`customUnInstall`) and
the runtime `removeShellIntegration()` still delete that key so
machines upgraded from ≤ v6.0.4 do not keep a live handler pointing at a
DLL that is no longer shipped.

## Package contents

- `files: ["dist/**/*", "LICENSE"]` — the built app and its licence go into
  `app.asar`; electron-builder also generates the package manifest inside it.
- `extraResources`: `resources/icon.{ico,png}` (window/taskbar icon resolved
  from `<resources>/resources/` at runtime) and
  `extensions/quizlab-session-extension` → `extension`. The extension is also
  published as its own release artifact.

## Code signing readiness

Local/CI builds are **unsigned** (`signExecutable: false`,
`forceCodeSigning: false`) so nothing breaks without a certificate.
No SmartScreen/Defender bypasses exist or will be added — the correct fix
for SmartScreen reputation is a real certificate, not a hack.

To ship signed production builds, no config change is needed — provide secrets:

| Secret / variable             | Purpose                               |
| ----------------------------- | ------------------------------------- |
| `CSC_LINK`                    | pfx/.p12 certificate (path or base64) |
| `CSC_KEY_PASSWORD`            | certificate password                  |
| `CSC_LINK` alt `WIN_CSC_LINK` | Windows-only cert override            |

electron-builder picks these up automatically (`win.signtoolOptions` only
if a custom timestamp/digest is ever required). The release workflow does **not**
export signing secrets today; add them to the Windows `Build and Package` job of
`.github/workflows/build.yml` before expecting a signed release. Unsigned local
builds keep working. EV-cert USB tokens need a different CI approach
(token-local signing host) and are out of scope until a certificate is procured.

## Verification checklist (per release)

1. `npm run typecheck && npm run lint && npm run test`
2. `npm run build:win` → `release/QuizLab-Setup-<version>-x64.exe`
3. Confirm NSIS (`Nullsoft` magic), filename, size, SHA-256.
4. Clean install → launch → Start Menu/Desktop shortcuts → Installed Apps →
   uninstall → reinstall.
