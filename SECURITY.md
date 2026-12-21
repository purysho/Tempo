# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub's **Security → Report a vulnerability** form on https://github.com/purysho/Tempo rather than opening a public issue. Include the version, platform (web or desktop operating system), steps to reproduce and any proof-of-concept file. You can expect an acknowledgement within a few days. Please allow time for a fix before public disclosure.

## What Tempo protects

Tempo is a local classroom tool, but it handles two things teachers care about:

1. **Private teacher notes** — text written for the teacher only, which must never appear on the projector.
   - Private notes are not part of the projector snapshot schema (`src/projector/protocol.ts`). The validator rejects snapshots with any unknown field, and round-trip messages are built from an explicit allowlist.
   - They are never placed in projector URLs, `localStorage`, DOM outside the teacher window, exported schedules or CSV files.
   - Unit tests assert that a canary note never appears anywhere in a snapshot or its serialised message, and the end-to-end test checks the projector document and URL.
2. **Local-only data** — lessons, settings, preferences and run history.
   - There are no accounts, analytics, telemetry, crash reporting or network calls in the app. The web build ships no third-party scripts, fonts, audio files or images from other origins.
   - The Electron shell (`electron/main.cjs`) enables `contextIsolation` and `sandbox`, disables `nodeIntegration` and `webviewTag`, denies all permission requests, denies child windows, blocks navigation away from the bundled `file://` app, and cancels every non-local network request through `session.webRequest.onBeforeRequest`.
   - No secrets or API keys exist in this repository or in its CI workflows.

## Scope and threat model

- **In scope:** leakage of private notes to the projector, cross-origin projector message injection, XSS in imported backups/titles/notes, formula injection in exported CSV, service-worker cache poisoning with sensitive data, privilege escalation through the Electron renderer, path traversal in the local preview server.
- **Out of scope:** someone with access to the teacher's unlocked computer or browser profile reading local storage; a compromised browser extension; denial of service by filling disk storage; unsigned-installer SmartScreen/Gatekeeper warnings (documented, not a vulnerability).

Backups and templates imported by the teacher are treated as untrusted input: they are size-limited, schema-validated, HTML-escaped when printed, and formula-neutralised in CSV.

## Supported versions

| Version | Supported |
| --- | --- |
| 1.0.x | Yes |
| < 1.0 | No |

## Dependencies

Dependabot is welcome to be enabled on the repository. Run `npm audit` after changing dependencies; CI runs `npm ci` from the committed lockfile.
