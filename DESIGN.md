# QuizLab UI 2.0 — Design System

This document is the authority for the QuizLab interface. If a component needs a
visual decision that is not covered here, add it here first, then implement it in
the central theme. Do not solve it locally.

- **Library:** HeroUI v3 (`@heroui/react` + `@heroui/styles`, pinned `3.2.8`)
- **Styling:** Tailwind CSS v4 with HeroUI semantic tokens
- **Icons:** Lucide React
- **Animation:** HeroUI built-ins, CSS transitions and CSS keyframes only
- **Theme source of truth:** `src/shared/styles/modules/_theme.css`
- **App extensions (type scale, z-index, motion aliases):** `src/shared/styles/index.css`

---

## 1. Principles

1. **One design system.** HeroUI components and HeroUI semantic tokens. There is
   no second component library and no second theme layer.
2. **Content first.** QuizLab is a long-session desktop reader. Chrome is quiet,
   dense and stable; the document and the conversation are the loudest things on
   screen.
3. **One radius scale, one spacing rhythm, one shadow ladder.** No random pixel
   values, no per-screen inventions.
4. **Motion explains, it does not decorate.** Short, interruptible, reduced-motion
   aware. Nothing loops forever for decoration.
5. **Native views are special.** A `WebContentsView` composites above the DOM.
   Never assume a CSS transform, `clip-path`, blur or high `z-index` can move or
   cover it. Overlay coordination goes through the existing dialog registry and
   view manager.

Reference points: Linear, Raycast and Arc for density and calm; HeroUI for the
component language. Copy the qualities, not the layouts.

---

## 2. Color

Colors are HeroUI semantic variables declared once in `_theme.css`:

| Token                                  | Use                                             |
| -------------------------------------- | ----------------------------------------------- |
| `--background`                         | Window canvas                                   |
| `--surface`                            | Structural panels, cards, rail                  |
| `--surface-secondary`                  | Nested/secondary panel                          |
| `--surface-tertiary`                   | Raised control fill                             |
| `--overlay`                            | Popovers, menus, modals, toasts                 |
| `--foreground`                         | Primary text                                    |
| `--muted`                              | Secondary text, placeholders, idle icons        |
| `--default`                            | Neutral control fill (buttons, chips, rows)     |
| `--border` / `--separator`             | Hairlines                                       |
| `--accent`                             | Brand / primary action                          |
| `--focus`                              | Focus ring; follows the user's selection colour |
| `--success` / `--warning` / `--danger` | Status                                          |

Rules:

- Use utilities: `bg-surface`, `text-muted`, `border-border`, `bg-default`,
  `bg-accent`, `text-danger`. Never `zinc-*`, `white/x`, `black/x` for UI chrome.
- No gradients for surfaces. The only gradients allowed are functional fades
  (scroll edge masks) and the PDF page letterbox.
- No glass/blur stacks. One flat fill plus one hairline. Elevation is for
  floating layers only.
- Status is never colour-only: pair it with an icon or a label.

### Theme modes

`appearanceStore.themeMode` is `dark | light | system`, persisted and synced to
the main process. `dark` is the default so existing users see no change. The mode
is applied to `<html>` as `class="dark|light"` and `data-theme`.

---

## 3. Typography

Inter Variable. The app scale is intentionally compact:

| Token        | Size | Use                          |
| ------------ | ---- | ---------------------------- |
| `text-ql-10` | 11px | Micro labels, keyboard hints |
| `text-ql-11` | 12px | Captions, badges             |
| `text-ql-12` | 12px | Secondary UI text            |
| `text-ql-13` | 13px | Default control/body         |
| `text-ql-14` | 14px | Reading body                 |
| `text-ql-16` | 16px | Section/panel title          |
| `text-ql-20` | 20px | Dialog title                 |
| `text-ql-28` | 28px | Rare hero only               |

Tracking has four levels: `tracking-ql-tight`, `-normal`, `-label`, `-caps`.
Uppercase micro labels use `-label`. Do not invent new values.

Weights: 400 body, 500 controls, 600 headings/labels, 700 rare emphasis.
Avoid all-caps titles and website-sized headings.

---

## 4. Spacing, radius, sizing

- Base spacing: Tailwind's 4px scale. Panel padding: 16px (`p-4`). Dense rows:
  12px (`p-3`). Control gaps: 6–8px.
- Radius: `--radius: 0.5rem` (8px).
  - compact control → `rounded-md` (6px)
  - default control → `rounded-lg` (8px)
  - card/popover → `rounded-xl` (12px)
  - structural panel → `rounded-2xl` (16px)
  - circular action → `rounded-full`
- Control heights: xs 24px, sm 28px, default 34px, lg 36px, icon 32px.
  Buttons and fields share the defaults so adjacent edges align.
- Icon sizes: 14px inline, 16px toolbar, 18px nav, 20px hero. Lucide stroke is
  globally `1.75`.
- Minimum supported window: 900×600. Test Turkish and English long strings at
  that size.

---

## 5. Elevation

| Level | Token              | Use                             |
| ----- | ------------------ | ------------------------------- |
| 0     | none               | Panels, rows, tab strips        |
| 1     | `--surface-shadow` | Rail, floating dock             |
| 2     | `--overlay-shadow` | Menus, popovers, modals, toasts |

Never combine more than one shadow on a surface. Never use glow/coloured shadows.

---

## 6. Motion

Durations: `--duration-fast` 90ms, `--duration-normal` 150ms, `--duration-slow`
200ms, `--duration-slower` 260ms. Easing: `--ease-standard`
(`cubic-bezier(0.2, 0.8, 0.2, 1)`).

Approved animations:

- `animate-app-enter` — window fade on launch (opacity only; transforms would
  desync native view bounds)
- `animate-surface-in` — overlay/card mount (opacity + 4px offset)
- `animate-collapse-in` — accordion body reveal
- CSS transitions on `color`, `background-color`, `border-color`, `box-shadow`,
  `opacity`, `transform`

Rules:

- Never animate layout-triggering properties in a loop.
- Never animate `filter: blur()` on large surfaces.
- Never put a transform on an ancestor of a native view host placeholder.
- All CSS animations collapse under `prefers-reduced-motion` (global rule in
  `_animations.css`). JS-driven decisions must read
  `usePrefersReducedMotion()`.
- Exiting content unmounts immediately. If a flow depends on an exit callback,
  convert it to an explicit state change, not a CSS delay.

---

## 7. Components

### Use HeroUI first

Button, icon button, input, textarea, select, checkbox, switch, slider, tabs,
tooltip, popover, dropdown, modal, card, avatar, chip, spinner, progress,
skeleton, accordion/disclosure, separator, toast, form controls.

HeroUI owns: focus ring, disabled/pressed states, keyboard behaviour, ARIA
wiring, overlay placement, portalling.

### Allowed wrappers

Wrappers exist only where QuizLab needs behaviour HeroUI does not provide:

| Wrapper                        | Why                                                                   |
| ------------------------------ | --------------------------------------------------------------------- |
| `primitives/button.tsx`        | Maps historical variant/size names to HeroUI, pins desktop density    |
| `primitives/tooltip.tsx`       | Global dismissal for native-view pointer loss; keeps the compound API |
| `app/components/ui/dialog.tsx` | Native-view dialog registry + Electron focus rules                    |
| `app/components/ui/menu.tsx`   | Shared menu surface used by portalled context menus                   |
| `app/components/ui/dock.tsx`   | Vertical rail geometry tied to the resizer                            |

Everything else must call HeroUI directly.

### Settings

`SettingsSection` is a HeroUI `Card`. Rows use `SettingsRow`/`SettingsRowIcon`.
One card per concern; do not nest cards inside cards.

### PDF workspace

The PDF.js engine, canvas/text/annotation alignment, selection and zoom code are
out of scope for visual work. Only chrome (tabs, toolbar, placeholders, menus)
is themed. Do not add transforms, filters or `contain` to the viewer container.

---

## 8. Electron constraints

- Titlebar gutters use `.app-drag-gutter` / `.app-window-drag`; interactive
  children opt out with `-webkit-app-region: no-drag`.
- Windows caption reserve is `.window-controls-safe` (152px).
- Modal/popover layers must keep the existing `[data-escape-owned]` contract so
  the settings dialog does not close on the first Escape.
- Native view visibility is driven by the dialog registry
  (`useIsAnyDialogOpen`) and `isBehindFocusShell`/`isRevealInProgress` flags.
  Do not reimplement it in a visual component.
- Never raise a DOM `z-index` and expect it to cover a native view. Hide the
  native view instead.

---

## 9. Accessibility

- Every interactive element has an accessible name and a visible focus ring.
- Hover-only affordances must also appear on focus (`group-focus-visible`).
- Row-level click targets are avoided when the row contains nested buttons; use
  the switch/checkbox as the control.
- Reordering is available from the keyboard: explicit move up/down buttons, not
  drag-only.
- Colour contrast: body text ≥ 4.5:1, large text ≥ 3:1 in both themes.
- Respect `prefers-reduced-motion`; never remove focus behaviour with animations.

---

## 10. Adding a component

1. Check the HeroUI MCP (`list_components`, `get_component_docs`). Use the real
   v3 API, not v2/NextUI.
2. If HeroUI covers it, compose HeroUI directly at the call site.
3. If a wrapper is required, put it in `shared/ui/components/primitives/` and
   justify it in a comment.
4. Use semantic tokens only. Run `npm run typecheck`, `npm run lint`,
   `npm run analyze:css` and the related Vitest file.
5. Update this document if you introduced a new rule or token.
