# Accessibility

Tempo aims to meet **WCAG 2.2 level AA** for a classroom tool used by teachers under time pressure, sometimes on a projector or phone. This document records the design commitments and how to check them. It is an honest engineering target, not a claim of formal certification; a manual audit with assistive technology is still recommended before wide public-sector deployment.

## Design commitments

### Perceivable
- **Contrast:** the light theme uses ink `#182C3B` on off-white `#F7F5EF` (about 13.9:1), teal `#187D78` on white text in buttons and status pills (about 5.0:1 for large/bold text; primary buttons use bold 0.98–1.1 rem labels), soft ink `#4B6072` on off-white for secondary text (about 5.9:1), amber accents always paired with dark ink `#5B3C05`/`#182C3B`. Dark theme pairs `#F3EFE4` on `#0F1C26`. The **High contrast** theme uses white/yellow `#FFD400` on black with no shadows and solid borders, and the projector has its own high-contrast mode.
- **Status is never colour-only:** status pills carry words (Ready, Running, Paused, Expired, Complete, Interrupted); time's-up is announced in text on the teacher screen and on the projector; private notes are labelled as private.
- **Sound is optional:** audio is off by default, synthesised locally, and always paired with a visual cue. A volume slider, mute toggle and Test sound button are in Settings, with a sound toggle on the run screen.
- **Text size:** Settings offers an interface scale and the projector offers independent text scaling. Layouts wrap text rather than clipping; the editor shows preview warnings when a title, instructions or note is long.
- **Reduced motion:** `prefers-reduced-motion: reduce` removes animations and transitions, including pulse cues on time's-up banners.
- **Zoom and reflow:** layouts are responsive from 320 px phones up to projectors; no horizontal scrolling for core tasks at 320 px width and 400% zoom, except wide tables which scroll inside their own container.

### Operable
- **Keyboard:** every action is reachable and operable by keyboard. Visible focus ring (`box-shadow` double ring) on all interactive elements. A skip link jumps to main content.
- **Shortcuts:** `Space` start/pause, `N` next (asks to confirm while running), `F` fullscreen on the projector, `Esc` closes dialogs and exits fullscreen. Shortcuts are ignored while focus is in inputs, textareas, selects, contenteditable areas, or while a dialog is open. Shortcuts that would conflict with focused buttons, links, checkboxes or radio inputs are ignored so Space/Enter keep their native meaning.
- **Touch targets:** buttons, chips, tabs, nav items, checkboxes rows and stage controls are at least 44 × 44 px.
- **Reordering:** every stage has Move up and Move down buttons in addition to drag-and-drop, so reordering never depends on a pointer gesture.
- **No timing traps:** expiry never forces a transition; automatic advance is opt-in, once, and always waits after the final stage. Dialogs can be cancelled with `Esc`.
- **Errors:** form errors are listed in an alert region and linked to the fields; destructive actions (reset while active, delete, clear all, replace import, end lesson, next while running, previous) ask for confirmation with clear labels.

### Understandable
- Consistent navigation labels, `lang` attribute set to `en-GB` or `zh-Hans` with full translation of messages, demo content, time units and accessibility labels.
- Plain-language validation and import errors that say what is wrong and what to do.
- The same term is used for the same action across the interface (Start, Pause, Resume, Next, Skip, Finish early, End lesson, Start again, Close projector).

### Robust
- Semantic landmarks: header, navigation, main, footer; headings in order; lists for stage lists and history.
- Dialogs use `role="dialog"`, `aria-modal="true"`, labelled titles, focus moved into the dialog and restored on close, and a focus trap.
- The projector clock has `role="timer"` and an accessible label; decorative dial graphics are `aria-hidden`.
- The teacher's status changes (interrupted, storage conflict, projector disconnected) are announced with alert/status regions; time's-up moves focus to the announcement without scrolling.
- The projector is read-only by design; it exposes no buttons or editable controls.

## Themes

| Theme | Intended use | Key colours |
| --- | --- | --- |
| Light | Default daytime classroom | ink `#182C3B`, off-white `#F7F5EF`, teal `#187D78`, amber `#E9B44C` |
| Dark | Dim rooms, evening planning | `#F3EFE4` on `#0F1C26`, teal `#2FB3AB` |
| High contrast | Low vision, bright projectors | white and `#FFD400` on black |

## How to check (manual checklist)

1. Tab through each screen: focus is always visible, order is logical, no keyboard trap; `Esc` closes the open dialog and returns focus.
2. In the editor, type in a text field and press `Space` and `N`: characters appear, shortcuts do not fire.
3. On the run screen with a timer running, press `Space`: it pauses; press `N`: a confirmation appears.
4. Set the interface to 200% zoom / large text scale at 1280 px and at 390 px: no clipped labels or controls; Chinese and English both wrap cleanly.
5. Run with OS "reduce motion" on: no pulsing banners or animated dials.
6. With sound enabled, confirm a visual cue accompanies every sound and that mute silences it.
7. Open the projector: check it shows no private note text, that "Connection lost" appears within ~3 s of closing the teacher window, and that `F` toggles fullscreen.
8. Use a screen reader (VoiceOver, NVDA or Narrator) to start, pause and expire a quick timer: status and time's-up are announced.

## Known limitations

- No formal third-party WCAG audit or VPAT has been produced yet.
- The drag handle for reordering is not itself keyboard-operable; keyboard and screen-reader users use the Move up/Move down buttons.
- Visual screenshot capture (`npm run capture:screenshots`) requires Chromium and should be run locally or in CI after visual changes; screenshots in `docs/screenshots/` are produced from the real production build only when that command has been run.
