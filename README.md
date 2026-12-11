# Quizlab Reader

<p align="center">
  A local-first desktop workspace for reading PDFs side by side with AI assistants.
</p>

<p align="center">
  <a href="README_TR.md">Türkçe</a>
  &nbsp;•&nbsp;
  <a href="https://github.com/ozymandias-get/quizlab/releases">Releases</a>
  &nbsp;•&nbsp;
  <a href=".github/CONTRIBUTING.md">Contributing</a>
  &nbsp;•&nbsp;
  <a href=".github/SECURITY.md">Security</a>
  &nbsp;•&nbsp;
  <a href="docs/ARCHITECTURE.md">Architecture</a>
  &nbsp;•&nbsp;
  <a href="docs/ROADMAP.md">Roadmap</a>
  <br>
  <img alt="Version" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fozymandias-get%2Fquizlab%2Fmaster%2Fpackage.json&query=%24.version&label=version&color=blue">
</p>

---

## Overview

Quizlab Reader puts a PDF workspace and a set of AI chat sites in one window. The
left panel is a multi-tab PDF reader; the right panel hosts tabbed AI sessions.
Each site runs in a main-process-owned `WebContentsView` with a persistent
Chromium partition, so logins survive restarts. Selected text, page text, page
images and cropped screenshots are collected in the **AI Draft** dock and sent
into the active AI tab through CDP or DOM automation.

It is built for people who read papers, lecture notes and textbooks and want to
ask an AI about them. The app bundles no analytics and does not upload your
documents: everything it writes stays in its own user-data folder. Network
traffic happens only where you point it — the AI sites you open, the model
providers you configure, the localhost cookie bridge and the GitHub Releases
lookup used by the update notifier.

![Quizlab Reader workspace with a PDF on the left and ChatGPT on the right](docs/screenshots/workspace.png)

## Features

### PDF workspace

- **Multiple tabs** — open several documents side by side, reorder tabs by
  dragging, and close them from the tab menu. Reading progress is remembered per
  file and restored on reopen.
- **Native viewer** — continuous scroll or page-by-page mode, page thumbnails,
  typed page jumps, zoom from 10% to 500%, `Ctrl`/`Cmd` + wheel zoom, and a pan
  tool (hold `Space` for temporary pan).
- **Search in the current page** — case-sensitive toggle and whole-word matching,
  with every match highlighted on the rendered page.
- **Selection actions** — select text to open a floating menu with **Send to AI**
  and **Add to Draft**, or right-click the page for **Add This Page's Text to
  AI**, **Send Page as Image to AI** and **Add Area Selection as Image to AI**.
- **Reading history** — the placeholder lists recent documents under Today, This
  week and Older, with progress, search, relink for moved files and removal.
- **Focus mode** — expand the PDF or the AI panel to the full window with `Esc`
  to return to the split view.
- **Drag and drop** — drop a PDF on the left panel to open it without a dialog.

![PDF toolbar with thumbnails and in-page search results](docs/screenshots/pdf-tools.png)

### AI Draft and sending

- **AI Draft dock** — queued text and image items are merged into a single
  outgoing message in the order they were added. The queue holds up to 20 items
  and supports previews, per-item removal with undo, and clear-all confirmation.
- **Quick presets** — Explain, Summarize, Quiz question, Flashcard, Terms,
  Mechanism, Clinical and Review. Labels and prompt text are editable in
  **Settings → Prompts**.
- **Saved prompts and extra notes** — attach a library prompt and an additional
  instruction to the same message.
- **Auto Send is off by default** — with it off, the button reads **Prepare for
  AI** and only writes the text/image into the site's composer. With it on, the
  app also submits the message. The toggle is global.
- **Safe retry semantics** — a send reports whether it was not started, partially
  applied, applied or uncertain. Draft items are only consumed after a confirmed
  apply, and partially sent items are locked against duplicate sends.

![AI Draft open with one text excerpt and one page image queued](docs/screenshots/ai-draft.png)

### Selection and page actions

| Text selection                                                                                        | Page context menu                                                                                            |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| ![Selected PDF text with Send to AI and Add to Draft actions](docs/screenshots/selection-actions.png) | ![PDF right-click menu with page text, page image and area image actions](docs/screenshots/page-actions.png) |

### AI workspace

- **AI Home** — search across platforms, recent work and pinned links; favorites;
  pinned projects; recent chats; and the full platform catalogue.
- **Tabbed sessions** — each AI site has a persistent tab and its own session.
  Reload, pin the current tab as a project, or open Settings from the tab strip.
- **Lifecycle controls** — keep 1–10 AI tabs warm (default 3) and put inactive
  tabs to sleep after 30 seconds to 10 minutes (default 10 minutes), with a
  per-platform **Never Sleep** list. Waking a tab keeps its URL and conversation.
- **Focus mode** — the AI panel can take the full window; the managed view is
  repositioned, not reloaded.
- **Custom platforms** — add any HTTPS chat site with its own persistent
  partition. Custom platforms keep their session inside the app and are not
  Chrome session-import targets.

![AI Home with favorites, a pinned project and the eight default platforms](docs/screenshots/ai-home.png)

### Chrome integration and selector automation

- **Per-site session import** — enable **Pull from Chrome** for a platform and the
  bundled Chrome extension hands that site's cookies (and its allowlisted
  localStorage keys) to a localhost bridge. With the switch off, the site asks
  for a sign-in inside the app. Turning the switch off clears that site's
  imported session.
- **Chrome profiles** — each Chrome profile pairs independently; one profile is
  selected as the import source, and packets from other profiles are refused.
- **Magic Picker** — pick the message input and send button in the Chrome
  extension's side panel instead of writing CSS selectors. The app validates and
  stores the pick; the extension labels the same tool **Magic Selector**.
- **Automatic discovery** — the extension can detect composer/send candidates
  read-only, and can learn from normal use for up to ten minutes. Nothing is
  written into the page and no test message is sent.
- **Self-healing selectors** — a recovered selector is staged, must pass
  confidence and flapping checks, and is promoted only after three consecutive
  successful real sends. The previous primary selector stays as a fallback.
- **Shared Google session** — Gemini, AI Studio and NotebookLM use one
  `persist:gemini_web_profile` partition and one settings row. Turning that row
  off signs all of them out.

### Appearance and system integration

- **Theme** — light, dark or system.
- **Panel layout** — PDF left/AI right, or the reverse.
- **Selection colour** — also tints the AI send button.
- **Languages** — English and Turkish, chosen on first run and changeable in
  **Settings → General**. Fifteen JSON bundles per language are flattened into
  one i18next namespace.
- **Storage** — measured cache usage, automatic cleanup and a warning at 80% of
  the 1 GB budget.
- **Update notifier** — checks the GitHub Releases API shortly after start and
  links to the release page. It never downloads or installs anything.
- **Windows integration** — an optional per-user "Open with QuizLab" entry for
  `.pdf` files. The default PDF handler is not changed.

### Focus mode

Either panel can take the full window without losing its state. The PDF keeps its
page, zoom and scroll position, and the AI view is repositioned rather than
reloaded.

![Focus mode with the PDF expanded to the full window](docs/screenshots/focus-mode.png)

## Settings

Settings has five tabs in three groups.

| General (appearance, layout, language)                                                                        | AI Lifecycle (warm tabs, sleep timeout)                                                                     |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| ![General tab with theme, panel layout, selection colour and language](docs/screenshots/settings-general.png) | ![AI Lifecycle tab with concurrent tab and sleep timeout controls](docs/screenshots/settings-lifecycle.png) |

| Prompts (quick commands and prompt library)                                                            | AI Platforms (enable, favourite, default, add custom)                                                           |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| ![Prompts tab with eight quick commands and the prompt library](docs/screenshots/settings-prompts.png) | ![AI Platforms tab with platform details and the active platform list](docs/screenshots/settings-platforms.png) |

| Selectors (per platform)                                                                                    | Session and Chrome integration                                                           |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ![Selectors panel with saved host, element health and submit mode](docs/screenshots/settings-selectors.png) | ![Session panel with the Pull from Chrome switch](docs/screenshots/settings-session.png) |

| About (version, updates, storage, diagnostics)                                                            |
| --------------------------------------------------------------------------------------------------------- |
| ![About tab with version, update check, storage and issue reporting](docs/screenshots/settings-about.png) |

## Supported AI platforms

Eight platforms are enabled out of the box:

| Platform     | URL                             | Notes                 |
| ------------ | ------------------------------- | --------------------- |
| ChatGPT      | `https://chatgpt.com`           |                       |
| Gemini       | `https://gemini.google.com/app` | Shared Google session |
| AI Studio    | `https://aistudio.google.com`   | Shared Google session |
| DeepSeek     | `https://chat.deepseek.com`     |                       |
| Qwen         | `https://chat.qwen.ai`          |                       |
| Claude       | `https://claude.ai`             |                       |
| Kimi         | `https://kimi.com`              |                       |
| M365 Copilot | `https://m365.cloud.microsoft`  |                       |

Forty-two more chat services ship disabled in the catalogue and can be enabled
from **AI Home → Show all platforms** or **Settings → AI Platforms**. They include
NotebookLM, Copilot, Grok, Perplexity, Mistral/Le Chat, Poe, You.com, Duck.ai,
HuggingChat, Manus, Meta AI, Pi, Character.AI, Replika, DeepAI, Andi, BLACKBOX AI,
GitHub Copilot, Venice, Lumo, Z.ai, MiniMax, Doubao, Tencent Yuanbao, ERNIE,
iFlytek Spark, StepFun, LongCat, Allen AI Playground, Monica, Merlin, Chatsonic,
Jasper Chat, TextCortex, HIX AI, Cohere Coral, MaxAI, Abacus ChatLLM, Genspark,
Felo, Scira and T3 Chat.

Catalogue entries make no provider-specific automation claim; they work through
the same selector and CDP pipeline and can be repaired with Magic Picker. Only
the eight defaults and the catalogue's own entries are session-import targets.
Custom platforms are not.

## Requirements

**To run the app**

- Windows 10/11 (x64) — the published installer is a per-user NSIS package. The
  Explorer right-click entry is Windows-only; the localhost Chrome cookie bridge
  runs wherever the app runs.
- macOS — `dmg` and `zip` targets are configured, but the release workflow does
  not build macOS; produce it locally with `npm run build:mac`.
- Linux — AppImage and `deb` are built in CI.
- A network connection is required for AI features. Nothing else is needed to
  read PDFs.

**To build from source**

- Node.js `24.15+` or `26+` — CI exercises both lines; the floor comes from the
  jsdom 31 `engines` range.
- npm — the lockfile is `package-lock.json` and CI uses `npm ci`.
- Git.
- Google Chrome, only if you want the session-bridge extension.
- A Google account, only if you use the Google services.

## Installation

Download the installer for your platform from
[Releases](https://github.com/ozymandias-get/quizlab/releases).

| Platform | Artifact                                                     |
| -------- | ------------------------------------------------------------ |
| Windows  | `QuizLab-Setup-<version>-x64.exe` — NSIS, per-user, no admin |
| Linux    | `.AppImage` (run directly) or `.deb` (install with `dpkg`)   |
| macOS    | Not built by CI — run `npm run build:mac` locally            |

The Windows installer is unsigned, so SmartScreen warns on first run. It installs
per user, never requests elevation, and leaves `%AppData%\Quizlab Reader` in place
on uninstall. The optional Explorer entry is registered per user under
`SystemFileAssociations\.pdf` and does not change the default PDF handler. See
[docs/windows-installer.md](docs/windows-installer.md) for the full install story.

## Chrome extension setup

The extension ships inside the app; there is no separate store listing.

1. Open **Settings → AI Platforms → Chrome Integration** and press **Install
   extension**. The app copies the bundled extension to a stable folder under its
   user-data directory and puts that path on the clipboard.
2. Open `chrome://extensions`, enable **Developer mode** and choose **Load
   unpacked**. Paste the copied path.
3. Press **Pair** in Quizlab and copy the pairing code. Open the extension side
   panel, paste the code and pair.
4. Sign in to the desired service in Chrome, then enable that platform's **Pull
   from Chrome** switch in Quizlab. The switch is separate from enabling the
   platform itself.
5. For a new service, grant the requested site domains in the extension panel
   before importing its session.

Development builds use a separate extension name, id, port range
(`52010-52020`), pairing secret and user-data folder. A development extension
cannot reach the installed app and vice versa. After an app update, press
**Install** again and reload the extension from `chrome://extensions`.

## Usage

1. Launch the app. On first run, choose English or Turkish.
2. Drop a PDF on the left panel or use **Select PDF File**. Each document opens in
   its own tab.
3. Open a platform from AI Home, or add one under **Settings → AI Platforms**.
   Sign in once; the session is remembered.
4. Select text in the PDF and choose **Send to AI** (send immediately) or **Add to
   Draft** (queue it). Right-click the page for page text, a page image or an area
   image.
5. Open **AI Draft**, review the queue, optionally pick a quick preset or saved
   prompt, add a note, then press **Prepare for AI**. Turn on **Auto-send** if you
   want the app to submit the message too.
6. If you need a different AI panel size, drag the divider, double-click it to
   reset to 50/50, or use **Focus PDF** / **Focus AI**.
7. If a site changes its layout, repair its input/button with Magic Picker in the
   Chrome extension. Until a working selector exists, the app refuses to type
   into the wrong element.

## Configuration

Almost everything is configured in the app. There is no config file to edit and
no `.env` loader: the Electron main process reads `process.env` directly, so set
variables in the shell that launches it. `.env.example` documents the full list;
the development-relevant ones are:

| Variable                        | Effect                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `APP_RENDERER_URL`              | Dev-server URL the main window loads (default `http://localhost:5173`)                                    |
| `APP_OPEN_DEVTOOLS=1`           | Open DevTools on startup                                                                                  |
| `QUIZLAB_PROFILE`               | Suffix for the user-data directory; any value other than `stable` also disables the single-instance lock  |
| `QUIZLAB_USER_DATA_DIR`         | Absolute path override for user data                                                                      |
| `QUIZLAB_DISABLE_GPU=1`         | Disable hardware acceleration                                                                             |
| `QUIZLAB_EXTENSION_BRIDGE_PORT` | Localhost port for the Chrome cookie bridge; release uses `51999-52009`, `npm run dev` uses `52010-52020` |

**Where data lives.** The app relocates its user-data directory before anything
else runs:

| Profile  | Directory                                                          |
| -------- | ------------------------------------------------------------------ |
| `stable` | `<appData>/Quizlab Reader` — `%AppData%\Quizlab Reader` on Windows |
| `dev`    | `<appData>/Quizlab Reader Dev` (unpackaged runs)                   |
| other    | `<appData>/Quizlab Reader <profile>`                               |
| override | `QUIZLAB_USER_DATA_DIR`                                            |

Inside it: `app_settings.json`, `ai_custom_selectors.json`,
`ai_custom_platforms.json`, `pdf-allowlist.json`, `site-sessions.json`,
`bridge-secret.json`, `bridge-profiles.json`, `bridge-environment.json`,
`Partitions/<name>/` Chromium data, `logs/`, and the installed extension folder.
There is no database.

## Tech stack

| Area             | Choice                                                                             |
| ---------------- | ---------------------------------------------------------------------------------- |
| Desktop runtime  | Electron 45                                                                        |
| UI               | React 19, no router (custom state-driven workspace)                                |
| Language         | TypeScript 6                                                                       |
| Build            | Vite 8 (renderer), `tsc` + esbuild (main/preload), electron-builder (packaging)    |
| PDF engine       | `pdfjs-dist@6.5.438` with QuizLab's own native viewer, worker `pdf.worker.min.mjs` |
| Styling          | Tailwind CSS 4 with HeroUI semantic tokens, plus a small number of CSS modules     |
| State            | Zustand 5 for cross-component state, TanStack React Query 5 for IPC-backed reads   |
| UI primitives    | HeroUI v3 (React Aria), Lucide icons                                               |
| Motion / effects | CSS transitions and keyframes, HeroUI built-ins, Inter Variable (Fontsource)       |
| Automation       | Chrome DevTools Protocol over `webContents.debugger`, plus injected DOM scripts    |
| i18n             | i18next + react-i18next                                                            |
| Tests            | Vitest 5 + Testing Library                                                         |
| Lint / format    | ESLint 10, Prettier, Stylelint, dependency-cruiser                                 |
| Security tooling | Electronegativity, Semgrep, `npm audit`                                            |
| Packaging        | electron-builder 26 — NSIS (Windows), dmg/zip (macOS), AppImage/deb (Linux)        |

## Architecture

```
Renderer (src/)
  React workspace: PDF panel, AI host placeholders, AI Draft, settings
  AiContentController: remote commands and generation-filtered state
  hooks + TanStack Query over window.electronAPI
         |  typed invoke (channel -> request/result types)
         v
Preload (electron/preload/)
  contextBridge: explicit allowlist — no generic invoke(channel, ...) passthrough
         |  ipcRenderer.invoke
         v
Main (electron/)
  typed ipcMain handlers; trusted-sender check on every contract handler
  feature modules: ai, ai-view, automation, native-messaging,
                   pdf, screenshot, settings, shell-open, toast-overlay,
                   web-session, window
  core: config store, CSP, logging, cache accounting, updater
         |
         +--> local-pdf:// protocol  -> local PDF files (allowlist, byte ranges)
         +--> AiWebContentsViewManager -> WebContentsView / provider partitions
         |                            remote commands and event bridge
         +--> remoteContentSecurity -> navigation, popups, TLS, clipboard
         +--> permissionPolicy      -> partition + registered origin permissions
         +--> GitHub Releases API   -> update notifier
```

The preload exposes 76 named methods over 68 channels (51 invoke, 17 event) and
never a generic channel passthrough. Shared contracts live in `shared/`: channel
names in `shared/constants/ipcChannels.ts` and the request/result map in
`shared/types/ipcContract.ts`.

Navigation is state, not routing: PDF tabs (Zustand) and AI tabs (`useState`
behind split contexts) are independent. AI sites are main-owned: the renderer
sends a source key, and main resolves the URL and partition from its registry.
Host ownership and content lifecycle are separate — unmounting a host only
releases geometry, while tab close, LRU eviction or sleep retires the view.

Sending prefers CDP: the app focuses and labels the composer, inserts text with
`Input.insertText`, and attaches images with `DOM.setFileInputFiles`. If CDP is
not applicable, a generated DOM script performs the same steps. A CDP timeout
quarantines that document so a fallback cannot type into a half-mutated page.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for layer boundaries, the import
rules enforced by dependency-cruiser, and the selector self-healing flow.

## Project structure

```
electron/            Main process
  app/               Entry point, window creation, session/CSP/security, IPC wiring
  core/              Config store, logging, cache, updater, typed IPC
  features/          Feature handlers (ai, ai-view, automation,
                     native-messaging, pdf, screenshot, settings, shell-open,
                     toast-overlay, web-session, window)
  preload/           contextBridge surface
  __tests__/         Main-process tests
shared/              Cross-process contracts: IPC channels, types, constants
src/                 Renderer
  app/               Shell, providers, app effects, AI Draft layer
  features/          ai, onboarding, pdf, screenshot, settings
  platform/electron/ Adapters between the app and window.electronAPI
  shared/            Shared UI, hooks, i18n, styles, stores, lib
  __tests__/         Renderer tests
config/              Vite, Vitest, tsconfig, dependency-cruiser, jscpd, Semgrep
extensions/          Chrome extension for the site session bridge
installer/           NSIS custom installer logic
scripts/             Dev, build and quality automation
security/            Accepted audit exceptions
docs/                Architecture, coding standard, terminology, roadmap, images
```

## Development

```bash
git clone https://github.com/ozymandias-get/quizlab.git
cd quizlab
npm install
npm run dev          # Vite dev server + Electron
```

`npm run dev` builds the main process, starts Vite on port 5173 (reusing it if
this app already serves it), then launches Electron. It filters known Chromium
noise from Electron's stderr and repairs a half-installed Electron runtime before
launching. Other entry points:

| Command                | What it does                                                       |
| ---------------------- | ------------------------------------------------------------------ |
| `npm run dev:web`      | Vite only; the renderer runs in a browser against a stubbed API    |
| `npm run dev:electron` | Backend build, then Electron against an already-running dev server |

Quality gates — all of these run in CI:

```bash
npm run typecheck               # tsc -b (app, node, node.test projects)
npm run lint                    # ESLint, zero warnings tolerated
npm run format:check            # Prettier
npm test                        # Vitest
npm run test:coverage           # Vitest with coverage thresholds
npm run ci:check-hygiene        # no tracked build output, no non-portable git paths
npm run ci:check-version        # version badge + tag ↔ package.json
npm run ci:check-declarations   # Node floor and dependency floors ↔ installed tree
npm run ci:check-extension-engine # committed selector engine matches its source
npm run check:audit             # production dependency advisories
npm run check:electron-security # Electronegativity on the Electron surface
```

The last six are blocking in CI. They are separate from lint, format, typecheck
and the analysis steps below.

Analysis tooling:

```bash
npm run analyze:architecture  # dependency-cruiser import rules + circular dependencies
npm run analyze:duplicates    # jscpd
npm run analyze:knip          # knip
npm run analyze:types         # type-coverage
npm run analyze:types:ci      # type-coverage with the CI threshold
npm run analyze:css           # stylelint
npm run analyze:file-sizes    # file size budget
npm run analyze:semgrep       # Semgrep (requires the semgrep CLI)
npm run analyze:security      # Semgrep + npm audit + Electronegativity
npm run analyze:all           # all above except analyze:css and analyze:file-sizes
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)
and are checked by commitlint in the Husky `commit-msg` hook. The `pre-commit`
hook runs `ci:check-hygiene` (blocking), then `ci:check-version`, file-size and
CSS checks (non-blocking), then lint-staged.

## Testing

Vitest 5 runs two projects configured in `vitest.config.mts`:

- **renderer** — `src/__tests__/` plus DOM-dependent `electron/__tests__/`
  suites (automation, ai-view, settings, toast-overlay, window) in `jsdom`.
- **main** — `electron/__tests__/app`, `/core`, `/preload` and the `/features`
  suites for ai, pdf, screenshot, web-session, native-messaging and shell-open in
  Node.

For the current file and test count run `npm test`; totals move with every
commit and are deliberately not restated here. Coverage thresholds are enforced
per scope — globally 50% lines (with separate statement, function and branch
floors), plus higher floors for `web-session`, `automation`, `core` and the PDF
feature. The full matrix is in
[docs/CODING_STANDARD.md](docs/CODING_STANDARD.md#14-test-kuralları).

## Build

```bash
npm run build         # renderer + main + preload into dist/
npm run build:web     # renderer only, for browser preview
npm run build:win     # then electron-builder --win  -> release/*.exe
npm run build:mac     # then electron-builder --mac  -> release/*.dmg, *.zip
npm run build:linux   # then electron-builder --linux -> release/*.AppImage, *.deb
```

Packaging output goes to `release/`. The asar contains `dist/**`, `LICENSE` and
the generated `package.json`; icons and the Chrome extension are shipped as extra
resources. The extension is also published as a standalone zip in releases.
Windows builds are unsigned by default; set `CSC_LINK` / `CSC_KEY_PASSWORD` (or
`WIN_CSC_LINK`) for a local signed build — see
[docs/windows-installer.md](docs/windows-installer.md). The release workflow does
not inject signing secrets today.

## CI/CD

`.github/workflows/build.yml` has four jobs and is release-only: it runs on `v*`
tags and manual `workflow_dispatch`, not on ordinary branch pushes or pull
requests.

1. **quality** (ubuntu-latest, Node 24) — repository hygiene, declaration, version
   and extension-engine consistency, ESLint, Prettier, CSS lint, typecheck,
   dependency-cruiser, knip, tests with coverage, type-coverage, duplicate and
   circular dependency detection, a full build, Semgrep, production dependency
   audit and Electronegativity. File-size checking is the only
   `continue-on-error` step.
2. **quality-node-26** (ubuntu-latest) — install, typecheck and tests on Node 26.
   `build` depends on it.
3. **build** (windows-latest and ubuntu-22.04) — produces the Windows and Linux
   installers and uploads them as artifacts.
4. **release** (ubuntu-latest, tags only) — downloads both artifact sets, adds
   `quizlab-session-extension.zip`, and creates a public, non-prerelease GitHub
   Release.

`ci:check-version` checks the `v*` tag against `package.json` and verifies the
dynamic version badge in both READMEs. Manual dispatch runs jobs 1–3 but creates
no release.

## Security and privacy

Verified properties of this build:

- **Isolated renderer** — `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`, `webSecurity: true` and `webviewTag: false`. Remote
  `WebContentsView` instances use the same secure preferences and no Node access.
- **Main-owned remote views** — the renderer sends a source key; main resolves the
  URL and partition from its registry. Typed IPC accepts bounded view ids, host
  tokens, bounds and commands, never partitions, preloads, WebContents ids or
  security preferences.
- **Remote content policy** — main-frame navigation requires HTTPS; popups are
  denied with validated external handoff; TLS certificate errors are rejected;
  `permissionPolicy` checks the partition and registered origin; clipboard guards
  preserve trusted paste while blocking programmatic access.
- **Narrow preload bridge** — 76 named methods over 68 channels, with no generic
  IPC passthrough. `getPathForFile` and `platform` read `webUtils`/`process`
  directly; event channels are wrapped with `on()`/`send()`.
- **Sender validation** — every handler on the shared IPC contract requires the
  main frame of the main window (WebContents identity, allowed main-frame URL,
  main-frame check). The toast overlay and the screen-share picker validate their
  own WebContents.
- **CDP containment** — automation is scoped to a view generation, document
  revision, URL and origin. A timeout quarantines the document so no fallback,
  mutation or submit starts against stale state. Upload files live under the
  app's temp folder and are cleaned on view/document change and after 24 hours.
- **No analytics** — no telemetry or crash-reporting SDK is bundled, and no user
  data is sent automatically. The only automatic outbound request is the GitHub
  Releases lookup. Crash reports go to `logs/`; rolling `quizlab-*.log` files are
  deleted after 7 days.
- **PDF delivery** — `local-pdf://` resolves opaque ids from an in-process
  registry, requires the file to be on the allowlist, validates the request
  origin, and serves byte ranges.
- **Strict CSP** — packaged builds inject a nonce-based policy into the main
  frame; development uses a nonce-less `unsafe-inline` policy. Both declare a
  `frame-src` allowlist.
- **Bridge authentication** — an exact extension origin, HMAC-SHA256 over the
  request body with the pairing secret in constant time, a 512 KB packet cap and
  a cookie-domain allowlist. Release and development use separate port ranges,
  extension ids, origins, pairing secrets and user-data directories.

What this does **not** give you: live AI session cookies are stored by Chromium in
its own partition store and are not encrypted by the application, and builds are
unsigned.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — process boundaries, IPC, PDF.js and AI
  session internals.
- [Coding standard](docs/CODING_STANDARD.md) — naming, imports, tests and quality
  gates.
- [Design system](DESIGN.md) — colour, typography, motion and component rules.
- [Terminology](docs/TERMINOLOGY.md) — English/Turkish vocabulary.
- [Windows installer](docs/windows-installer.md) — NSIS, signing and the Explorer
  entry.
- [Roadmap](docs/ROADMAP.md) — areas of active work.

## Contributing

See [CONTRIBUTING.md](.github/CONTRIBUTING.md) for setup, branch strategy, the
pull request checklist, and the coding rules in
[docs/CODING_STANDARD.md](docs/CODING_STANDARD.md).

## License

[MIT](LICENSE) © Quizlab Reader contributors.
