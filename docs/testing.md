# Testing

Tempo uses Vitest for unit and integration tests and Playwright for end-to-end tests against the production build served at `/Tempo/`.

## Commands

```bash
npm run typecheck        # tsc --noEmit over src, tests and config
npm run lint             # ESLint, zero warnings allowed
npm test                 # Vitest (tests/**/*.test.ts), Node environment
npm run build            # typecheck + Vite production build
npx playwright install chromium
npm run test:e2e         # Playwright; starts scripts/serve-dist.mjs automatically
```

CI runs the first four commands in the `test` job and the Playwright suite in a separate `e2e` job after `npx playwright install --with-deps chromium` (see `.github/workflows/ci.yml`).

## Unit and integration suites

### `tests/domain.test.ts` — pure domain

Fake clocks drive every test; no real timers or wall-clock time are used.

- **Demo templates:** exact stage titles and durations; 40-minute oral lesson sums to 2 400 000 ms; 15-minute revision sums to 900 000 ms; both locales fully localise stage text; stable demo IDs across locales.
- **Anchor timing:** countdown `ceil` / count-up `floor` formatting; projection across irregular ticks (0, 17, 999, 1 500 ms) without drift; clamping at zero; count-up past its target to 24 hours; count-up does not rewind on wall-clock jumps.
- **Golden path:** 40-minute oral lesson — run 60 s, pause 90 s unchanged, extend 60 s, expire once, wait for Next, Start next stage.
- **Expiry and auto-advance:** expiry is idempotent under repeated callbacks at the same monotonic time; manual mode waits at expiry; automatic mode advances once only when allowed; never cascades; never fires when hidden/disconnected; a later visible tick does not re-arm it; never advances the final stage.
- **Controls:** extending an expired stage returns paused; subtracting to zero triggers normal expiry once; adjustments never silently reset elapsed time; previous starts a fresh attempt; undo restores stage and remaining while keeping elapsed and audit; undo only while paused; skip/restart/finish-early retain auditable attempts; apply-to-current changes only the running stage and cannot mutate through shared references.
- **Interruptions:** a 5 s+ gap or hidden visibility rolls back to the last checkpoint; a wall-clock jump does not change elapsed; reload restores paused at the checkpoint; terminal states reject corrupting actions.
- **Schema validation:** largest legal sequence accepted; invalid durations, duplicate IDs, too many stages, excessive totals and over-limit Unicode titles/instructions/notes rejected; code-point counting verified for emoji and CJK.
- **Independent validator and property traces:** seeded generated traces (mixed start/pause/resume/tick/extend/subtract/next/skip/auto-advance/apply-stage/interrupt/interrupt-reload) produce event logs that the independent validator accepts; deliberately corrupted logs (bad delta, missing expiry, premature event, wrong stage) are rejected.

### `tests/platform.test.ts` — storage, import/export, projector, locales, artefacts

- **Templates and demos (memory backend):** demo override merging, custom newest-first ordering, reset demos without losing user templates, refusal to delete demo IDs, invalid template rejection, template limit (100) and write-failure reporting.
- **Run persistence:** one active run, revision conflict rejection, reload restoration to paused with attempt audit, finish → summary → cleared active slot, saved-summary limit (100), and IndexedDB (via `fake-indexeddb`) parity including reopening a new backend instance to simulate a reload.
- **Export/import/print:** backup round-trip and preview counts; rejection of malformed JSON, unknown version, non-Tempo files, oversized files, duplicate template/stage IDs, invalid durations, excess counts and broken demo references; merge remaps IDs; replace only in replace mode; count-up templates downgraded to countdown with a warning; CSV formula neutralisation for `= + - @ tab CR` prefixes and correct quoting of quotes/newlines; printable schedule omits private notes, escapes HTML and localises headings in both languages.
- **Projector protocol:** snapshots never contain private-note text; instructions/next title/timer honour the teacher's toggles; allowlist rejects extra fields, missing fields, bad clocks and out-of-range values; wrong token, replayed/duplicate sequence and mutated snapshots are rejected; staleness begins after exactly 3 000 ms and clears on the next valid message; `bye` closes the session; tokens are unique and URL-safe.
- **Clock detector:** ordinary ticks pass; gaps over 5 s, backwards monotonic time and wall-clock jumps are classified.
- **Localisation parity:** identical key sets and placeholder sets in `en-GB` and `zh-Hans`; no empty strings; Chinese clock words contain no English unit words.
- **Desktop artefact contract:** expands `electron-builder.yml` macros and asserts `Tempo-Windows-x64-Setup.exe`, `Tempo-macOS-arm64.dmg`, `Tempo-macOS-x64.dmg`, `Tempo-Linux-x64.AppImage` and `Tempo-Linux-x64.deb`; checks required icons, manifest, service worker, `desktop-assets/icon.png`, hero image and Electron main; inspects `electron/main.cjs` for `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, denied window-open, denied permissions, `--smoke`, and no remote `loadURL`.

Property traces use a seeded PRNG so failures are reproducible.

## End-to-end suite (`tests/e2e.spec.ts`)

Playwright Chromium runs against `dist/` served by `scripts/serve-dist.mjs` at `http://127.0.0.1:4173/Tempo/` — the same base path as GitHub Pages, with the real service worker and manifest. The config (`playwright.config.ts`) starts the server itself, uses one worker and retries once on CI.

1. **Quick timer:** loads the home screen, picks the 1-minute preset, starts the quick timer, checks the timer readout format, starts, pauses (Resume appears), opens Reset and cancels (time unchanged), then uses `Space` to resume.
2. **Lesson and projector:** starts the 40-minute oral lesson, checks stage title and that the private note is visible on the teacher screen, opens the projector popup, waits for a live snapshot showing the stage title, asserts the private-note canary text is absent from the projector HTML and URL, asserts the projector has no buttons, and asserts the projector shows its stale overlay after the teacher closes the connection.
3. **Localisation:** switches to 简体中文 in Settings, checks Chinese lesson titles and `<html lang="zh-Hans">`, then switches back to English.

## Desktop smoke test

`electron . --smoke` (or the packaged `Tempo`/`tempo` executable with `--smoke`) loads the bundled renderer without showing a window, waits for the React shell and a heading containing "Tempo", prints `SMOKE_OK {...}` and exits 0. Any timeout, load failure or missing shell prints `SMOKE_FAIL ...` and exits 1. The `Desktop release` workflow runs this against every unpacked build (under `xvfb-run` on Linux) before upload.

## What is and is not verified by automation

| Check | Where it runs | Notes |
| --- | --- | --- |
| Typecheck, lint, unit/integration tests, web build | `ci.yml`, `pages.yml`, locally | Deterministic, no network needed |
| Playwright e2e | `ci.yml` e2e job, locally | Requires Chromium (`npx playwright install chromium`) |
| Installer builds and smoke tests | `desktop-release.yml` on native runners | Cannot be produced on the web-only Pages runner |
| Checksum generation and verification | `desktop-release.yml` checksums job | Fails if any of the five assets is missing or extra files appear |
| Release publication | `desktop-release.yml` publish job | Tags only, refuses to overwrite an existing release |
| Visual screenshot capture | `npm run capture:screenshots` | Writes `docs/screenshots/*.jpg` from the production build (13 captures, committed and embedded in the README gallery) |
| Signed installers | Not automated | No signing certificates are configured; see README first-run notes |

Tests never call GitHub and never require secrets.
