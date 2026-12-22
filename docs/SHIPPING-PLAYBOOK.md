# Tempo shipping playbook

A repeatable, honest procedure for taking Tempo from a source archive to a verified public release. Every gate has an owner action and evidence; nothing is marked done until the evidence exists. The companion [HANDOFF.md](../HANDOFF.md) records the current state against this playbook.

## Principle: release first, buttons second

A download button is a promise. The README links point at fixed asset names on the latest release, but their badges stay labelled **pending** until the tag release exists, its checksums verify, and (ideally) an installer has been run. Never flip a badge early, never link to a file that does not exist, and never claim Pages, release or installer verification that has not been observed.

## Phase 0 — Prerequisites (owner)

- [ ] GitHub account with rights to `purysho/Tempo` (or your fork/rename; update URLs in README, `package.json`, `vite.config.ts` base and `public/manifest.webmanifest` if the repo name changes).
- [ ] GitHub Desktop installed (or git CLI) and signed in.
- [ ] A GitHub repository `Tempo` created, public, with no conflicting files.
- [ ] Node.js 22+ for any local checks (optional; GitHub Actions runs them too).

## Phase 1 — Get the source into GitHub

- [ ] Download and unzip `Tempo-source.zip` from the workspace chat or the workspace download action.
- [ ] Confirm the unzipped folder contains `package.json`, `src/`, `electron/`, `scripts/`, `tests/`, `docs/`, `marketing/`, `desktop-assets/`, `public/`, `.github/workflows/` and `.gitignore`. It must **not** contain `node_modules/`, `dist/`, `release/`, `*.zip` or any `.env` file.
- [ ] In GitHub Desktop: **File → Add local repository** → choose the folded and unzipped folder, or copy its contents into your existing clone.
- [ ] Check the changed file list shows no build output, no secrets, no `wrangler.jsonc`/`freecode.jsonc`.
- [ ] Commit with a message such as `Tempo 1.0.0` and **Push origin** to `main`.
- [ ] Evidence: the repository page lists the same top-level entries; commit SHA recorded.

## Phase 2 — First CI run

- [ ] Open **Actions → CI**. Confirm `test` and `e2e` jobs both pass on the pushed commit.
  - `test`: `npm ci`, typecheck, lint, unit/integration tests, production build.
  - `e2e`: installs Chromium with dependencies, builds, runs Playwright against the production build served at `/Tempo/`.
- [ ] If a job fails, read the log, fix locally, push again. Do not disable or skip tests to get green.
- [ ] Evidence: run URL and conclusion.

## Phase 3 — Enable and verify GitHub Pages

- [ ] **Settings → Pages → Build and deployment → Source: GitHub Actions**.
- [ ] Open **Actions → Deploy web app to GitHub Pages**; wait for the run triggered by `main` (or run it manually).
- [ ] Open https://purysho.github.io/Tempo/. Check the home screen loads, styles and icons appear, the footer shows version 1.0.0.
- [ ] DevTools → Application: manifest is valid; service worker is activated; `Cache Storage` contains the shell; offline reload (Network → Offline) still shows the app.
- [ ] Start a quick timer, open the projector popup, switch language and theme; reload mid-run and confirm the banner says the run was interrupted and waits for Resume.
- [ ] Evidence: Pages run URL, live site URL, screenshots or notes of the checks.

## Phase 4 — Candidate desktop builds (optional but recommended)

- [ ] Every push to `main` starts **Desktop release** automatically; **Actions → Desktop release → Run workflow** starts one on demand. This produces installers as workflow artifacts and **does not create a release**.
- [ ] Download each artifact: `tempo-windows-x64`, `tempo-macos-arm64`, `tempo-macos-x64`, `tempo-linux-x64`, `tempo-release-files`.
- [ ] Install and run on real hardware where possible: Windows 10/11 x64, macOS Apple silicon, macOS Intel, Ubuntu/Fedora x64. Check: launch, offline use, timer, projector popup, editor save, backup export/import, quit and relaunch (data persists), uninstall.
- [ ] Record exactly what was tested and on which OS versions.
- [ ] If a platform cannot be tested, say so; do not describe it as verified.

## Phase 5 — Version and tag

- [ ] Ensure the version is consistent in `package.json` (`1.0.0`), `vite.config.ts` (`__APP_VERSION__`), `public/sw.js` (`VERSION`) and `CHANGELOG.md`.
- [ ] Update `CHANGELOG.md` with the date and any changes since the candidate.
- [ ] Commit and push to `main`; wait for CI to pass.
- [ ] Create the tag `v1.0.0` on that commit and push it:

  ```bash
  git tag -a v1.0.0 -m "Tempo 1.0.0"
  git push origin v1.0.0
  ```

  (In GitHub Desktop: History → right-click the commit → Create tag, then push.)

## Phase 6 — Tag release run

- [ ] Open **Actions → Desktop release** for the `v1.0.0` tag.
- [ ] Confirm `prepare` passed (tag matches `package.json`).
- [ ] Confirm all four `build` jobs passed, including each **Smoke-test the unpacked app** step (`SMOKE_OK`).
- [ ] Confirm `checksums` generated and verified `SHA256SUMS.txt` with exactly the five expected assets.
- [ ] Confirm `publish` created the release (it fails rather than overwrite an existing one).
- [ ] Evidence: run URL, release URL.

## Phase 7 — Verify the release

- [ ] Open the release page. It should list exactly:
  - `Tempo-Windows-x64-Setup.exe`
  - `Tempo-macOS-arm64.dmg`
  - `Tempo-macOS-x64.dmg`
  - `Tempo-Linux-x64.AppImage`
  - `Tempo-Linux-x64.deb`
  - `SHA256SUMS.txt`
- [ ] Download `SHA256SUMS.txt` and at least one installer; verify (`sha256sum -c` or `shasum -a 256 -c`).
- [ ] If possible, run the downloaded (not just candidate) installers once more.
- [ ] Check each README download URL resolves (they follow `/releases/latest/download/<file>`).

## Phase 8 — Buttons second

- [ ] Only now edit `README.md` download badges: replace `pending` wording and muted colours with the live labels and platform colours:
  - Windows `#0067c0` (text-only badge)
  - macOS `#2f2f2f` with `logo=apple`
  - AppImage `#fcc624` with `logo=linux`
  - Debian `.deb` `#a80030` with `logo=debian`
- [ ] Keep the URLs unchanged. Remove the "Release status: pending" callout and replace it with the release date and a link to the release notes.
- [ ] Commit and push; CI and Pages redeploy.
- [ ] Evidence: live README on GitHub, release page.

## Phase 9 — Announce

- [ ] Use `marketing/launch-copy.md` for short/long posts; attach `marketing/hero.png`; link the Pages site and the release.
- [ ] The README gallery screenshots in `docs/screenshots/` were captured from the production build with the demo lessons. If you regenerate them (`npm run build && npm run capture:screenshots` with Chromium installed), review them for private-note or personal data before posting.
- [ ] Reply to early feedback; track issues on GitHub.

## Phase 10 — After release

- [ ] Do not move or delete a published tag; cut `1.0.1` or `1.1.0` instead.
- [ ] For every later release: update `CHANGELOG.md`, bump the three version strings, push `main`, tag, watch the workflow, verify checksums, then update badges if labels changed.
- [ ] Keep backups of any signing certificates strictly in GitHub Secrets.
- [ ] Periodically run `npm audit` and update dependencies in a PR that passes CI and a fresh manual check of timing tests.

## Rollback

- If a release is wrong, fix the code on `main`, bump the patch version and release again. If a release must be unpublished, do it deliberately from the release page, explain why, and never reuse the tag.
- If Pages breaks, re-run the last successful Pages deployment from the Actions tab or fix forward on `main`.

## Honesty rules

1. State only what ran and what you saw. "Not run in this environment" is an acceptable status; an invented pass is not.
2. Keep "pending" labels until verification is complete.
3. Never upload backups, screenshots or logs containing real pupil data or private notes.
4. Keep secrets out of the repository, chat, zip files and logs.
