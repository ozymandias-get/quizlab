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

| Token                                  | Use                                                            |
| -------------------------------------- | -------------------------------------------------------------- |
| `--background`                         | Window canvas                                                  |
| `--surface`                            | Structural panels, cards, rail                                 |
| `--surface-secondary`                  | Nested/secondary panel, active list row                        |
| `--surface-tertiary`                   | Raised control fill                                            |
| `--overlay`                            | Menus, popovers, modals, toasts, tooltips                      |
| `--foreground`                         | Primary text                                                   |
| `--muted`                              | Secondary text, placeholders, idle icons                       |
| `--default`                            | Neutral control fill (buttons, chips, rows)                    |
| `--default-hover`                      | Hover/pressed for a `--default` surface                        |
| `--border` / `--separator`             | Hairlines                                                      |
| `--accent`                             | Brand / primary action                                         |
| `--focus`                              | Focus ring; selection colour blended 40% toward `--foreground` |
| `--success` / `--warning` / `--danger` | Status fills and icons                                         |
| `--*-soft` / `--*-soft-foreground`     | Tinted status panels; text on a soft tint                      |

### Surface matrix

Every visual layer has exactly one fill owner. Do not stack a second background
on top of an existing surface to "lift" it.

| Layer                                      | Fill                              | Edge / elevation         |
| ------------------------------------------ | --------------------------------- | ------------------------ |
| Window canvas                              | `bg-background`                   | none                     |
| Workspace / panel / rail                   | `bg-surface`                      | `border-border`, level 1 |
| Nested panel, active list row              | `bg-surface-secondary`            | `border-border`          |
| Raised control, chip, row                  | `bg-default`                      | `border-border`          |
| Hover / pressed on a neutral row or button | `bg-default-hover`                | no extra shadow          |
| Selected / active segment                  | `bg-segment` or `bg-default-soft` | `border-accent/35`       |
| Field (input, textarea, select)            | `bg-field`                        | `border-field-border`    |
| Menu, popover, dropdown, tooltip           | `bg-overlay`                      | `border-border`, level 2 |
| Modal, dialog, confirm dialog              | `bg-overlay`                      | `border-border`, level 2 |
| Toast                                      | `bg-overlay`                      | `border-border`, level 2 |

A false "depth" cue is a bug: a modal is not a `bg-surface` panel, and a row
inside a card is not a third card. Use `bg-default` for rows and `bg-overlay`
for anything portalled. Large cards and rows follow the hover table in
§7 "Surface ownership"; small controls own the `default` fill.

Status text on a `bg-*-soft` tint uses the matching `text-*-soft-foreground`
token; the full status hue is a fill colour and is too light for small text in
the light theme. `--success` light and `--warning` light were lowered so an icon
also clears the 3:1 non-text floor.

### Obsidian Dark palette

The dark theme is deliberately deeper than HeroUI's default dark theme. It is a
near-black canvas with neutral graphite surfaces, not a washed grey stack:

| Token                 | Hex       | OKLCH                  | Note                                   |
| --------------------- | --------- | ---------------------- | -------------------------------------- |
| `--background`        | `#060608` | `0.1234 0.0055 285.56` | Window canvas                          |
| `--surface`           | `#0C0C0E` | `0.1553 0.0042 285.9`  | Panels, cards, rail                    |
| `--surface-secondary` | `#141416` | `0.1921 0.004 286.02`  | Nested panel                           |
| `--surface-tertiary`  | `#1C1C20` | `0.2282 0.0077 285.78` | Raised row / active tab                |
| `--overlay`           | `#18181C` | `0.2108 0.0078 285.71` | Menus, popovers, modals, toasts        |
| `--foreground`        | `#F4F4F5` | `0.9674 0.0013 286.38` | Primary text                           |
| `--muted`             | `#A1A1AA` | `0.7118 0.0129 286.07` | Secondary text                         |
| `--border`            | `#2A2A30` | `0.2875 0.0109 285.7`  | Hairline (reference #242428 too faint) |
| `--separator`         | `#1C1C20` | `0.2282 0.0077 285.78` | Quiet divider                          |
| `--field-background`  | `#111114` | `0.179 0.0061 285.77`  | Inputs                                 |
| `--field-border`      | `#303038` | `0.3124 0.0142 285.55` | Input hairline                         |
| `--default`           | `#232328` | `0.2582 0.0093 285.73` | Neutral control fill                   |
| `--default-hover`     | `#2C2C33` | `0.296 0.0126 285.61`  | Hover / pressed                        |
| `--segment`           | `#2E2E35` | `0.304 0.0125 285.63`  | Active segment/tab fill                |

Why three values differ from the initial reference:

- `--default` and `--default-hover` must sit **above** `--overlay`. HeroUI paints
  menu and listbox hover with `bg-default`; making it equal to the overlay made
  every hover invisible.
- `--border` (#242428) and `--field-border` (#28282E) measured 1.26:1 and 1.29:1
  against their own fill. The one-step lift keeps hairlines thin but visible on
  OLED/low-brightness displays.

Measured contrast (WCAG, dark): foreground on background 18.4:1, foreground on
surface 17.8:1, muted on background 7.9:1, muted on surface 7.6:1, muted on
overlay 6.9:1, accent foreground on accent 6.6:1, danger foreground on danger
5.8:1. All body/secondary text passes 4.5:1.

Measured contrast (WCAG, light): foreground on background 15.9:1, muted on
background 5.5:1, accent foreground on accent 5.0:1, danger foreground on danger
5.0:1, success foreground on success 5.1:1, `text-success` on canvas 4.7:1,
`text-accent` on canvas 4.8:1. The focus ring measures 4.0:1 on the light canvas
and 13.1:1 on the dark canvas (3:1 required). `--warning` is a fill/icon colour:
an icon is 3.5:1 on the light canvas and dark text on the fill is 4.9:1; small
warning text uses `--warning-soft-foreground`.

Rules:

- Use utilities: `bg-surface`, `text-muted`, `border-border`, `bg-default`,
  `bg-accent`, `text-danger`. Never `zinc-*`, `white/x`, `black/x` for UI chrome.
- No gradients for surfaces. The only gradients allowed are functional fades
  (scroll edge masks) and the PDF page letterbox.
- No glass/blur stacks. One flat fill plus one hairline. Elevation is for
  floating layers only.
- Status is never colour-only: pair it with an icon or a label.
- Status UI uses `success`/`warning`/`danger`/`accent` and their soft variants.
  Do not write `emerald-*`, `amber-*`, `sky-*`, `rose-*` for status chrome.
- Fixed colours are allowed only where the colour is data, not theme: the PDF
  page and its highlight/annotation/search layers, the screenshot overlay tool,
  the user's selection colour, storage/cache data-visualisation series, AI
  provider brand marks, and the native Electron window chrome mapping.

### Theme modes

`appearanceStore.themeMode` is `dark | light | system`, persisted and synced to
the main process. `dark` is the default so existing users see no change. The mode
is applied to `<html>` as `class="dark|light"` and `data-theme`.

`--focus` derives from the user's selection colour but is mixed 40% toward
`--foreground`. This keeps the chosen hue while moving the ring away from the
canvas in both modes: the default `#EAB308` used to measure 1.8:1 on the light
canvas and now measures 4.2:1. The selection highlight itself
(`--selection-color-*`) is not altered.

### CSS cascade contract

`src/shared/styles/index.css` imports, in this order:

1. `tailwindcss` and `@heroui/styles` (HeroUI declares `theme, base, components,
utilities`),
2. app modules assigned to `layer(base)` or `layer(components)`.

| Layer        | Owner                                                                 |
| ------------ | --------------------------------------------------------------------- |
| `theme`      | HeroUI token defaults and `@theme`/`@theme inline` mappings           |
| `base`       | Resets, `_theme.css` colour/radius/shadow overrides, element defaults |
| `components` | HeroUI component CSS, then QuizLab structural modules                 |
| `utilities`  | Tailwind utilities; they must always beat component styling           |

Never import a module unlayered. An unlayered rule beats _every_ layer, which
silently disables utilities such as `motion-reduce:animate-none` and lets app
chrome override HeroUI focus/disabled/pressed states. Animation classes live in
`components`, not `utilities`, so a caller's `animate-none` can still win.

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
- Radius: one scale from `--radius: 0.5rem`. HeroUI derives `rounded-sm/md/lg/
xl/2xl` from it in rem, so the rendered values scale with the root font size
  (15px by default: ~3.75/5.6/7.5/11.25/15px; the px values below are the
  16px-root equivalents). Do not replace the rem scale with per-component px.
  Pick by category, not by taste:
  - compact control, badge, icon tile → `rounded-md` (6px)
  - default button, list row → `rounded-lg` (8px)
  - HeroUI field → `rounded-field` (8px); never a literal radius on an `Input`
  - menu, popover, card, toast → `rounded-xl` (12px)
  - modal, structural panel, section card → `rounded-2xl` (16px)
  - pill/circle (dock, tab, status dot, avatar) → `rounded-full`
  - Arbitrary values such as `rounded-[5px]` are not allowed; geometric
    exceptions (`rounded-[inherit]`) need a comment.
- Control heights: xs 24px, sm 28px, default 34px, lg 36px, icon 32px.
  Buttons and fields share the defaults so adjacent edges align. Menu rows use
  `min-h-8` (32px); the toolbar is 48px with 32px controls.
- Icon sizes: 14px inline, 16px toolbar, 18px nav, 20px hero. Lucide stroke is
  globally `1.75`.
- Minimum supported window: 1000×600 (`APP_CONFIG.WINDOW.MIN_*`). Test Turkish
  and English long strings at that size.
- Root font size: 15px, stepping to 14/13/12px below 1280/1024/768px. HeroUI
  control heights and radii are rem-based, so they follow that scale. Do not
  change it without measuring the controls; CSS px are already DPI-independent,
  so Windows 125%/150% scaling does not change these layout values.

---

## 5. Elevation

| Level | Token              | Use                                                  |
| ----- | ------------------ | ---------------------------------------------------- |
| 0     | none               | Panels, rows, tab strips, inline chat cards          |
| 1     | `--surface-shadow` | Rail, floating dock, panel chrome, icon tiles        |
| 2     | `--overlay-shadow` | Menus, popovers, dropdowns, modals, toasts, tooltips |

Never combine more than one shadow on a surface. Never use glow or coloured
shadows. Tailwind's `shadow-xs`/`sm`/`2xs` are not part of this ladder; a surface
uses the level-1 token, an overlay uses level 2.

---

## 6. Motion

Durations: `--duration-fast` 90ms, `--duration-normal` 150ms, `--duration-slow`
200ms, `--duration-slower` 260ms, `--duration-deliberate` 360ms. Easing:
`--ease-standard` (`cubic-bezier(0.2, 0.8, 0.2, 1)`). CSS consumers use the
`motion-fast`/`-normal`/`-slow`/`-slower`/`-deliberate` utilities instead of
`duration-*` literals, and `ease-standard` instead of `ease-[var(--ease-standard)]`
or a bare `ease-out` when the transition is QuizLab's own.

JavaScript-driven presentation (WAAPI) cannot read CSS variables, so
`src/shared/lib/motion.ts` mirrors these same values as `DURATION` and
`EASING`. It is a mirror, not a second scale: update both together. Functional
waits (focus defers, toast lifetimes) stay in `timingConstants.ts` and are not
animation durations.

Approved animations:

- `animate-app-enter` — window fade on launch (opacity only; transforms would
  desync native view bounds)
- `animate-surface-in` — overlay/card mount (opacity + 4px offset)
- CSS transitions on `color`, `background-color`, `border-color`, `box-shadow`,
  `opacity`, `transform`

Rules:

- **HeroUI owns standard disclosures.** Any expand/collapse, accordion,
  disclosure, popover, dropdown, select, tooltip or modal surface that HeroUI
  provides uses HeroUI's own height/opacity/indicator transition. Do not rebuild
  it with `grid-template-rows`, `max-height`, measured heights, a second opacity
  keyframe or a manual chevron rotation. `Accordion`, `Disclosure`,
  `DisclosureGroup` and their panels are the only disclosure primitives; the old
  `CollapsiblePanel` adapter has been removed.
- HeroUI panels keep their content mounted and set `hidden="until-found"` when
  collapsed. Do not unmount the body just to "close" it: form state, focus
  restore targets and DOM contracts rely on it staying addressable. Never add a
  second enter animation (`animate-surface-in`, `BlurFade`, a CSS transition) to
  the same surface HeroUI is already animating.
- A content-only region with an external trigger (a toolbar button that shows a
  form) renders a bare HeroUI `Disclosure` with no `Disclosure.Trigger`; HeroUI
  still owns the panel transition.
- Custom CSS/WAAPI animation is allowed only where HeroUI has no equivalent:
  window launch (`animate-app-enter`), the PDF page transition, the AI draft
  dock, focus mode and the Dialog's immediate native-view teardown.
- Never animate layout-triggering properties in a loop.
- Never animate `filter: blur()` on large surfaces.
- Never put a transform on an ancestor of a native view host placeholder.
- All CSS animations collapse under `prefers-reduced-motion` (global rule in
  `_animations.css`): duration, iteration count, delay and scroll behaviour.
  HeroUI's own components also ship `motion-reduce:transition-none`. A
  decorative stagger must not survive as a late start. Functional JavaScript
  timers (tooltip delay, toast lifetime) are unaffected.
- A continuous pulse is reserved for work in progress (`isStreaming`,
  `isPending`). An idle active/selected state uses a static semantic colour.
  A decorative progress bar that cannot tell the truth under reduced motion is
  hidden instead of finishing instantly.
- A flow must not wait for an animation before doing its real work: unmount,
  focus restore and native-view visibility change immediately, and transitions
  only decorate that state change.
- Exiting content unmounts immediately. If a flow depends on an exit callback,
  convert it to an explicit state change, not a CSS delay.

---

## 7. Components

### Use HeroUI first

Button, icon button, input, textarea, select, checkbox, switch, slider, tabs,
tooltip, popover, dropdown, modal, card, avatar, chip, spinner, progress,
skeleton, accordion/disclosure, separator, toast, form controls.

The same rule applies to the newer v3 surfaces:

- **Colour:** `ColorPicker`, `ColorArea`, `ColorSlider`, `ColorField`,
  `ColorSwatchPicker`. The persisted value stays a lowercase `#rrggbb`
  string; conversion happens only at the HeroUI boundary.
- **Search:** `SearchField` + `SearchField.Group/Input/SearchIcon/ClearButton`.
  Do not measure the trailing controls or write `padding-right` by hand; the
  group lays the suffix out.
- **Grouped fields:** `InputGroup.Prefix/Suffix/Input` (inside `TextField`
  when field semantics such as description/error are needed).
- **Toolbars and toggles:** `Toolbar`, `ToggleButton`, `ToggleButtonGroup`,
  `ButtonGroup`, `Separator`. Use `ToggleButton` only for a real on/off
  state; one-shot actions stay `Button`.
- **Scroll edges:** `ScrollShadow` for every long scroll surface. No local
  scroll listeners, overflow state or gradient overlays.
- **Notifications:** HeroUI `Toast.Provider`/`ToastQueue`. The store remains
  the public API; the queue owns timers, stacking, pause-on-hover/focus and
  enter/exit animation. Toasts are mirrored into a transparent native
  `WebContentsView` (`electron/features/toast-overlay`) so they composite above
  managed AI/Drive views. The mirror owns no store or timer. The in-DOM stack
  stays mounted as the queue/timer owner but is `visibility:hidden` while the
  native mirror is active, so only the visible overlay is announced and tabbed.
  The native view takes presentation ownership only after the overlay's React
  tree sends an explicit readiness signal; `did-finish-load` alone is not
  readiness.
- **Progress and loading:** `ProgressBar` for completion, `Meter` for a
  capacity measurement, `Spinner` for indeterminate work, `Skeleton` only
  for a real async placeholder.

HeroUI owns: focus ring, disabled/pressed states, keyboard behaviour, ARIA
wiring, overlay placement, portalling, timers and enter/exit transitions.

### Allowed wrappers

Wrappers exist only where QuizLab needs behaviour HeroUI does not provide:

| Wrapper                                                                    | Why                                                                                                      |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `primitives/button.tsx`                                                    | Maps historical variant/size names to HeroUI, pins desktop density                                       |
| `primitives/tooltip.tsx`                                                   | Global dismissal for native-view pointer loss; keeps the compound API                                    |
| `app/components/ui/dialog.tsx`                                             | Native-view dialog registry + Electron focus rules; unmounts on close (see §8)                           |
| `app/components/ui/menu.tsx`                                               | Shared menu surface used by portalled context menus                                                      |
| `app/components/ui/dock.tsx`                                               | Vertical rail geometry tied to the resizer                                                               |
| `app/components/ui/magic-card.tsx`                                         | Plain token-driven card surface; HeroUI Card's slot padding would change existing row geometry           |
| `app/components/ui/blur-fade.tsx`                                          | Mount reveal + stagger. Historical name; there is no blur or Motion                                      |
| `app/components/Toast/ToastContainer.tsx`                                  | Store ↔ `ToastQueue` bridge. HeroUI owns the queue, timers, stack and animation                          |
| `primitives/ToolbarButton.tsx`                                             | Density + tooltip. Renders `ToggleButton` only when a real `isActive` contract exists                    |
| `app/components/ui/{input,textarea,switch,avatar,separator,kbd,label}.tsx` | Map historical prop names and the compact desktop density onto HeroUI; no interaction logic of their own |

Everything else must call HeroUI directly.

`app/components/ui/badge.tsx` is the one remaining atom wrapper: a token-only
label pinned to the 16/20/24px heights the compact chrome uses. HeroUI `Chip`
sizes would grow those rows, so it stays a styling wrapper rather than a second
component system.

### Kept custom implementations

These are deliberate, not missed migrations:

- **`app/components/ui/dialog.tsx` / `confirm-dialog`.** The native-view
  registry releases on close; HeroUI Modal's exit transition would keep DOM
  above a native `WebContentsView` that is already visible again. See
  §8.
- **`app/components/ui/menu.tsx` and inline selectors.** They own
  `data-escape-owned` layer semantics, roving focus and destructive confirm
  flows used by Electron focus handoff.
- **PDF and AI browser tab strips.** Drag-and-drop, close/pin/context menus,
  sleeping/streaming state and native `WebContentsView` ownership are not a
  Tabs contract. `Tabs` is used for ordinary content/option panels only.
- **`PdfPageNav`.** Click-to-edit, commit-on-blur, revert notice and
  ArrowUp/ArrowDown stepping are a stricter contract than `NumberField`;
  no other numeric input needs NumberField today.
- **`ModelSelector`.** A dense inline searchable model picker inside the send
  composer. Its active-descendant keyboard model and trigger geometry are
  preserved; data sections still use HeroUI `Select`.
- **PDF thumbnail rail cell and recent-file row.** The thumbnail cell is a
  virtualised grid cell that hosts a PDF.js canvas; the recent row is a composite
  activation surface with sibling resume/relink/delete buttons, a Delete
  shortcut and the single MagicCard hover owner. Neither needs HeroUI press or
  disabled state, and wrapping them would add a second hover/focus layer inside
  a surface that already has one.
- **`ErrorBoundary`.** It renders after the React tree has failed; importing the
  component library into its fallback risks failing twice. It keeps its isolated
  stylesheet.
- **Toast inline link.** `ToastItem` renders detected URLs as `role="link"`
  buttons that call `openExternal`; a real anchor would navigate the renderer
  inside Electron.
- **Text-selection toolbar buttons.** `PdfSelectionMenu` items are `role="menuitem"`
  controls inside a `MenuSurface` with its own `data-escape-owned` + roving-focus
  contract, so they stay native buttons.

### Interaction contracts

#### Surface ownership

Every card, row or other interactive surface has exactly **one** hover owner.
A nested wrapper (MagicCard inside a row, ListItemCard inside MagicCard, a
HeroUI Card around a clickable body) stays `bg-transparent`; it may own its
focus ring but never a second background. Two fills fighting produce either a
washed-out card (`bg-default` on top of `surface-secondary`) or a transition
that visibly restarts at the edge.

| Surface                                          | Rest                           | Hover                                                                      | Active / selected                                                              |
| ------------------------------------------------ | ------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Large card (MagicCard)                           | `bg-surface` + `border-border` | `bg-surface-secondary` + `border-border-secondary`                         | persistent ring or `bg-default` on the inner state layer                       |
| Large list row / disclosure header               | transparent on the panel       | `bg-surface-secondary`                                                     | `bg-default` (or `default-hover` only when the row already rests on `default`) |
| Small control (Button, IconButton, toolbar, tab) | HeroUI variant                 | HeroUI hover (`default`/`default-hover`) or the control's own surface step | HeroUI pressed/selected                                                        |
| Menu / ListBox item                              | HeroUI                         | HeroUI `default` fill on hover/focus                                       | HeroUI selected                                                                |
| Destructive action                               | muted                          | danger background + danger text on its **own** hover/focus only            | —                                                                              |
| Disabled / invalid                               | muted or status tint           | none                                                                       | error tint survives; no generic hover overrides it                             |

Rules:

- `bg-default` is the **small-control** fill. Do not use it as the hover of a
  large card or row; in Obsidian Dark it is two steps above `surface`.
- Hover is transient, selected/active is persistent. An unselected row must
  never look like the selected row on hover: idle hover is
  `surface-secondary`, selected stays `bg-default`.
- Hover must not change geometry: no scale, translate, border-width or padding
  change on a card or row. Dock glyph magnification is the documented
  exception.
- Animate only `background-color`, `border-color`, `color` and `opacity` with
  `motion-normal ease-standard`. Never `transition-all`.
- HeroUI owns its own button, menu, select and popover transitions; do not
  re-time or repaint them with manual hover classes unless the manual class is
  replacing a fixed colour with a semantic token.
- Icon actions inside a card rest secondary, gain `group-hover`/`group-focus-within`
  emphasis (colour or opacity only) and use danger only on their own hover.

#### Contracts

- **Buttons.** `onClick` is forwarded to HeroUI, whose React Aria press pipeline
  already covers pointer, Enter/Space and assistive activation exactly once.
  Never add a second DOM `click` listener, synthesise React events, or replace a
  caller's `onPress`. React Aria forwards only labelling ARIA props, so the
  wrapper mirrors state props (`aria-expanded`, `aria-busy`, `aria-current`, …)
  onto the node and removes them when the prop disappears. A negative
  `tabIndex` maps to React Aria's `excludeFromTabOrder`, which keeps the library
  as the owner of the attribute; the wrapper never strips a `tabindex` React
  Aria produced. Handlers that need the native event use the real DOM props
  (`onContextMenu`, `onPointerDown`), not the click event.
- **Tooltips.** The trigger renders HeroUI's `Tooltip.Trigger` with `render`, so
  React Aria registers the anchor and the hover/focus handlers while the DOM
  node stays the real button (no wrapper div, no nested interactive element).
  Both trigger branches (`asChild` and the bare span) merge React Aria's anchor
  ref with the caller's ref. The wrapper keeps the global dismissal net for
  native-view pointer loss.
- **Reorderable lists.** Pointer drag uses the shared `useGridDragReorder`
  (`src/shared/hooks`) with a keyboard alternative (Move up/down buttons or the
  hook's `moveItem`). Both paths write the same persisted order. Do not make
  drag the only way to reorder.
- **Portalled popups inside dialogs.** Mark the popup content with
  `data-escape-owned` and keep focus inside it: that is the contract that lets
  the first Escape close the popup and the second close the dialog, and lets the
  popup own Tab while it is focused.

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
- The native window surface follows the renderer theme through the narrow
  `set-window-theme` IPC channel: background colour plus the Windows caption
  glyph colour (`WINDOW_CHROME` in `electron/app/window/windows.ts`). The
  renderer sends it at bootstrap and on every theme change. Do **not** change
  `nativeTheme.themeSource`: that would override `prefers-color-scheme` inside
  the external AI sites.
- Modal/popover layers must keep the existing `[data-escape-owned]` contract so
  the settings dialog does not close on the first Escape.
- A focused portalled popup owns Tab while it is open; the dialog trap resumes
  when focus returns to the panel.
- Native view visibility is driven by the dialog registry
  (`useIsAnyDialogOpen`) and the `isRevealInProgress` flag. Do not reimplement
  it in a visual component.
- Never raise a DOM `z-index` and expect it to cover a native view. Hide the
  native view instead, or use the native toast overlay when hiding would
  interrupt the page (notifications must not remove the AI site, its focus or
  its session).
- The toast overlay is sized to the measured stack and hidden when empty, so its
  transparent padding/gaps do not leave a strip of the AI page unclickable. It is
  raised again after every managed-view attach; never assume a later-added
  native view stays underneath it. A `WebContentsView` captures the mouse across
  its whole rectangle; transparent pixels are not click-through. The rectangle
  is therefore the visible toast stack plus only the 4px needed for the close
  button and shadow; the 8px gaps between expanded cards still intercept clicks.
  A separate native view per card would remove even those gaps and is not worth
  the extra renderers.
- An AI-tab-strip popup may release only the AI views (`useNativeViewOcclusion`
  with scope `ai`); the PDF tab overflow releases only the PDF/Drive pane
  (`scope 'pdf'`); a full-window layer such as the screenshot crop surface
  releases every managed view. The Google Drive pane must not blank for an AI
  tab menu, and the AI pane must not blank for a PDF tab menu.
- The overlay's hover and keyboard focus are combined into one pause signal
  (`hovered || focused`). Moving focus between its close/action/link controls,
  or leaving with the pointer while focus remains, must not restart the queue.
- Overlay lifecycle is instance-scoped: readiness, load failures, resize and the
  exit-hide timer all verify they still belong to the current overlay, and a
  crash/destroy sends `interaction:false`, `ready:false` and the DOM fallback
  signal before the native view is removed.
- Keyboard focus cannot move naturally between the main renderer and the
  overlay's separate `WebContents`. The overlay is click-focusable and its toast
  controls work inside that document; there is no new global hotkey and no
  hidden main-DOM clone left in the Tab order.
- A readiness wait has one fixed 2000 ms deadline from the moment it starts.
  Theme, language and toast-count updates do not restart it. If the overlay
  fails (load, crash or deadline), the DOM stack owns presentation; one later
  new toast may rebuild the native overlay once, after which the DOM fallback is
  permanent for that renderer session. Never loop on renderer creation.
- **AI Draft with Drive.** While a Drive tab is active, the PDF viewer's draft
  slot is in the document but not laid out (`display:none`). `AiDraftLayer`
  therefore chooses a slot by visible layout, not registry presence. Drive
  registers a dedicated footer slot that is height 0 until the composer is
  portaled into it; the host above it is `flex-1`, so the existing
  `ResizeObserver` path shrinks and restores the native Drive bounds without
  recreating or reloading its `WebContents`. The same composer instance moves
  between the Drive footer and the PDF slot, preserving draft state.
- **Custom Dialog is the documented HeroUI Modal exception.** `Dialog`
  (`app/components/ui/dialog.tsx`) renders its own surface and unmounts on
  close. That instant unmount is a native-view contract, not an animation
  preference: `useDialogBehavior` releases the dialog registry as soon as
  `isOpen` becomes false, which is what makes the `WebContentsView` panels
  visible again in the same frame. A HeroUI `Modal` exit transition would keep
  the DOM on screen after the registry released it, so a native panel could
  paint over the closing overlay (CSS `z-index` cannot cover a native view).
  Do not migrate it until the registry release, view visibility and the exit
  animation are coordinated together and verified in a real Electron window.
  See also `src/shared/hooks/useDialogBehavior` and the overlay registry.
- **Menus keep their own ownership.** `MenuSurface`-based menus (PDF context
  menu, tab overflow, draft overflow, inline selectors) carry bespoke keyboard
  navigation, `data-escape-owned` semantics and confirm flows that native
  Electron focus handoff depends on. They are not wrapped in a HeroUI Dropdown;
  where they appear, the surface is a dialog/tab list rather than a plain menu.
  Do not add a second mount animation to the same `MenuSurface`.

---

## 9. Accessibility

- Every interactive element has an accessible name and a visible focus ring.
- Hover-only affordances must also appear on focus (`group-focus-visible`).
- Row-level click targets are avoided when the row contains nested buttons; use
  the switch/checkbox as the control.
- Reordering is available from the keyboard: explicit move up/down buttons, not
  drag-only.
- Colour contrast: body text ≥ 4.5:1, large text ≥ 3:1, control boundaries and
  focus indicators ≥ 3:1 in both themes. Decorative hairlines (`--border`,
  `--field-border`) are intentionally quieter; they are not the only cue that a
  control exists.
- Focus: use HeroUI's ring (`focus-visible:ring-2 ring-focus`) or the global
  fallback for native elements. Never remove an outline without supplying a
  visible replacement, never reduce a focus ring's opacity, and never animate
  ring width/offset (no layout shift).
- Large surfaces (cards, panels, modals) do not use the small-control hover fill
  (`--default-hover`). They step the border or move to `--surface-secondary`;
  reserve `--default-hover` for buttons, rows and chips.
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
