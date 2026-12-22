# Handoff — Tempo 1.0.0

This file states what exists, what has been verified and how, and what the repository owner must still do. It is written to be truthful about the environment in which the project was assembled: a cloud workspace **without GitHub access**, so nothing here has been pushed, tagged, released or installed.

## What you are receiving

`Tempo-source.zip` — an allowlisted archive of the complete repository source (no `node_modules/`, `dist/`, `release/` or secrets; it does include the README screenshot gallery in `docs/screenshots/`). Unzip it into a folder, add that folder to GitHub Desktop and push to `purysho/Tempo` (see [docs/SHIPPING-PLAYBOOK.md](docs/SHIPPING-PLAYBOOK.md) Phase 1).

## What is implemented

- **App (web + desktop renderer):** React 19 + TypeScript + Vite 7 single-page app (`src/`). Quick timers (presets 30 s/1/2/3/5/10/15 min, custom 1 s–120 min, count-up with optional target cue up to 24 h); lesson sequencer (1–40 stages, 1 s–2 h each, ≤ 12 h total, stage kinds, drag and button reordering, duplicate/delete, immutable run snapshots, apply-to-current); run controls (start, pause/resume, reset with confirmation, +30 s/+1 min/−30 s, next, skip, finish early, previous fresh attempt, restart, end, pause-only undo); manual-advance default and safe one-shot auto-advance gated on visibility and projector connection; anchor-based pure reducer with injected monotonic/wall time; interruption after > 5 s gap or wall-clock jump; checkpoints at least 1 Hz; reload restores paused; one active run with revision-conflict guard; read-only 16:9 projector over `BroadcastChannel` with random token, allowlisted snapshots, stale overlay after 3 s and no private notes; synthesised Web Audio cues (off by default, volume/mute/test, visual cue always); en-GB and zh-Hans; light/dark/high-contrast themes; text-size adjustment; JSON backup (≤ 5 MB) with preview, merge with remapped IDs or confirmed replace after an automatic safety backup; single-template export; printable schedule without private notes; formula-safe CSV history; clear-all confirmation; PWA manifest, icons and offline service worker.
- **Local-only storage:** `src/storage/indexeddb.ts` and `src/storage/repository.ts`. No network code exists in the app; the desktop main process blocks non-local requests and denies permissions. See [docs/privacy.md](docs/privacy.md).
- **Desktop shell:** `electron/main.cjs` and `electron-builder.yml` target `Tempo-Windows-x64-Setup.exe`, `Tempo-macOS-arm64.dmg`, `Tempo-macOS-x64.dmg`, `Tempo-Linux-x64.AppImage`, `Tempo-Linux-x64.deb`.
- **Workflows:** `.github/workflows/ci.yml`, `pages.yml`, `desktop-release.yml` (every push to `main` and manual dispatch = candidate artefacts only; tag `v*` matching `package.json` = build, smoke test, checksums, refuse overwrite, single `gh release create`).
- **Scripts:** `scripts/serve-dist.mjs` (static server at `/Tempo/`), `scripts/generate-assets.mjs` (icons, favicon, `desktop-assets/icon.png`, `marketing/hero.png`), `scripts/capture-screenshots.mjs` (13 README gallery captures), `scripts/zip-source.mjs`.
- **README gallery:** hero banner followed by a `## Screenshots` section of captioned tables (`docs/screenshots/01-home-light.jpg` … `13-phone-lesson.jpg`), laid out like the Scatter README.
- **Tests:** `tests/domain.test.ts`, `tests/platform.test.ts`, `tests/e2e.spec.ts`.
- **Docs and metadata:** README, CHANGELOG, LICENSE (MIT), SECURITY, CONTRIBUTING, `docs/architecture.md`, `docs/testing.md`, `docs/release.md`, `docs/privacy.md`, `docs/accessibility.md`, `docs/SHIPPING-PLAYBOOK.md`, `marketing/launch-copy.md`.

## Verification status

| Item | Status | Evidence / note |
| --- | --- | --- |
| `npm run typecheck` | **PASS** | Cloud workspace, Node 22, after final edits |
| `npm run lint` | **PASS** | ESLint zero warnings (Electron CJS excluded and covered by contract test) |
| Unit/integration tests (`npm test`) | **PASS** | 65 tests in 2 files (33 domain + 32 platform) |
| Production web build (`npm run build`) | **PASS** | `dist/` with `/Tempo/` base; assets emitted |
| Asset generation | **PASS** | Icons in `public/icons/`, `favicon.svg`, `desktop-assets/icon.png` (1024), `marketing/hero.png` (1600×900) |
| Source zip allowlist | **PASS** | `npm run zip:source` re-reads the archive and asserts no excluded paths |
| Desktop renderer build (`npm run build:desktop`) | Not run here | Expected to pass; runs in `desktop-release.yml` |
| Electron smoke test (`electron . --smoke`) | **NOT RUN** | Needs an Electron binary and display; runs in `desktop-release.yml` |
| Installer builds (all five assets) | **NOT RUN** | Produced only by `desktop-release.yml` on native GitHub runners |
| Checksums (`SHA256SUMS.txt`) | **NOT RUN** | Generated and verified in the workflow |
| Playwright e2e (`tests/e2e.spec.ts`) | **PASS** | 3/3 tests in headless Chromium against the production build served at `/Tempo/` (`scripts/serve-dist.mjs`): quick timer flow, lesson + projector + private-note absence, zh-Hans switch. Chromium and system libraries were installed inside the cloud job (not persisted) |
| Screenshots (`docs/screenshots/`) | **PASS** | 13 JPEGs captured from the production build by `npm run capture:screenshots` in headless Chromium and embedded in the README gallery |
| GitHub Pages deployment | **BLOCKED / owner action** | No GitHub access from the cloud workspace; enable Pages → GitHub Actions and push `main` |
| Tag `v1.0.0` and GitHub Release | **BLOCKED / owner action** | Push the tag after CI is green; workflow publishes once |
| README download buttons live | **PENDING** | Intentionally labelled pending until the release is verified |

## Owner checklist (short form)

1. Push the unzipped source to `purysho/Tempo` `main` using GitHub Desktop.
2. Wait for **CI** (both jobs) to pass.
3. **Settings → Pages → Source: GitHub Actions**; confirm https://purysho.github.io/Tempo/ works, including offline reload.
4. Every push to `main` starts **Desktop release** automatically for candidate installers (or run it manually from the Actions tab); download them from the run's Artifacts and test on real machines where available.
5. Tag `v1.0.0` and push the tag; watch **Desktop release** through `checksums` and `publish`.
6. Verify `SHA256SUMS.txt` and the five assets on the release page.
7. Only then change the README badges from pending to live (Release first, buttons second).
8. Share `marketing/launch-copy.md`; re-run `npm run capture:screenshots` only if the interface changes.

## Known limitations and sharp edges

- Installers are unsigned. First-run SmartScreen/Gatekeeper steps are in the README. Signed builds require certificates in GitHub Secrets.
- Auto-advance and the projector sync are covered by unit tests and (in CI) by the e2e projector test; real second-monitor and fullscreen behaviour should be checked manually on the target classroom hardware.
- `tests/e2e.spec.ts` passed in the cloud workspace with Chromium installed inside the job (`3 passed`), and `scripts/capture-screenshots.mjs` ran against the same production build to produce all 13 files in `docs/screenshots/`. Re-run `npm run build && npx playwright install chromium && npm run capture:screenshots` after interface changes; if the desktop smoke test or a workflow step fails on GitHub, send the failing job's log.
- The projector uses `BroadcastChannel`, which requires both windows to share an origin. In the desktop app both windows load the same `file://` bundle; in the web app both share `https://purysho.github.io`.
- `docs/SHIPPING-PLAYBOOK.md` is Tempo's own operating playbook written for this project; if an earlier organisation-specific playbook must appear verbatim, paste it into that file above the Tempo checklist.
- `docs/screenshots/` holds 13 committed captures (~1.2 MB total) taken from the production build with the demo lessons; they go stale if the interface changes until the capture script is run again.
- The template library is capped at 100 saved lessons and history at 100 summaries; backups over 5 MB are refused rather than truncated.
- All template, stage and run data lives in the browser profile or Electron user-data folder on the teacher's computer. Clearing site data or uninstalling removes it; export a backup first.

## Version strings to keep in sync

- `package.json` → `version` (`1.0.0`)
- `vite.config.ts` → `define.__APP_VERSION__` (`1.0.0`)
- `public/sw.js` → `VERSION` (`1.0.0`, cache name)
- `CHANGELOG.md` → top entry
- Git tag → `v1.0.0` (checked by the `prepare` job against `package.json`)
