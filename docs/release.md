# Release process

Tempo uses three GitHub Actions workflows. All building and publishing happens on GitHub's runners; nothing is built or published from a developer laptop by default, and no workflow overwrites an existing release.

## Workflows

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | Push to `main`, pull requests, manual | `test` job: `npm ci`, typecheck, lint, unit tests, web build, upload `dist` artifact. `e2e` job: installs Chromium with system dependencies, builds, runs Playwright against `/Tempo/`. |
| `pages.yml` | Push to `main`, manual | Typecheck, unit tests, production build for `/Tempo/`, checks required files exist in `dist/`, then deploys `dist/` with GitHub Pages Actions. |
| `desktop-release.yml` | Every push to `main`, manual dispatch **or** pushing a tag `v*` | Push to `main` / manual dispatch = **candidate installers only** (uploaded as workflow artifacts; nothing published). Tag `vX.Y.Z` matching `package.json` = build all platforms, smoke-test unpacked apps, generate and verify `SHA256SUMS.txt`, refuse overwrite, publish one release. |

## One-time repository setup

These steps need repository admin rights and cannot be done from the source code:

1. Create the public repository `purysho/Tempo` and push `main`.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.** The `pages.yml` workflow then deploys on every push to `main`; the site appears at https://purysho.github.io/Tempo/.
3. **Settings → Actions → General → Workflow permissions:** "Read and write permissions" is not required for tag releases because `desktop-release.yml` requests `contents: write` on the publish job only; approve the workflow if organisation policy requires it.
4. Optionally enable branch protection on `main` requiring the CI `test` and `e2e` jobs.

## Cutting a release

Releases are **tag-driven**. Do not create a GitHub Release by hand; the workflow does it after verifying artefacts.

1. Confirm `main` is green (CI) and the Pages deployment from `main` is healthy at https://purysho.github.io/Tempo/.
2. Update `CHANGELOG.md` if needed. Version lives in three places that must agree: `package.json` (`version`), `vite.config.ts` (`__APP_VERSION__`), and `public/sw.js` (`VERSION` cache name). The tag must equal `v` + `package.json` version; the workflow's `prepare` job fails otherwise.
3. Candidate build: every push to `main` starts **Desktop release** automatically, and **Actions → Desktop release → Run workflow** starts one on demand. A candidate run builds every installer and the checksummed set as downloadable workflow artifacts (Artifacts section of the run) without creating a release. Download them, install on real Windows, macOS and Linux machines, and run the smoke checks.
4. Create and push the tag, either from GitHub Desktop/website or locally:

   ```bash
   git tag -a v1.0.0 -m "Tempo 1.0.0"
   git push origin v1.0.0
   ```

5. Watch the **Desktop release** run. It completes these jobs in order:
   - `prepare` — validates tag against version.
   - `build` (matrix) — `windows-latest` NSIS x64; `macos-15` DMG arm64; `macos-15-intel` DMG x64; `ubuntu-latest` AppImage + deb x64. Each runs `npm run generate:assets`, `npm run build:desktop`, `electron-builder … --publish never`, checks the installer exists under its fixed name, then smoke-tests the unpacked executable (`--smoke`). The smoke test loads the bundled app, renders the Tempo shell, starts a quick timer, opens the projector window and waits until the teacher window reports “Projector connected” — so it also proves that the desktop shell's private `tempo://bundle/` scheme, its projector popup and `BroadcastChannel` work in the packaged app. On Linux the smoke test runs under `xvfb-run` and installs any missing runtime libraries first; on macOS it runs `codesign --verify --deep --strict` for information before launching the app.
   - `checksums` — downloads every artefact, asserts exactly the five fixed names exist and are non-empty, writes `SHA256SUMS.txt`, verifies it with `sha256sum -c`, uploads the set.
   - `publish` — re-verifies checksums, checks `gh release view "$TAG"` and **fails if the release already exists**, then calls `gh release create` once with the five installers and `SHA256SUMS.txt`. The release notes are generated with direct download links.

6. **Release first, buttons second.** Only after the run is green and the release page shows the five assets plus `SHA256SUMS.txt`:
   - Download each asset from the release page and confirm the checksum with `sha256sum -c SHA256SUMS.txt` (or `shasum -a 256 -c`).
   - Test at least one installer per platform if you have access to those machines. Note what was tested.
   - Update the README download badges from `pending` to the live label and platform colour. Do not change the URLs — they already use `https://github.com/purysho/Tempo/releases/latest/download/<exact asset>`.

## Fixed asset names

| File | Built by |
| --- | --- |
| `Tempo-Windows-x64-Setup.exe` | `windows-latest`, `electron-builder --win nsis --x64` |
| `Tempo-macOS-arm64.dmg` | `macos-15`, `electron-builder --mac dmg --arm64` |
| `Tempo-macOS-x64.dmg` | `macos-15-intel`, `electron-builder --mac dmg --x64` |
| `Tempo-Linux-x64.AppImage` | `ubuntu-latest`, `electron-builder --linux AppImage --x64` |
| `Tempo-Linux-x64.deb` | `ubuntu-latest`, `electron-builder --linux deb --x64` |
| `SHA256SUMS.txt` | `checksums` job (`sha256sum` output, verified) |

The checksum job fails if any file is missing, empty or unexpected, so a broken build never reaches the release step.

Each build job also checks that its installer exists under the exact fixed name before uploading. Note that electron-builder rewrites `${arch}` for Linux packages (`x86_64` for AppImage, `amd64` for `.deb`), which is why `electron-builder.yml` sets `artifactName: Tempo-Linux-x64.${ext}` explicitly under the `appImage` and `deb` targets instead of under `linux`. A unit test (`tests/platform.test.ts`, “desktop artifact contract”) keeps these names, the workflow and the README links in agreement.

## macOS architecture runners

`macos-15` is Apple silicon (arm64) and produces the arm64 DMG natively. `macos-15-intel` is Intel (x64) and produces the x64 DMG natively. Building each on its own architecture avoids Rosetta surprises in native modules and lets the smoke test run the same architecture it packaged.

## Code signing

No signing certificates are configured (`CSC_IDENTITY_AUTO_DISCOVERY=false`). Windows and Linux installers are unsigned; the README explains the SmartScreen first-run step.

The macOS app is **ad-hoc signed** (`mac.identity: "-"` in `electron-builder.yml`). Ad-hoc signing needs no certificate, but it is required: Apple silicon refuses to launch arm64 apps that have no signature at all. The DMG is still not notarized, so a downloaded copy shows the usual unidentified-developer prompt and is opened with right-click → **Open** the first time. The smoke step runs `codesign --verify --deep --strict` on the bundle for information and then launches the app, which is the real gate.

If Developer ID / EV certificates are added later, store them only in GitHub Actions secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, Windows certificate variables), set `mac.identity` to the certificate name and add the secrets to the build step's `env`. Never commit certificates or passwords.

## If something fails

- **Version mismatch in `prepare`:** bump `package.json` (and the other two version strings), commit, move the tag.
- **A platform build fails:** fix on `main`; delete the tag (`git push origin :refs/tags/vX.Y.Z`), then re-tag the fixed commit. The publish job never ran, so nothing needs cleaning up.
- **Publish fails because the release exists:** investigate before deleting anything. Deleting a release is destructive and must be a deliberate manual decision.
- **Checksums fail:** re-run the workflow after fixing the build; do not edit `SHA256SUMS.txt` by hand.
- **A build job shows “cancelled” with no steps:** the annotation says the job was not acquired by a hosted runner after multiple attempts. GitHub had no free machine of that type (most often `macos-15` arm64) within its 15-minute queue window; nothing ran, so it is not a code problem. Open the run and choose **Re-run failed jobs** — the platforms that already passed keep their artifacts and are not rebuilt; in a cancelled job that never started, the remaining build runs next, followed by the checksum job and (for a tag) the publish job. If the same runner label is repeatedly unavailable, wait and re-run later; switching the matrix entry to another arm64 label (for example `macos-14`) is the fallback.

## Verifying the web deployment

After `pages.yml` succeeds, open https://purysho.github.io/Tempo/ and check: the page loads with the Tempo title; the service worker registers (DevTools → Application → Service Workers); the app still works offline after one load; the manifest and icons load; the download links on the README resolve to the release assets.

## What cannot be verified in the Freecode cloud workspace

The cloud workspace where this project was assembled has no GitHub credentials and cannot inspect or modify the repository. Pages, the tag, the release, installer builds and checksums must be verified by the repository owner from the Actions run and the release page. Until then, the README marks every download as **pending**.
