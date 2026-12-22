# Changelog

All notable changes to Tempo are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] — 2026-12-21

First public version. "Less clock-watching. More teaching."

### Added

- **Quick timers:** presets 30 s, 1, 2, 3, 5, 10 and 15 minutes plus custom 1 s–120 min; optional timer name carried into the run, projector and History; countdown or count-up (up to 24 h) with an optional one-shot target cue; `+30 s`, `+1 min`, `−30 s` with clamping.
- **Clock chains:** 1–12 labelled countdown clocks (1 s–120 min each) that hand over automatically with the alert sound while the page is visible and any projector stays connected; the last clock stops at "Time's up"; chain name, per-clock names, `Clock n of total` labels on screen and projector, chain-aware controls and summary; draft remembered locally.
- **Full-screen timer:** a visible **Full screen** button in the run header (and the **F** key) fills the display with the clock, dial, stage name and instructions for quick timers, clock chains and lessons; exits with **Esc**, the button or leaving the run view; treated as a class display so private teacher notes and site navigation are hidden while active.
- **Selectable alert sounds:** five fully synthesised sounds — Chime (default, unchanged), Soft chimes, Bell, Woodblock and Beep — chosen in Settings, used for every cue, played by **Test sound**, and remembered on the device. No audio files or network requests.
- **Lesson sequencer:** 1–40 stages, 1 s–2 h each, 12 h maximum; title, class instructions, private teacher note, stage kind; drag-and-drop and accessible button reordering; add, duplicate, delete, save templates, apply an edited stage to the running stage only.
- **Bundled demo lessons:** Oral English · 40-minute lesson (Warm-up 5, Vocabulary 7, Pair speaking 8, Class challenge 10, Review 7, Exit question 3) and Revision · 15-minute session (Recall 3, Practice 5, Challenge 5, Reflection 2). Fully editable and resettable without deleting user lessons.
- **Run engine:** pure anchor-based reducer on the monotonic clock with an independent event-log validator; idempotent expiry; interruption after a gap over 5 s or wall-clock jump; checkpoints at least once per second; reload restores paused; one active run with IndexedDB revision-conflict protection.
- **Controls:** start, pause/resume, reset with confirmation while active, next, skip, finish early, previous (fresh attempt), restart stage, end lesson, undo of the last structural action while paused, keep/skip history summary.
- **Auto-advance:** off by default; fires once per expiry only while the page is visible and active (and the projector is connected when in use); never on the final stage, after sleep, reload, hidden tab or disconnect; never cascades.
- **Teacher screen and read-only projector:** 16:9 projector window over a same-origin `BroadcastChannel` with a random session token and minimal allowlisted snapshots; huge clock, stage title, instructions, progress, stage number, optional next-stage title, neutral time's-up state, high contrast and text-size controls; stale warning after 3 s; private notes never included.
- **Audio cues (off by default):** synthesised with the Web Audio API after a user gesture; volume, mute and test; visual cues always accompany sound.
- **Localisation:** complete en-GB and zh-Hans interface, demo content, validation messages, time units and accessibility labels. System fonts only.
- **Appearance:** light, dark and high-contrast themes; text-size adjustment; preview clipping warnings.
- **Data tools:** versioned JSON backup (≤ 5 MB) with preview, ID-remapped merge or confirmed replace after an automatic safety backup; single-template JSON export; printable schedule without private notes; formula-safe CSV history export; clear-all confirmation.
- **PWA:** web manifest, icons (192, 512, maskable, Apple touch), offline service worker registered only in the production web build.
- **Desktop apps:** Electron 37 shell with context isolation, sandbox, no Node in the renderer, permissions denied and all network requests blocked; the bundle is served from a private `tempo://bundle/` scheme so the teacher window and its read-only projector share one origin. Only the projector popup is allowed; macOS builds are ad-hoc signed so they launch on Apple silicon. `--smoke` self-check used by CI. electron-builder targets produce `Tempo-Windows-x64-Setup.exe`, `Tempo-macOS-arm64.dmg`, `Tempo-macOS-x64.dmg`, `Tempo-Linux-x64.AppImage` and `Tempo-Linux-x64.deb`.
- **Automation:** `ci.yml` (typecheck, lint, unit tests, build; separate Playwright job), `pages.yml` (GitHub Pages deploy of `dist/`), `desktop-release.yml` (candidate builds on every push to `main` and on manual dispatch; tag-driven build, smoke test including the projector connection, checksum generation and verification, refuse overwrite, single `gh release create`).
- **README:** hero banner followed by a Screenshots gallery of captioned tables using 13 captures in `docs/screenshots/`, generated from the production build by `npm run capture:screenshots`.
- **Tests:** domain and property tests (100 deterministic traces checked by an independent validator), storage/IndexedDB, import/export/CSV/print, projector protocol, clock discontinuity, locale parity, desktop artifact contract, and Playwright end-to-end tests against the production build at `/Tempo/`.
- **Docs:** README, architecture, testing, release, privacy, accessibility, shipping playbook, handoff, contributing, security and this changelog.

### Fixed

- **Desktop smoke test:** the release workflow's `--smoke` check waited for an `<h1>` on the home screen, which had none, so every platform failed at the shell check before starting a timer. The home view now has a screen-reader page heading (`Tempo — Less clock-watching. More teaching.`), the smoke check waits for the app shell instead of an `<h1>`, and the controls card's end button reads **End chain** during a clock chain.
- **README hero banner:** `npm run generate:assets` now measures the rendered headline, stage line and “Private teacher note” pill with the fonts installed on the machine and sizes them to fit. Previously the headline used one fixed size that only fitted Georgia, so when rendered with the wider Linux fallback font it ran under the clock panel and the note label spilled out of its pill. A unit test now checks that the banner keeps a clear gutter before the panel and that the pill always encloses its label.

### Known limitations

- Installers are not code-signed (the macOS app is ad-hoc signed only and not notarized); first-run steps for SmartScreen and Gatekeeper are documented in the README.
- Desktop installers are produced only by the `Desktop release` GitHub Actions workflow on native runners; they are not built in the web workspace.
- The projector sync requires both windows to be on the same origin (true for the web app and the desktop app's `tempo://bundle/` pages).
- History is intentionally capped at 100 saved summaries and the template library at 100 saved lessons.
