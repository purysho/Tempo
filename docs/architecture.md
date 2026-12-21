# Architecture

Tempo is one React 19 + TypeScript app built by Vite 7. The same static bundle runs as a PWA on GitHub Pages (base `/Tempo/`) and inside Electron on Windows, macOS and Linux (base `./`, loaded from `file://`). There is no backend, no runtime network access and no third-party runtime dependency beyond React.

## Layers

```
┌──────────────────────────────────────────────────────────────────────┐
│ UI: Home · RunView · Editor · HistoryView · SettingsView · Modal    │
│     ProjectorView (separate window, read-only)                       │
├──────────────────────────────────────────────────────────────────────┤
│ App.tsx — engine wiring: ticking, shortcuts, persistence, projector │
│           host, import/export dialogs, theme/locale, sound           │
├───────────────┬──────────────────┬──────────────┬────────────────────┤
│ domain        │ clock            │ projector    │ storage            │
│ pure reducer  │ adapter +        │ protocol     │ backend interface  │
│ timing,       │ discontinuity    │ host/receiver│ Memory / IndexedDB │
│ validator,    │ detector         │              │ repository         │
│ templates,    │                  │              │                    │
│ export/import │                  │              │                    │
├───────────────┴──────────────────┴──────────────┴────────────────────┤
│ audio (Web Audio synthesis)  ·  i18n (en-GB, zh-Hans)               │
└──────────────────────────────────────────────────────────────────────┘
```

### `src/domain` — no DOM, no ambient time

- **`types.ts`** — `LIMITS`, `Run`, `RunAction`, `RunEvent`, `DomainEffect`, `Template`, `Stage`, `RunSummary`, `Attempt`.
- **`timing.ts`** — `projectRun(run, monoNow)` derives everything displayable from anchors: `{ status, remainingMs, displayMs, activeElapsedMs, attemptElapsedMs, effectivePlannedMs, progress, stageIndex, stageCount }`. Countdown formats with `ceil` and count-up with `floor` so a 5-minute timer never shows 4:59 immediately and never reaches 0:00 early.
- **`reducer.ts`** — `applyAction(run, action) → { run, effects, events }`, pure and deterministic. All time arrives in `action.at = { mono, wall }`. Actions: `START`, `RESUME`, `PAUSE`, `TICK`, `INTERRUPT`, `NEXT`, `SKIP`, `PREVIOUS`, `RESTART`, `EXTEND`, `SUBTRACT`, `END`, `UNDO`, `UPDATE_SETTINGS`, `APPLY_CURRENT_STAGE`, `RESTORE`.
- **`template.ts`** — `validateTemplate`, `validateStage`, `validateSettings`, `validateQuickDuration`, `snapshotOf`, `effectivePlannedMs`, `currentStage`. Validation counts Unicode code points, not UTF-16 units.
- **`validator.ts`** — an independent re-implementation that replays an event log against anchor rules and rejects inconsistent sequences. It is intentionally not shared with the reducer so the two can disagree.
- **`samples.ts`** — the two bundled demo lessons in both locales (stable demo IDs and stage IDs).
- **`export.ts`** — backup build/serialise/preview/apply, CSV cell escaping and formula neutralisation, HTML-escaped printable schedule (private notes omitted).

### Timing model

A run is a small state machine plus arithmetic anchors:

- `anchorMonoMs` — monotonic timestamp at which the current running segment began (null when not running).
- `anchorRemainingMs` — countdown remaining at that anchor.
- `anchorElapsedMs`, `anchorActiveElapsedMs` — attempt and total active elapsed at the anchor.
- `remainingMs`, `activeElapsedMs` — last checkpoint values at `lastObservedMonoMs`.

While running, `remaining = anchorRemainingMs − (monoNow − anchorMonoMs)` and `elapsed = anchorElapsedMs + (monoNow − anchorMonoMs)`. Pausing folds the running segment into the anchors. Extending adds to the planned duration and the remaining time without changing elapsed. A count-up run stops accumulating active time at 24 hours.

Expiry is keyed by `lastExpiryKey = stageIndex:attemptId`, so repeated callbacks at or after zero produce exactly one expiry event. Auto-advance is evaluated only at the expiry edge in the same reduction, only when `autoAdvanceAllowed` is true, only if the stage is not the final one, and produces a `ready` next stage (it never starts a chain of expiries). Starting the next stage in auto mode is a separate explicit step in the reducer semantics exercised by tests.

`restoreRun` converts a stored `running` run to `paused` with `interruption: 'reload'`; the UI always waits for **Resume**.

### `src/clock` — time and interruptions

`DiscontinuityDetector.observe(sample)` returns `suspension` for a monotonic gap over 5 s or backwards monotonic time, and `clock-jump` when wall time and monotonic time diverge by more than 5 s. `App.tsx` creates a run via `createRunFromTemplate` or `createQuickRun`, resets the detector on `START`/`RESUME`, and dispatches `INTERRUPT` on any anomaly or when `document.visibilityState` becomes hidden. `INTERRUPT` rolls back to the last checkpoint, so the uncertain gap is never counted.

### `src/storage`

- `TempoBackend` is the storage port. `MemoryBackend` is used in tests and as a non-browser fallback; `IndexedDbBackend` is used in browsers and Electron; `UnavailableBackend` is the explicit fallback when a browser refuses IndexedDB (the UI shows a storage warning instead of pretending to save).
- IndexedDB stores are `templates`, `runs`, `summaries` and `meta`. `saveRun` and `finishRun` run a read-compare-write inside one `readwrite` transaction: a different active run raises `ActiveRunExistsError`; a stored `revision` greater than the incoming one raises `StorageConflictError`. The UI shows a conflict banner and stops checkpointing over the newer data.
- `TempoRepository` adds domain behaviour: validate before saving, merge edits of bundled demos with the locale's demo bundle, keep custom templates newest-first, restore running runs paused, compute summaries on finish, and delete edits of demos without touching custom lessons.

### `src/projector`

- `protocol.ts` defines `ProjectorSnapshot` (23 fields, no `privateNote`), strict validators, the channel name `tempo-projector-v1`, token helpers, and `ProjectorReceiver`. Receivers validate every message against the expected token and schema, ignore non-increasing `seq`, become `stale` after 3 000 ms without a valid heartbeat or snapshot, and stay closed after `bye`.
- `host.ts` owns the teacher-side `BroadcastChannel`, opens the projector window at the same base URL with `?projector=1#token=<random 18-byte token>`, publishes snapshots on state changes and a heartbeat every second, and tracks `off | connecting | connected | disconnected | unavailable`. `App.tsx` only allows auto-advance when the projector is off or connected.
- `ProjectorView.tsx` reads the token from the hash, listens on the channel, sends `ready`/`ack`/`closed` receipts, extrapolates the clock locally between snapshots, renders idle before the first snapshot, a stale overlay after 3 s, and offers `F`/click for fullscreen. It has no controls that change timer state.

### `src/audio`

`AudioEngine` lazily creates an `AudioContext` only after a user gesture (`unlock`), synthesises short cues with oscillators and gain envelopes (no files), and respects mute/volume stored in `localStorage`. Sound is off by default per lesson and globally muted until enabled.

### `src/i18n`

Two complete dictionaries (`EN`, `ZH`) with the same `MessageKey` set. `format` replaces `{name}` placeholders; `formatClockWords` and `formatDateTime` use `Intl` with `en-GB` and `zh-CN`; `STAGE_KIND_LABELS` localises stage kinds. A parity unit test enforces key and placeholder equality.

### Application shell (`App.tsx`)

State: `run` (mirrored in `runRef` for the interval and event handlers), `templates`, `summaries`, `view` (`home | run | editor | history | settings`), `locale`, `theme`, `flash`, notices, projector status, modal state. A 250 ms interval projects the run and dispatches `TICK` with `autoAdvanceAllowed = visible && (projector off or connected)`. Non-tick actions checkpoint immediately; ticks checkpoint when at least 1 000 ms has passed since the last checkpoint. `finishRun` stores the summary according to the teacher's keep-history choice. Keyboard shortcuts (`Space`, `N`, `F`, `Escape`) are ignored inside inputs, textareas, selects, dialogs and repeated controls.

The run screen (`ui/RunView.tsx`) is the only place private notes are rendered. `SummaryPanel` shows planned vs actual time, stages touched, skipped count, extended time and every attempt including its outcome and adjustments.

### Desktop shell (`electron/main.cjs`)

CommonJS main process; no preload script is needed because the renderer uses no Node APIs. It loads `dist/index.html` from the packaged app, applies the security policy described in [SECURITY.md](../SECURITY.md), and supports `--smoke` for CI: it loads the real bundle, waits for the app shell to render, prints `SMOKE_OK {...}` and exits 0, or prints `SMOKE_FAIL` and exits 1. `electron-builder.yml` packages `dist/`, `electron/` and `package.json` with production dependencies omitted from the asar because React is already bundled.

## Data flow examples

**Expiry in automatic mode with projector connected**

1. Interval tick → `applyAction(run, { type: 'TICK', at, autoAdvanceAllowed: true })`.
2. Reducer detects zero remaining for the active attempt and emits an `expired` effect once.
3. Because `autoAdvanceAllowed`, `settings.autoAdvance`, and the stage is not last, the reducer arms the next stage as `ready` and emits `stageChanged` (`reason: 'auto'`) and `autoAdvanced: true`.
4. `App.tsx` plays the stage cue, sets the auto-advance notice, checkpoints, and publishes a new snapshot. The projector shows the new stage title and clock.

**Reload mid-run**

1. `loadActiveRun` returns a stored `running` run.
2. `restoreRun(run, now, 'reload')` folds no uncertain time, marks `paused`, sets `interruption: 'reload'`, bumps the revision and records an `INTERRUPTED` event.
3. The teacher sees the interrupted banner and **Resume**; nothing ticks until resumed.

**Import in merge mode**

1. File text → `previewBackup` (5 MB limit, schema, duplicates, counts, demo references) → `ImportPreview`.
2. Teacher confirms → `applyImport(stored, backup, 'merge', now)` remaps template and stage IDs and forces demo entries to ordinary custom lessons.
3. New templates are saved; summaries are added with `putSummary` up to the limit. Existing data is never overwritten.
