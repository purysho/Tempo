# Privacy

**Tempo stores your data on your own computer and nowhere else.**

Tempo is built for classrooms, where lesson plans, private teacher notes and children's learning context deserve to stay private. The app is local-first by design: there is no server, no account and no network traffic.

## What is stored, and where

### Web app (https://purysho.github.io/Tempo/)

| Data | Where | Why |
| --- | --- | --- |
| Lesson templates (including demo edits) | IndexedDB database `tempo` on this device, in this browser profile | So lessons survive reloads and work offline |
| Active run checkpoint (including private notes in the run snapshot) | IndexedDB, cleared when the run ends | To restore a reload as paused |
| Run summaries you chose to keep (up to 100) | IndexedDB | History screen and CSV export |
| Locale, theme, keep-history preference, volume/mute, device ID, writer-tab marker, last backup time, install prompt dismissal | `localStorage` keys prefixed `tempo.` | Remember your preferences |
| App shell (HTML, JS, CSS, icons) | Browser Cache Storage via the service worker | Offline use |

### Desktop app (Windows, macOS, Linux)

The same data is stored in the Electron profile folder for the current operating-system user (for example `%APPDATA%/Tempo`, `~/Library/Application Support/Tempo`, or `~/.config/Tempo`). The packaged app loads its files from the local installation; nothing is fetched at runtime. The Electron shell blocks every non-local network request and denies all permission requests (camera, microphone, geolocation, notifications and the rest).

### What Tempo never does

- No account, sign-in, email address or phone number.
- No analytics, page-view tracking, heatmaps, session recording, A/B testing or crash reporting.
- No advertising, tracking pixels or third-party SDKs.
- No uploads. Backups, template JSON files, CSV files and printed schedules are created in your browser/app and saved only where you choose to save them.
- No third-party scripts, fonts, images or audio at runtime. Audio cues are synthesised locally with the Web Audio API.
- No network requests from the desktop app window; the web app only fetches its own origin's static files.

## Private teacher notes

Private notes are intended only for the teacher's screen. They are:

- shown on the teacher's run screen and in the editor;
- **excluded from the projector** — not in the snapshot schema, so they can never be sent, displayed or placed in the projector URL; the receiver rejects unknown fields;
- **excluded from printed schedules**;
- **excluded from CSV history exports** (summaries contain timings and counts only);
- included in JSON backup files if you choose to export them (so a backup restores faithfully). Treat backup files as private documents.

## Sharing and exporting

Nothing leaves your device unless you explicitly save a file:

- **Backup JSON / template JSON / CSV:** saved wherever your browser's download location is.
- **Print schedule:** goes to your browser or system print dialog.
- **Projector:** a second window on the same device and same origin. It receives only the minimal allowlisted snapshot over a same-origin `BroadcastChannel` protected by a random per-session token. Nothing is sent over the network.

## Your controls

- **Clear all data** in Settings (asks for confirmation) removes templates, active run, history and preferences on this device.
- **Delete** removes a single saved lesson; **Reset demos** restores the bundled lessons without touching yours.
- **Keep run history** can be switched off so summaries are not saved at all; individual summaries can be deleted in History.
- Uninstalling the desktop app or clearing site data for https://purysho.github.io/Tempo/ removes local data. Export a backup first if you want to keep it.
- Clearing browser data, using private browsing, or switching browsers/devices means Tempo starts fresh; move data with **Settings → Backup** and **Import**.

## Children and classroom use

Tempo does not collect personal data from anyone, including children. Teachers should avoid entering pupils' names or other identifying details into lesson titles, instructions or private notes, because those fields are saved on the device and may be included in backups or printed schedules (instructions are shown to the class and the projector; private notes are not).

## Changes

If a future version ever adds an optional online feature, it will be opt-in, documented here in plain language, and off by default. This document describes Tempo 1.0.0.
