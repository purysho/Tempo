# Contributing to Tempo

Thanks for helping improve Tempo. The project is deliberately small, dependency-light and strict about timing correctness and data privacy.

## Ground rules

- **Never leak private notes** into the projector protocol, URL, DOM, exports or CSV. Snapshot schemas are allowlists, not blocklists.
- **No network calls at runtime.** No CDNs, web fonts, analytics, remote audio or telemetry. Everything is bundled or synthesised locally.
- **Timing stays pure.** `src/domain/reducer.ts` must remain a pure function of `(run, action)` with the time sample passed in. No `Date.now()` or `performance.now()` inside the domain.
- **Preserve the fixed asset names** in `electron-builder.yml`:
  `Tempo-Windows-x64-Setup.exe`, `Tempo-macOS-arm64.dmg`, `Tempo-macOS-x64.dmg`, `Tempo-Linux-x64.AppImage`, `Tempo-Linux-x64.deb`, `SHA256SUMS.txt`.
- **Release first, buttons second.** Never mark a download button live before the tag release exists.

## Getting started

```bash
npm ci
npm run dev
```

Node.js 22 or newer is required.

## Before opening a pull request

```bash
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium && npm run test:e2e   # when you changed UI or flows
```

All five must pass. If you changed domain logic, add or update tests in `tests/domain.test.ts`; if you changed storage, import/export, projector or locale strings, add them to `tests/platform.test.ts`.

## Code style

- TypeScript strict mode, functional React components and hooks, explicit return types on exported domain functions.
- Keep user-facing strings in `src/i18n/index.ts` and add **both** `en-GB` and `zh-Hans` entries with identical `{placeholders}`. A parity test enforces this.
- Use semantic HTML, buttons for actions, labels for inputs, 44 px minimum touch targets and visible focus styles. Do not convey meaning by colour alone.
- Prefer plain CSS in `src/styles.css` using the existing custom properties; no CSS frameworks.

## Commit and PR conventions

- Small, focused commits in the imperative mood ("Add stage skip confirmation").
- Describe what you changed, how you tested it, and any effect on privacy, timing semantics, accessibility or localisation.
- Do not commit `dist/`, `release/`, `node_modules/`, `*.zip`, `playwright-report/`, `test-results/`, environment files or secrets. `npm run zip:source` builds the allowlisted archive.

## Reporting bugs and ideas

Open an issue at https://github.com/purysho/Tempo/issues with the version, browser or operating system, what you expected and what happened. For security issues follow [SECURITY.md](SECURITY.md) instead.

By contributing you agree that your work is licensed under the MIT licence in [LICENSE](LICENSE).
