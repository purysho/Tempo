# Tempo

**Less clock-watching. More teaching.**

Tempo is a calm classroom timer and lesson sequencer for teachers. Run a quick 5-minute timer, or teach from a timed sequence of lesson stages with a private teacher screen and a read-only projector that the class can see. It works offline, needs no account, and keeps every lesson, setting and run history **on your own computer**.

- Web app (installable PWA): https://purysho.github.io/Tempo/
- Source: https://github.com/purysho/Tempo
- Version: 1.0.0 · MIT licence · English (UK) and Simplified Chinese

![Tempo hero: Less clock-watching. More teaching.](marketing/hero.png)

## Download Tempo

> **Release status: pending.** The download buttons below point at the fixed asset names of the `v1.0.0` GitHub Release. They only work once the **Desktop release** workflow has run on the `v1.0.0` tag and published that release. Until then they are marked *pending* and installers must be built with the workflow — no installer has been published by the author of this repository yet.

| Platform | Download | Notes |
| --- | --- | --- |
| Windows 10/11 (x64) | [![Windows installer — pending](https://img.shields.io/badge/Windows%20installer-pending-%230067c0)][win] | One-click NSIS installer: `Tempo-Windows-x64-Setup.exe` |
| macOS 12+ (Apple silicon) | [![macOS arm64 — pending](https://img.shields.io/badge/macOS%20arm64-pending-%232f2f2f?logo=apple&logoColor=white)][mac-arm] | Disk image: `Tempo-macOS-arm64.dmg` |
| macOS 12+ (Intel) | [![macOS x64 — pending](https://img.shields.io/badge/macOS%20x64-pending-%232f2f2f?logo=apple&logoColor=white)][mac-x64] | Disk image: `Tempo-macOS-x64.dmg` |
| Linux (x64, portable) | [![Linux AppImage — pending](https://img.shields.io/badge/Linux%20AppImage-pending-%23fcc624?logo=linux&logoColor=black)][appimage] | `Tempo-Linux-x64.AppImage` — make executable and run |
| Linux Debian/Ubuntu (x64) | [![Linux .deb — pending](https://img.shields.io/badge/Linux%20.deb-pending-%23a80030?logo=debian&logoColor=white)][deb] | `Tempo-Linux-x64.deb` — install with your package manager |
| Checksums | [![SHA256SUMS — pending](https://img.shields.io/badge/SHA256SUMS-pending-%234B6072)][sums] | `SHA256SUMS.txt` for all five installers |

[win]: https://github.com/purysho/Tempo/releases/latest/download/Tempo-Windows-x64-Setup.exe
[mac-arm]: https://github.com/purysho/Tempo/releases/latest/download/Tempo-macOS-arm64.dmg
[mac-x64]: https://github.com/purysho/Tempo/releases/latest/download/Tempo-macOS-x64.dmg
[appimage]: https://github.com/purysho/Tempo/releases/latest/download/Tempo-Linux-x64.AppImage
[deb]: https://github.com/purysho/Tempo/releases/latest/download/Tempo-Linux-x64.deb
[sums]: https://github.com/purysho/Tempo/releases/latest/download/SHA256SUMS.txt

When a release is verified, change each badge's text and colour from `pending` to the platform download colour (Windows `#0067c0`, macOS `#2f2f2f`, AppImage `#fcc624`, Debian `#a80030`). **Release first, buttons second**: never mark a button live before the tag Release exists.

### First-run notes for unsigned installers

The installers are built on native GitHub-hosted runners and are **not code-signed** (no paid Apple Developer ID or Windows EV certificate is configured).

- **Windows:** if SmartScreen appears, choose **More info → Run anyway**.
- **macOS:** open the DMG, drag Tempo into Applications, then right-click **Open** the first time. If macOS still refuses, run `xattr -dr com.apple.quarantine /Applications/Tempo.app`.
- **Linux AppImage:** `chmod +x Tempo-Linux-x64.AppImage && ./Tempo-Linux-x64.AppImage`.
- **Linux .deb:** `sudo apt install ./Tempo-Linux-x64.deb` (or `sudo dpkg -i` then `sudo apt -f install`).
- Verify any download against `SHA256SUMS.txt`: `sha256sum -c SHA256SUMS.txt` on Linux/Windows (Git Bash), `shasum -a 256 -c SHA256SUMS.txt` on macOS.

### Web app (no install)

Open https://purysho.github.io/Tempo/ in Chrome, Edge, Firefox or Safari. In Chrome/Edge use the install icon in the address bar to add Tempo as a desktop or phone app; the service worker keeps the shell available offline. Lessons and history stay in that browser's IndexedDB on the device. Use **Settings → Backup** to move data between devices.

## What Tempo does

### Quick timers
- Presets for 30 seconds, 1, 2, 3, 5, 10 and 15 minutes, plus any custom length from 1 second to 120 minutes.
- Countdown (default) or count-up with an optional target cue. Count-up runs up to 24 hours.
- `+30 s`, `+1 min`, `−30 s`, start, pause/resume, reset (asks first while a run is active) and end.

### Lesson sequences
- Build 1–40 timed stages (1 second to 2 hours each, 12 hours in total) with a title, instructions for the class, a **private teacher note** and a stage kind (warm-up, instruction, individual, pair, group, review, transition, custom).
- Reorder stages by drag handle or with the accessible move up/down buttons; duplicate, delete and duplicate whole lessons as templates.
- Two editable demo lessons: **Oral English · 40-minute lesson** (6 stages, exactly 40 minutes) and **Revision · 15-minute session** (4 stages, 15 minutes). Reset demos at any time without touching your own lessons.
- Every run works from an immutable snapshot, so editing a lesson later never changes a run in progress. **Apply to current stage** changes only the running stage and asks for confirmation first.

### Run controls
- Start, pause/resume, next, skip, finish early, previous (fresh attempt), restart stage, end lesson and undo of the last structural action **while paused** (undo never rewinds real time and keeps the full attempt audit).
- **Manual advance is the default.** Optional auto-advance fires once when a stage expires, only while the app is visible, active and (if used) connected to the projector. It never advances the final stage, never cascades, and never fires after sleep, reload, hidden tabs or a projector disconnect.
- When the stage expires, the teacher screen and projector show a calm, neutral **Time's up** state and wait.

### Timing you can trust
- A pure reducer with anchor-based arithmetic on the monotonic clock; wall-clock changes never speed up or slow a timer.
- Expiry is idempotent. A gap of more than 5 seconds (sleep, suspension, hidden tab, clock jump) is treated as an interruption: Tempo rolls back to the last trustworthy checkpoint, shows an **Interrupted** banner and waits for **Resume**.
- Checkpoints are saved at least once per second. Reloading restores the run **paused**, never running.
- One active run at a time, with revision conflict checks so a stale tab cannot overwrite newer progress.

### Private teacher screen and read-only projector
- **Open projector** opens a second window (`?projector=1`) designed for a 16:9 display: huge clock, stage title, class instructions, stage progress, stage number, optional next-stage title and a neutral time's-up state.
- The teacher controls what appears (timer, instructions, next title, high contrast, text size) independently.
- **Private notes never leave the teacher screen.** They are not in the projector snapshot schema, never in the URL, never in DOM, messages or exports. A strict allowlist rejects any snapshot with unknown fields.
- The projector is read-only: it sends receipts only, uses a same-origin `BroadcastChannel` with a random session token, and warns **Connection lost** after 3 seconds without a heartbeat. A disconnected or unavailable projector disables auto-advance.

### Sound, themes, language and accessibility
- Audio cues are **off by default**. All sounds are synthesised with the Web Audio API after a user gesture (no audio files, no network), with volume, mute and a **Test sound** button. A visual cue always accompanies sound. Reduced-motion preferences are respected.
- Light, dark and high-contrast themes; a text-size slider and a projector text-size control; preview warnings when a title or instructions are likely to be clipped.
- Designed to WCAG 2.2 AA: semantic landmarks, visible focus, 44 px touch targets, keyboard shortcuts that are ignored while typing or in dialogs, screen-reader announcements for expiry, and no colour-only status.
- Shortcuts: **Space** start/pause, **N** next (asks for confirmation while running), **F** fullscreen on the projector, **Esc** closes dialogs/exits fullscreen. All shortcuts are ignored inside text fields and when focus is in a repeated control.
- Full English (en-GB) and Simplified Chinese (zh-Hans) interface, demo lessons, validation messages, time units and accessibility labels. System fonts only; no web fonts or third-party scripts.

### Data you own
- **Backup:** export a versioned JSON backup (template library + optional run history; 5 MB limit) or copy a single lesson as template JSON.
- **Restore:** import shows a preview first. **Merge** keeps existing lessons and remaps incoming IDs; **Replace** asks for confirmation and first downloads a safety backup of current lessons. Malformed files, unknown versions, oversized files, invalid durations, duplicate IDs and broken demo references are rejected with a plain-language explanation.
- **Print:** a clean schedule for any lesson, with private notes deliberately left out.
- **History:** run summaries are kept only if you choose to keep them (limit 100), and can be exported as spreadsheet-safe CSV (formula characters are neutralised).
- **Clear all data** requires confirmation.

## Privacy in one paragraph

Tempo has no accounts, no analytics, no ads, no telemetry, no error reporting and no server. Nothing is uploaded anywhere. Lessons, settings, run history and local preferences are stored in this browser's IndexedDB / `localStorage` (or the desktop app's local profile). The Electron desktop app blocks all network requests from the app window and refuses every permission request. See [docs/privacy.md](docs/privacy.md).

## Run it locally

Requires Node.js 22 or newer.

```bash
npm ci
npm run dev              # Vite dev server
npm run build            # production web build for /Tempo/ in dist/
npm run serve:dist       # serve dist/ at http://127.0.0.1:4173/Tempo/
npm run typecheck
npm run lint
npm test                 # unit, storage, import/export, projector, locale and artifact-contract tests
npx playwright install chromium
npm run test:e2e         # Playwright against the production build at /Tempo/
npm run generate:assets  # regenerate icons, favicon and marketing/hero.png
npm run build:desktop    # desktop renderer build (relative base for file://)
npm run dist:win         # Tempo-Windows-x64-Setup.exe (on Windows)
npm run dist:mac         # Tempo-macOS-arm64.dmg / Tempo-macOS-x64.dmg (on macOS)
npm run dist:linux       # Tempo-Linux-x64.AppImage + .deb (on Linux)
npm run zip:source       # allowlisted Tempo-source.zip
```

Desktop apps load `dist/index.html` from inside the packaged app; there is no dev server URL, no remote content and no service worker in the desktop build.

## Project layout

```
src/
  domain/      pure domain: types, template validation, timing, reducer, independent validator, demos, export/import
  clock/       monotonic/wall clock adapter and discontinuity detector
  projector/   BroadcastChannel protocol, host, read-only ProjectorView
  storage/     backend interface, IndexedDB backend, repository
  audio/       synthesised Web Audio cues
  i18n/        en-GB and zh-Hans dictionaries and formatters
  ui/          Home, RunView, Editor, HistoryView, SettingsView, dial, modal
  App.tsx      engine wiring, shortcuts, persistence, import/export, projector host
electron/      Electron main process (sandboxed, offline, smoke-test mode)
scripts/       static server, asset generator, screenshot capture, source zipper
tests/         Vitest unit tests and Playwright end-to-end tests
docs/          architecture, testing, release, privacy, accessibility, shipping playbook, handoff
marketing/     hero image and launch copy
.github/workflows/  ci.yml, pages.yml, desktop-release.yml
```

## Documentation

- [Architecture](docs/architecture.md)
- [Testing](docs/testing.md)
- [Release process](docs/release.md)
- [Privacy](docs/privacy.md)
- [Accessibility](docs/accessibility.md)
- [Shipping playbook](docs/SHIPPING-PLAYBOOK.md)
- [Handoff](HANDOFF.md)
- [Changelog](CHANGELOG.md)
- [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Licence

MIT © 2026 Oliver Mclennan (Purysho). See [LICENSE](LICENSE).
