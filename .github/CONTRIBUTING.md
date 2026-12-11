# Contributing to Quizlab Reader

Thank you for your interest in contributing. This guide reflects the current repository layout and workflow.

## Table of Contents

- [Development Setup](#development-setup)
- [Branch Strategy](#branch-strategy)
- [Commit Message Guidelines](#commit-message-guidelines)
- [Pull Request Checklist](#pull-request-checklist)
- [Project Structure](#project-structure)
- [Import Boundaries](#import-boundaries)
- [Quality Commands](#quality-commands)
- [Dependency Updates](#dependency-updates)
- [Reporting Bugs](#reporting-bugs)
- [Feature Requests](#feature-requests)

---

## Development Setup

### Prerequisites

- **Node.js 24.15+ / 26+** (CI uses both 24 and 26 — the `engines` field mirrors
  jsdom 31's range, which is stricter than the ranges Vite and Vitest publish)
- **npm**
- **Git**
- **Google account** (optional, for the Google services: Gemini, AI Studio, NotebookLM, Google Drive)

### Initial Setup

```bash
# Fork the repository, then clone your fork
git clone https://github.com/YOUR_USERNAME/quizlab.git
cd quizlab

# Install dependencies
npm install

# Start development mode (Electron + Vite)
npm run dev
```

### Environment variables

The Electron main process reads `process.env` directly — there is no `.env`
loader, so exporting a `.env` file has no effect. Set variables in the shell
that launches the app instead. `.env.example` lists the full set with
defaults; the ones you are most likely to want:

| Variable                        | Effect                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `APP_RENDERER_URL`              | Dev-server URL the main window loads (default `http://localhost:5173`)                                            |
| `APP_OPEN_DEVTOOLS=1`           | Open DevTools on startup                                                                                          |
| `QUIZLAB_PROFILE`               | Suffix for the user-data directory; any value other than `stable` also lifts the single-instance lock             |
| `QUIZLAB_USER_DATA_DIR`         | Absolute path override for user data                                                                              |
| `QUIZLAB_DISABLE_GPU=1`         | Disable hardware acceleration                                                                                     |
| `QUIZLAB_EXTENSION_BRIDGE_PORT` | Localhost port for the Chrome cookie bridge; the release app uses `51999-52009`, `npm run dev` uses `52010-52020` |

On Windows PowerShell:

```powershell
$env:APP_OPEN_DEVTOOLS = '1'
npm run dev
```

---

## Branch Strategy

| Branch      | Purpose                      |
| ----------- | ---------------------------- |
| `master`    | Production-ready code        |
| `feature/*` | New features or enhancements |
| `bugfix/*`  | Bug fixes                    |
| `hotfix/*`  | Critical production fixes    |

### Workflow

1. Create a branch from `master`:

   ```bash
   git checkout master
   git pull origin master
   git checkout -b feature/your-feature-name
   ```

2. Make changes and commit.
3. Push to your fork and open a Pull Request to `master`.

---

## Commit Message Guidelines

We follow conventional commits:

```text
<type>(<scope>): <subject>

<body>

<footer>
```

### Types

| Type       | Description                               |
| ---------- | ----------------------------------------- |
| `feat`     | New feature                               |
| `fix`      | Bug fix                                   |
| `docs`     | Documentation changes                     |
| `style`    | Code style (formatting, semicolons, etc.) |
| `refactor` | Code refactoring                          |
| `perf`     | Performance improvements                  |
| `test`     | Adding or updating tests                  |
| `chore`    | Build process or auxiliary tool changes   |
| `ci`       | CI configuration and workflow changes     |
| `revert`   | Reverting a previous commit               |

---

## Pull Request Checklist

Before submitting your PR:

- [ ] Code follows project TypeScript and React conventions
- [ ] All checks pass: `npm run typecheck`, `npm run lint`, `npm run test`
- [ ] Documentation updated if behavior or structure changed
- [ ] Commit messages follow conventional format
- [ ] No unused imports or dead code
- [ ] PR description clearly explains the changes

---

## Project Structure

```
src/
  app/                         # App shell, providers, effects
  features/
    your-feature/
      ui/                      # Feature UI components
      hooks/                   # Feature hooks
      model/                   # Types, constants, domain logic
      api/                     # Optional feature API surface
      index.ts                 # Public feature entry point
  shared/                      # Renderer-shared UI, hooks, i18n, constants
  platform/                    # Electron bridge adapters

electron/features/             # Main-process feature handlers
shared/                        # Cross-process constants and types
```

---

## Import Boundaries

- Use feature public API imports (`@features/settings`) outside `src/features/**`
- Avoid deep imports like `@features/<feature>/ui/*` from non-feature layers
- Use `@shared/*` for renderer shared code and `@shared-core/*` for cross-process contracts
- Do not use `@src/*` (deprecated)

See [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) for the full boundary policy.

---

## Quality Commands

```bash
# TypeScript type checking
npm run typecheck

# ESLint (zero warnings required)
npm run lint

# Prettier check (what CI runs)
npm run format:check

# Run tests
npm run test

# Full build
npm run build

# Format code
npm run format

# Repository hygiene — tracked build output and portable git paths only
npm run ci:check-hygiene

# Version badge and tag ↔ package.json consistency
npm run ci:check-version

# Node floor and declared dependency floors ↔ the installed tree
npm run ci:check-declarations

# Production dependency advisories (high/critical)
npm run check:audit

# Electronegativity on the Electron surface (high/critical)
npm run check:electron-security

# The committed extension selector engine matches its source
npm run ci:check-extension-engine
```

The last six are blocking in CI. Do not leave them out of a local run.

Pre-commit hooks are set up via **Husky** and **lint-staged** — they run Prettier and ESLint automatically on staged files.

`npm run analyze:architecture` (dependency-cruiser) is the other gate worth
running before opening a PR: it enforces the import boundaries below. The full
set of CI gates is listed in
[.github/workflows/build.yml](workflows/build.yml).

---

## Dependency Updates

### Declared range floors are pinned to what is installed

Every direct dependency's range in `package.json` has its floor set to the
version actually on disk — `electron` is declared `^45.5.0` because 45.5.0 is
installed, not because it is the newest release. Two reasons:

- `npm ci` installs from the manifest and the lockfile together. A floor above
  the installed tree makes a fresh checkout resolve differently from the one
  you tested.
- A floor well below the tree means `package.json` no longer describes what
  runs. `npm outdated` shows the symptom days later, by which point nobody
  remembers which command moved it.

The trap is **`npm update`**. Unlike `npm install`, it rewrites only
`package-lock.json`, moving the tree forward inside the ranges already
declared. `package.json` is not touched, so the floor and the installed version
drift apart and nothing reports it. Use `npm install <pkg>@<version>` when you
mean to move a dependency.

```bash
# Every direct dependency's floor vs the installed version, and the Node floor
# in package.json engines.node vs README.md, README_TR.md, CONTRIBUTING.md and
# the CI node-version pins. Reports every problem it finds, then exits 1.
npm run ci:check-declarations
```

When it fails, the message names the file and both values. The Node floor is
declared once, in `package.json` `engines.node`, and everything else is checked
against it — so if the floor genuinely moved (it is set by a transitive
dependency, jsdom 31, and will move again when that package is bumped), change
`engines.node` first and let the gate tell you which documents need updating.

### Dependabot

[.github/dependabot.yml](dependabot.yml) opens dependency PRs weekly,
on Mondays at 06:00 Europe/Istanbul.

- **patch and minor arrive grouped**, as a single `chore(deps)` PR labelled
  `dependencies`. They are low-risk, and one reviewable diff beats a wall of
  single-package PRs.
- **majors arrive individually**, one PR per major dependency, deliberately not
  grouped. TypeScript is the live example: it is held at `^6.0.3` on purpose
  because `@typescript-eslint/parser` declares `typescript: ">=4.8.4 <6.1.0"` on
  every published channel, so a TS 7 PR stays red until typescript-eslint
  widens. Grouped with the rest, that one stuck PR would hold back every other
  major; ungrouped it blocks only itself.
- **`github-actions` is tracked too**, because `.github/workflows/build.yml`
  pins third-party actions by mutable tag (`actions/checkout@v7`, …). Untracked,
  those drift silently.
- `open-pull-requests-limit` is 15 rather than the default 10, since ungrouped
  majors accumulate as separate PRs and the limit is per-ecosystem.

Dependabot updates the declared range alongside the lockfile, so its PRs are
expected to keep the range-floor invariant above. When one fails
`ci:check-declarations` anyway, read the message before merging: it names the
package and both versions.

A dependency held below its registry `latest` on purpose should say so in
`.npmrc` next to it, with the measurements that justify the hold. TypeScript is
the only one today.

---

## Reporting Bugs

Open a [GitHub Issue](https://github.com/ozymandias-get/quizlab/issues/new) and include:

- Clear description of the bug
- Steps to reproduce
- Expected vs actual behavior
- Screenshots (if applicable)
- OS and app version

---

## Feature Requests

We welcome suggestions. Please:

- [Check existing issues](https://github.com/ozymandias-get/quizlab/issues) first
- Describe the use case clearly
- Explain why it would be valuable

---

## Community Guidelines

- Be respectful and constructive
- Welcome newcomers
- Focus on what is best for the community
- Show empathy towards others

---

## Questions

Open a [GitHub Discussion](https://github.com/ozymandias-get/quizlab/discussions) or comment on related issues.

---

Thank you for contributing to Quizlab Reader.
