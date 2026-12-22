import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { AudioEngine, DEFAULT_SOUND, SOUND_CUES, SOUND_IDS, isSoundId } from '../src/audio/audio';
import { DiscontinuityDetector } from '../src/clock/clock';
import {
  applyImport,
  buildBackup,
  buildPrintableSchedule,
  csvCell,
  previewBackup,
  serializeBackup,
  summariesToCsv,
} from '../src/domain/export';
import { applyAction, createChainRun, createQuickRun, createRunFromTemplate } from '../src/domain/reducer';
import { DEMO_IDS, getDemoTemplates, type SupportedLocale } from '../src/domain/samples';
import { DEFAULT_SETTINGS, makeStage } from '../src/domain/template';
import { summaryFromRun } from '../src/domain/timing';
import { LIMITS, type Run, type Stage, type Template } from '../src/domain/types';
import { createTranslator, formatClockWords, LOCALES, messagesFor, SOUND_LABELS } from '../src/i18n';
import { createProjectorSnapshot, isValidProjectorSnapshot, PROJECTOR_CHANNEL, ProjectorReceiver, randomProjectorToken, type ProjectorSnapshot } from '../src/projector/protocol';
import { ActiveRunExistsError, MemoryBackend, StorageConflictError, StorageLimitError } from '../src/storage/backend';
import { IndexedDbBackend } from '../src/storage/indexeddb';
import { STORAGE_KEYS, TempoRepository } from '../src/storage/repository';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let counter = 0;
function uid(): string {
  counter += 1;
  return `50000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

function stage(title: string, durationMs: number, extra: Partial<Stage> = {}): Stage {
  return makeStage({ id: uid(), title, instructions: `${title} instructions`, durationMs, kind: 'custom', ...extra });
}

function template(title: string, stages: Stage[], overrides: Partial<Template> = {}): Template {
  return {
    id: uid(),
    title,
    stages,
    settings: { ...DEFAULT_SETTINGS },
    builtin: false,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

function quickRun(at = 0): Run {
  const run = createQuickRun(60_000, 'countdown', false, { mono: at, wall: 1_765_000_000_000 + at });
  return applyAction(run, { type: 'START', at: { mono: at + 10, wall: 1_765_000_000_010 } }).run;
}

/** Runs `fn` with an IndexedDB database name unique to this call. */
async function withCleanIndexedDb(name: string, fn: (backend: IndexedDbBackend) => Promise<void>): Promise<void> {
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
  // The backend uses a fixed database name, so tests clear it through its own API.
  const backend = new IndexedDbBackend();
  await backend.clearAll();
  await fn(backend);
  await backend.clearAll();
}

describe('storage: templates and demos', () => {
  it('merges demo overrides with bundled demos and keeps custom templates newest-first', async () => {
    const backend = new MemoryBackend();
    const repo = new TempoRepository(backend);
    const older = template('Older lesson', [stage('A', 60_000)], { updatedAt: 1_000 });
    const newer = template('Newer lesson', [stage('B', 60_000)], { updatedAt: 5_000 });
    // Write directly so the stored updatedAt values stay distinct and deterministic.
    await backend.putTemplate(older, LIMITS.maxTemplates);
    await backend.putTemplate(newer, LIMITS.maxTemplates);
    const editedOral = getDemoTemplates('en-GB')[0];
    editedOral.title = 'My edited oral lesson';
    editedOral.updatedAt = 9_999;
    await repo.saveTemplate(editedOral);

    const effective = await repo.effectiveTemplates('en-GB');
    expect(effective.map((item) => item.title)).toEqual(['My edited oral lesson', 'Revision · 15-minute session', 'Newer lesson', 'Older lesson']);
    expect(effective.filter((item) => item.demoKey === undefined).map((item) => item.title)).toEqual(['Newer lesson', 'Older lesson']);

    // A stored override is keyed by the stable demo ID, so the teacher's edit
    // replaces that demo in either language; the other demo stays localized.
    const zh = await repo.effectiveTemplates('zh-Hans');
    expect(zh[0].title).toBe('My edited oral lesson');
    expect(zh[1].title).toBe('复习 · 15分钟课堂');
  });

  it('resets demos without deleting any user template', async () => {
    const repo = new TempoRepository(new MemoryBackend());
    const mine = template('My lesson', [stage('A', 60_000)]);
    await repo.saveTemplate(mine);
    const edited = getDemoTemplates('en-GB')[0];
    edited.title = 'Changed';
    await repo.saveTemplate(edited);

    await repo.resetDemoTemplates();
    const effective = await repo.effectiveTemplates('en-GB');
    expect(effective.map((item) => item.title)).toEqual(['Oral English · 40-minute lesson', 'Revision · 15-minute session', 'My lesson']);
  });

  it('refuses to delete bundled demo IDs but deletes custom templates', async () => {
    const backend = new MemoryBackend();
    const repo = new TempoRepository(backend);
    const mine = template('Custom', [stage('A', 60_000)]);
    await repo.saveTemplate(mine);
    await expect(repo.deleteTemplate(DEMO_IDS[0])).rejects.toThrow(/demo/i);
    await repo.deleteTemplate(mine.id);
    expect(await backend.listTemplates()).toEqual([]);
  });

  it('rejects invalid templates and enforces the template limit', async () => {
    const repo = new TempoRepository(new MemoryBackend());
    const invalid = template('Bad', [stage('Too long', LIMITS.stageMaxMs + 1_000)]);
    await expect(repo.saveTemplate(invalid)).rejects.toThrow();

    for (let i = 0; i < LIMITS.maxTemplates; i += 1) {
      await repo.saveTemplate(template(`Lesson ${i}`, [stage('A', 60_000)]));
    }
    await expect(repo.saveTemplate(template('One too many', [stage('A', 60_000)]))).rejects.toThrow(StorageLimitError);
  });

  it('surfaces write failures without corrupting stored state', async () => {
    const backend = new MemoryBackend();
    const repo = new TempoRepository(backend);
    const mine = template('Safe', [stage('A', 60_000)]);
    await repo.saveTemplate(mine);
    backend.failWrites = true;
    await expect(repo.saveTemplate(template('Lost', [stage('A', 60_000)]))).rejects.toThrow(/Simulated/);
    backend.failWrites = false;
    expect((await backend.listTemplates()).map((item) => item.title)).toEqual(['Safe']);
  });
});

describe('storage: run persistence, conflicts and recovery', () => {
  it('allows only one active run at a time', async () => {
    const backend = new MemoryBackend();
    const repo = new TempoRepository(backend);
    const run = quickRun();
    await repo.startRun(run);
    await expect(repo.startRun(quickRun(50))).rejects.toThrow(ActiveRunExistsError);
    expect((await repo.loadActiveRun({ mono: 100, wall: 1 })).run?.id).toBe(run.id);
  });

  it('rejects an older revision overwriting a newer checkpoint', async () => {
    const backend = new MemoryBackend();
    const repo = new TempoRepository(backend);
    const run = quickRun();
    await repo.startRun(run);
    const newer = { ...run, revision: run.revision + 5 };
    await repo.saveCheckpoint(newer);
    await expect(repo.saveCheckpoint({ ...run, revision: run.revision + 2 })).rejects.toThrow(StorageConflictError);
    expect((await backend.loadActiveRun())?.revision).toBe(newer.revision);
  });

  it('restores a running checkpoint as paused after reload and keeps the audit trail', async () => {
    const repo = new TempoRepository(new MemoryBackend());
    const lesson = template('Reload lesson', [stage('One', 60_000), stage('Two', 60_000)]);
    const started = applyAction(createRunFromTemplate(lesson, { mono: 0, wall: 1_000 }), { type: 'START', at: { mono: 1_000, wall: 2_000 } }).run as Run;
    await repo.startRun(started);

    const loaded = await repo.loadActiveRun({ mono: 20_000, wall: 21_000 });
    expect(loaded.restored).toBe(true);
    expect(loaded.run?.status).toBe('paused');
    expect(loaded.run?.interruption).toBe('reload');
    // The single attempt from before the reload is preserved and can be resumed.
    expect(loaded.run?.attempts).toHaveLength(1);
    expect(loaded.run?.attempts[0].id).toBe(started.attempts[0].id);
    expect(loaded.run?.revision).toBe(started.revision + 1);
    const resumed = applyAction(loaded.run as Run, { type: 'RESUME', at: { mono: 20_100, wall: 21_100 } });
    expect(resumed.run.status).toBe('running');
    expect(resumed.run.interruption).toBeNull();
  });

  it('finishes a run, stores the summary and clears the active slot', async () => {
    const repo = new TempoRepository(new MemoryBackend());
    const run = quickRun();
    await repo.startRun(run);
    const ended = applyAction(run, { type: 'END', at: { mono: 15_000, wall: 1_765_000_015_000 } }).run as Run;
    const summary = await repo.finishRun(ended, true);
    expect(summary.id).toBe(ended.id);
    expect(summary.actualMs).toBeGreaterThan(0);
    expect(await repo.loadActiveRun({ mono: 0, wall: 0 })).toMatchObject({ run: null });
    expect((await repo.listSummaries()).map((item) => item.id)).toEqual([summary.id]);
  });

  it('enforces the saved-summary limit for finishRun and putSummary', async () => {
    const backend = new MemoryBackend();
    const repo = new TempoRepository(backend);
    const run = quickRun();
    const base = summaryFromRun(applyAction(run, { type: 'END', at: { mono: 5_000, wall: 1_765_000_005_000 } }).run);
    for (let i = 0; i < LIMITS.maxRunSummaries; i += 1) await repo.putSummary({ ...base, id: `summary-${i}` });
    await expect(repo.putSummary({ ...base, id: 'one-too-many' })).rejects.toThrow(StorageLimitError);
    // Overwriting an existing summary is still allowed at the limit.
    await expect(repo.putSummary({ ...base, id: 'summary-0' })).resolves.toBeUndefined();
  });

  it('persists templates, runs, summaries and metadata in IndexedDB with the same guarantees', async () => {
    await withCleanIndexedDb('tempo-platform-test', async (backend) => {
      const repo = new TempoRepository(backend);
      const lesson = template('Indexed lesson', [stage('One', 60_000), stage('Two', 120_000)]);
      await repo.saveTemplate(lesson);
      expect((await backend.listTemplates()).map((item) => item.title)).toEqual(['Indexed lesson']);

      // Survives a brand-new backend instance (a reload in the browser).
      const reopened = new TempoRepository(new IndexedDbBackend());
      const effective = await reopened.effectiveTemplates('en-GB');
      expect(effective.map((item) => item.title)).toContain('Indexed lesson');

      const run = applyAction(createRunFromTemplate(lesson, { mono: 0, wall: 1_000 }), { type: 'START', at: { mono: 100, wall: 1_100 } }).run as Run;
      await reopened.startRun(run);
      await expect(reopened.startRun(quickRun(200))).rejects.toThrow(ActiveRunExistsError);
      await reopened.saveCheckpoint({ ...run, revision: run.revision + 3 });
      await expect(reopened.saveCheckpoint(run)).rejects.toThrow(StorageConflictError);

      const restored = await new TempoRepository(new IndexedDbBackend()).loadActiveRun({ mono: 9_000, wall: 9_000 });
      expect(restored.restored).toBe(true);
      expect(restored.run?.status).toBe('paused');

      const ended = applyAction({ ...run, revision: run.revision + 3 }, { type: 'END', at: { mono: 7_000, wall: 8_000 } }).run as Run;
      const summary = await reopened.finishRun(ended, true);
      expect((await reopened.listSummaries())[0].id).toBe(summary.id);
      expect(await reopened.loadActiveRun({ mono: 0, wall: 0 })).toMatchObject({ run: null });

      await reopened.setMeta('tempo.example', { ok: true });
      expect(await new TempoRepository(new IndexedDbBackend()).getMeta('tempo.example')).toEqual({ ok: true });

      await reopened.clearAll();
      expect(await backend.listTemplates()).toEqual([]);
      expect(await reopened.listSummaries()).toEqual([]);
    });
  });
});

describe('export, import and print', () => {
  const lesson = (): Template => template('Import me', [stage('Intro', 60_000, { privateNote: 'SECRET-NOTE' }), stage('Main', 120_000, { instructions: '<b>Careful</b> & kind' })]);

  it('round-trips a backup and previews it accurately', () => {
    const source = lesson();
    const summary = summaryFromRun(applyAction(quickRun(), { type: 'END', at: { mono: 15_000, wall: 1_765_000_015_000 } }).run);
    const text = serializeBackup(buildBackup([source], [summary], new Date('2026-12-21T10:00:00Z')));
    const preview = previewBackup(text);
    expect(preview.ok).toBe(true);
    expect(preview.errors).toEqual([]);
    expect(preview).toMatchObject({ templateCount: 1, stageCount: 2, totalDurationMs: 180_000, summaryCount: 1, demoOverrides: 0 });
    expect(preview.bytes).toBe(new TextEncoder().encode(text).byteLength);
    expect(preview.backup?.templates[0].title).toBe('Import me');
  });

  it('rejects malformed, oversized, unknown-version and non-Tempo JSON', () => {
    expect(previewBackup('{ not json').errors[0]).toMatch(/not valid JSON/);
    expect(previewBackup('[]').ok).toBe(false);
    expect(previewBackup(JSON.stringify({ app: 'tempo', version: 2, exportedAt: new Date().toISOString(), templates: [] })).errors.join(' ')).toMatch(/Unsupported backup version/);
    expect(previewBackup(JSON.stringify({ app: 'other', version: 1, exportedAt: new Date().toISOString(), templates: [] })).ok).toBe(false);
    const huge = JSON.stringify({ app: 'tempo', version: 1, exportedAt: new Date().toISOString(), templates: [], pad: 'x'.repeat(1024) });
    expect(previewBackup(huge, 512).errors.join(' ')).toMatch(/limit is 5 MB/);
    expect(() => serializeBackup(buildBackup([lesson()], undefined), 10)).toThrow(/limit/);
  });

  it('rejects duplicate IDs, invalid durations, excess counts and broken demo references', () => {
    const a = lesson();
    const b = lesson();
    b.id = a.id;
    const dupTemplates = JSON.parse(JSON.stringify(buildBackup([a, b], undefined)));
    expect(previewBackup(JSON.stringify(dupTemplates)).errors.join(' ')).toMatch(/duplicates another template/);

    const dupStages = lesson();
    dupStages.stages[1].id = dupStages.stages[0].id;
    expect(previewBackup(JSON.stringify(buildBackup([dupStages], undefined))).errors.join(' ')).toMatch(/stage ids/i);

    const badDuration = lesson();
    badDuration.stages[0].durationMs = 500;
    expect(previewBackup(JSON.stringify(buildBackup([badDuration], undefined))).errors.join(' ')).toMatch(/duration/i);

    const tooLong = lesson();
    tooLong.stages[0].durationMs = LIMITS.stageMaxMs + 1;
    expect(previewBackup(JSON.stringify(buildBackup([tooLong], undefined))).ok).toBe(false);

    const brokenDemo = lesson();
    brokenDemo.demoKey = 'oralEnglish40';
    expect(previewBackup(JSON.stringify(buildBackup([brokenDemo], undefined))).errors.join(' ')).toMatch(/unknown bundled demo/);

    const realDemoEdit = getDemoTemplates('en-GB')[0];
    expect(previewBackup(JSON.stringify(buildBackup([realDemoEdit], undefined))).demoOverrides).toBe(1);

    const many = Array.from({ length: LIMITS.maxTemplates + 1 }, (_, i) => template(`T${i}`, [stage('A', 60_000)]));
    const oversized = { app: 'tempo', version: 1, exportedAt: new Date().toISOString(), templates: many };
    expect(previewBackup(JSON.stringify(oversized)).errors.join(' ')).toMatch(/limit is 100/);
  });

  it('merges with remapped IDs and never overwrites existing templates', () => {
    const existing = template('Existing', [stage('A', 60_000)]);
    const incoming = lesson();
    const backup = buildBackup([incoming], undefined).templates;
    const result = applyImport([existing], { app: 'tempo', version: 1, exportedAt: new Date().toISOString(), templates: backup }, 'merge', 42_000);
    expect(result.templates).toHaveLength(1);
    const merged = result.templates[0];
    expect(merged.id).not.toBe(incoming.id);
    expect(merged.stages.every((item) => !incoming.stages.some((orig) => orig.id === item.id))).toBe(true);
    expect(merged.builtin).toBe(false);
    expect(merged.demoKey).toBeUndefined();
    expect(merged.createdAt).toBe(42_000);
    expect(merged.stages.map((item) => item.privateNote)).toEqual(incoming.stages.map((item) => item.privateNote));
    expect(result.summariesReplace).toBe(false);
  });

  it('replaces everything only in replace mode and refuses to exceed the limit', () => {
    const current = template('Existing', [stage('A', 60_000)]);
    const incoming = lesson();
    const next = template('Demo replacement', [stage('B', 60_000)], { demoKey: 'revision15', id: DEMO_IDS[1], builtin: true });
    const backup = { app: 'tempo' as const, version: 1 as const, exportedAt: new Date().toISOString(), templates: [incoming, next] };
    const replaced = applyImport([current], backup, 'replace', 7_000);
    expect(replaced.templates.map((item) => item.title)).toEqual(['Import me', 'Demo replacement']);
    expect(replaced.templates[0].id).toBe(incoming.id);
    expect(replaced.summariesReplace).toBe(false);

    const many = Array.from({ length: LIMITS.maxTemplates + 1 }, (_, i) => template(`T${i}`, [stage('A', 60_000)]));
    expect(() => applyImport([current], { app: 'tempo', version: 1, exportedAt: new Date().toISOString(), templates: many }, 'replace')).toThrow(/limit/);
    expect(() => applyImport(many, { app: 'tempo', version: 1, exportedAt: new Date().toISOString(), templates: [incoming] }, 'merge')).toThrow(/limit/);
  });

  it('opens count-up templates as countdown with a warning', () => {
    const countUp = template('Weird', [stage('A', 60_000)], { settings: { ...DEFAULT_SETTINGS, mode: 'countUp' } });
    const preview = previewBackup(JSON.stringify(buildBackup([countUp], undefined)));
    expect(preview.ok).toBe(true);
    expect(preview.warnings.join(' ')).toMatch(/count-up/);
    const applied = applyImport([], { app: 'tempo', version: 1, exportedAt: new Date().toISOString(), templates: [countUp] }, 'merge');
    expect(applied.templates[0].settings.mode).toBe('countdown');
  });

  it('neutralises spreadsheet formulas in CSV cells and rounds-trips quotes and newlines', () => {
    for (const dangerous of ['=SUM(A1)', '+1-1', '-2+3', '@import', '\tcmd', '  =cmd']) {
      const cell = csvCell(dangerous);
      expect(cell.startsWith('"\'')).toBe(true);
    }
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell('say "hello"')).toBe('"say ""hello"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(1234)).toBe('"1234"');

    const run = quickRun();
    const ended = applyAction(run, { type: 'END', at: { mono: 12_000, wall: 1_765_000_012_000 } }).run;
    const csv = summariesToCsv([{ ...summaryFromRun(ended), title: '=HYPERLINK("http://x")' }]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toContain('"title"');
    expect(lines[1].startsWith('"\'=HYPERLINK(""http://x"")"')).toBe(true);
    // No cell in the data row begins with a raw formula trigger.
    for (const cell of lines[1].split('","')) {
      expect(cell.replace(/^"/, '')).not.toMatch(/^[=+\-@\t\r]/);
    }
  });

  it('builds a printable schedule that omits private notes and escapes HTML in both locales', () => {
    for (const locale of LOCALES as readonly SupportedLocale[]) {
      const templateToPrint = lesson();
      templateToPrint.stages[0].privateNote = 'SECRET-NOTE <script>alert(1)</script>';
      const html = buildPrintableSchedule(templateToPrint, locale);
      expect(html).not.toContain('SECRET-NOTE');
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).toContain('&lt;b&gt;Careful&lt;/b&gt; &amp; kind');
      expect(html).toContain('Import me');
      expect(html).toContain(locale === 'zh-Hans' ? '课堂活动安排' : 'Lesson schedule');
      expect(html).toContain(locale === 'zh-Hans' ? 'lang="zh-Hans"' : 'lang="en-GB"');
      expect(html).toMatch(/@media print/);
    }
  });
});

describe('projector protocol', () => {
  const SECRET = 'PRIVATE-TEACHER-NOTE-DO-NOT-LEAK';

  function demoRun(): Run {
    const oral = getDemoTemplates('en-GB')[0];
    oral.stages[0].privateNote = SECRET;
    const run = createRunFromTemplate(oral, { mono: 0, wall: 1_000 });
    return applyAction(run, { type: 'START', at: { mono: 100, wall: 1_100 } }).run;
  }

  it('never includes private notes in snapshot fields or serialized messages', () => {
    const snapshot = createProjectorSnapshot(demoRun(), 1, 5_000);
    expect(JSON.stringify(snapshot)).not.toContain(SECRET);
    expect(Object.keys(snapshot)).not.toContain('privateNote');
    expect('privateNote' in snapshot).toBe(false);
    for (const item of Object.values(snapshot)) {
      expect(String(item)).not.toContain(SECRET);
    }
    expect(isValidProjectorSnapshot(snapshot)).toBe(true);
  });

  it('shows instructions and next title only when the teacher enabled them', () => {
    const run = demoRun();
    const shown = createProjectorSnapshot(run, 1, 5_000);
    expect(shown.instructions).toContain('Answer in a full sentence.');
    expect(shown.nextTitle).toBe('Vocabulary');

    const hiddenRun: Run = {
      ...run,
      settings: { ...run.settings, showInstructions: false, showNextTitle: false, showTimer: false },
    };
    const hidden = createProjectorSnapshot(hiddenRun, 1, 5_000);
    expect(hidden.instructions).toBe('');
    expect(hidden.nextTitle).toBeNull();
    expect(hidden.showTimer).toBe(false);
    expect(hidden.showInstructions).toBe(false);
    expect(hidden.showNextTitle).toBe(false);
  });

  it('rejects snapshots with extra fields, bad clocks or out-of-range values', () => {
    const good = createProjectorSnapshot(demoRun(), 1, 5_000);
    const withExtra = { ...good, privateNote: SECRET };
    expect(isValidProjectorSnapshot(withExtra)).toBe(false);
    expect(isValidProjectorSnapshot({ ...good, clock: 'banana' })).toBe(false);
    expect(isValidProjectorSnapshot({ ...good, progress: 1.5 })).toBe(false);
    expect(isValidProjectorSnapshot({ ...good, stageIndex: good.stageCount })).toBe(false);
    expect(isValidProjectorSnapshot({ ...good, title: 'x'.repeat(LIMITS.titleMax + 1) })).toBe(false);
    expect(isValidProjectorSnapshot({ ...good, seq: 0 })).toBe(false);
    const missing = { ...good } as Record<string, unknown>;
    delete missing.showNextTitle;
    expect(isValidProjectorSnapshot(missing)).toBe(false);
  });

  it('rejects wrong tokens, replays and mutations, and accepts increasing snapshots', () => {
    const receiver = new ProjectorReceiver('token-AAAAAAAAAAAAAAAA');
    const snapshot = createProjectorSnapshot(demoRun(), 1, 5_000);
    const wrap = (value: ProjectorSnapshot, token = 'token-AAAAAAAAAAAAAAAA') => ({ channel: PROJECTOR_CHANNEL, kind: 'snapshot', token, snapshot: value });

    const reasonOf = (result: ReturnType<ProjectorReceiver['receive']>) => (result.accepted ? 'accepted' : result.reason);
    expect(receiver.receive(wrap(snapshot, 'token-WRONGWRONGWRONGW'), 5_000).accepted).toBe(false);
    const first = receiver.receive(wrap(snapshot), 5_000);
    expect(first.accepted).toBe(true);
    expect(first.stale).toBe(false);
    expect(reasonOf(receiver.receive(wrap(snapshot), 5_100))).toBe('stale-or-duplicate-sequence');
    expect(receiver.receive(wrap({ ...snapshot, seq: 2, title: 'Updated' }), 5_200).snapshot?.title).toBe('Updated');

    // Archived/older snapshots and forged timestamps never travel backwards.
    const replayed = receiver.receive(wrap({ ...snapshot, seq: 1, title: 'Old' }), 5_300);
    expect(replayed.accepted).toBe(false);
    expect(replayed.snapshot?.title).toBe('Updated');

    const raw = wrap({ ...snapshot, seq: 3 } as ProjectorSnapshot);
    (raw.snapshot as unknown as Record<string, unknown>).title = 'x'.repeat(500);
    expect(reasonOf(receiver.receive(raw, 5_400))).toBe('invalid-or-wrong-token');
  });

  it('becomes stale after three seconds without a valid message and recovers on the next one', () => {
    const receiver = new ProjectorReceiver('token-BBBBBBBBBBBBBBBB');
    const snapshot = createProjectorSnapshot(demoRun(), 1, 0);
    const message = { channel: PROJECTOR_CHANNEL, kind: 'snapshot' as const, token: 'token-BBBBBBBBBBBBBBBB', snapshot };
    expect(receiver.receive(message, 1_000).stale).toBe(false);
    expect(receiver.receive({ channel: PROJECTOR_CHANNEL, kind: 'heartbeat', token: 'token-BBBBBBBBBBBBBBBB', seq: 1 }, 3_000).stale).toBe(false);
    expect(receiver.tick(6_000).stale).toBe(false);
    expect(receiver.tick(6_001).stale).toBe(true);
    expect(receiver.receive({ channel: PROJECTOR_CHANNEL, kind: 'heartbeat', token: 'token-BBBBBBBBBBBBBBBB', seq: 1 }, 7_000).stale).toBe(false);
    expect(receiver.tick(7_000).snapshot?.title).toBe('Warm-up');
  });

  it('treats bye as closed and ignores heartbeats after it', () => {
    const receiver = new ProjectorReceiver('token-CCCCCCCCCCCCCCCC');
    const snapshot = createProjectorSnapshot(demoRun(), 1, 0);
    const token = 'token-CCCCCCCCCCCCCCCC';
    receiver.receive({ channel: PROJECTOR_CHANNEL, kind: 'snapshot', token, snapshot }, 100);
    const bye = receiver.receive({ channel: PROJECTOR_CHANNEL, kind: 'bye', token }, 200);
    expect(bye.accepted).toBe(true);
    expect(receiver.tick(300).stale).toBe(true);
    expect(receiver.receive({ channel: PROJECTOR_CHANNEL, kind: 'heartbeat', token, seq: 5 }, 400).stale).toBe(true);
  });

  it('generates unguessable, URL-safe tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => randomProjectorToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
  });
});

describe('clock discontinuity detection', () => {
  it('flags gaps over five seconds, backwards monotonic time and wall-clock jumps, but not ordinary ticks', () => {
    const detector = new DiscontinuityDetector();
    expect(detector.observe({ mono: 0, wall: 1_000 })).toBeNull();
    expect(detector.observe({ mono: 17, wall: 1_017 })).toBeNull();
    expect(detector.observe({ mono: 1_016, wall: 2_016 })).toBeNull();
    expect(detector.observe({ mono: 6_017, wall: 7_017_000 })).toMatchObject({ reason: 'clock-jump' });
    detector.reset();
    detector.observe({ mono: 10_000, wall: 50_000 });
    expect(detector.observe({ mono: 15_017, wall: 55_017 })).toMatchObject({ reason: 'suspension' });
    detector.reset();
    detector.observe({ mono: 20_000, wall: 60_000 });
    expect(detector.observe({ mono: 19_000, wall: 61_000 })).toMatchObject({ reason: 'suspension' });
    detector.reset();
    detector.observe({ mono: 30_000, wall: 70_000 });
    expect(detector.observe({ mono: 31_500, wall: 71_500 })).toBeNull();
  });
});

describe('localisation parity', () => {
  const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(',');

  it('has the same message keys and placeholders in English and Simplified Chinese', () => {
    const en = messagesFor('en-GB');
    const zh = messagesFor('zh-Hans');
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(en[key].trim().length, `en-GB ${key}`).toBeGreaterThan(0);
      expect(zh[key].trim().length, `zh-Hans ${key}`).toBeGreaterThan(0);
      expect(placeholders(zh[key]), `placeholders for ${key}`).toBe(placeholders(en[key]));
    }
  });

  it('formats times, counts and dates in each locale without leaving English words in Chinese output', () => {
    expect(formatClockWords(2_400_000, 'en-GB')).toMatch(/^40\s*min/);
    expect(formatClockWords(2_400_000, 'zh-Hans')).toMatch(/40\s*分钟/);
    expect(formatClockWords(90_000, 'zh-Hans')).toMatch(/1\s*分\s*钟?\s*30\s*秒/);
    const zh = createTranslator('zh-Hans');
    expect(zh('stageOf', { n: 2, total: 6 })).toContain('2');
    expect(zh('stageOf', { n: 2, total: 6 })).not.toMatch(/stage of/i);
    const en = createTranslator('en-GB');
    expect(en('stageOf', { n: 2, total: 6 })).toBe('Stage 2 of 6');
  });
});

describe('desktop artifact contract', () => {
  const builder = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
  const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/desktop-release.yml'), 'utf8');

  /** Returns the indented block that belongs to a top-level YAML key. */
  const section = (yaml: string, key: string): string => {
    const lines = yaml.split('\n');
    const start = lines.findIndex((line) => line === `${key}:`);
    if (start < 0) return '';
    const block: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (/^\S/.test(line)) break;
      block.push(line);
    }
    return block.join('\n');
  };
  const artifactName = (key: string): string | undefined =>
    section(builder, key).match(/^\s+artifactName:\s*(\S+)\s*$/m)?.[1];

  it('declares the fixed installer names for Windows, macOS (both architectures) and Linux', () => {
    // Expand electron-builder macros for the exact target architectures.
    const expand = (pattern: string, os: string, arch: string, ext: string) =>
      pattern.replace('${os}', os).replace('${arch}', arch).replace('${ext}', ext);

    expect(expand(artifactName('win') ?? '', 'win', 'x64', 'exe')).toBe('Tempo-Windows-x64-Setup.exe');
    expect(expand(artifactName('mac') ?? '', 'mac', 'arm64', 'dmg')).toBe('Tempo-macOS-arm64.dmg');
    expect(expand(artifactName('mac') ?? '', 'mac', 'x64', 'dmg')).toBe('Tempo-macOS-x64.dmg');

    // electron-builder rewrites ${arch} for Linux packages (x86_64 for AppImage,
    // amd64 for .deb), so the Linux targets must use fixed names that do not
    // depend on ${arch}, or the release would not match the README links.
    expect(artifactName('appImage')).toBe('Tempo-Linux-x64.${ext}');
    expect(artifactName('deb')).toBe('Tempo-Linux-x64.${ext}');
    expect(expand(artifactName('appImage') ?? '', 'linux', 'x64', 'AppImage')).toBe('Tempo-Linux-x64.AppImage');
    expect(expand(artifactName('deb') ?? '', 'linux', 'x64', 'deb')).toBe('Tempo-Linux-x64.deb');
    expect(section(builder, 'linux')).not.toMatch(/artifactName:/);
  });

  it('ad-hoc signs the macOS app so Apple silicon builds can launch', () => {
    expect(section(builder, 'mac')).toMatch(/^\s+identity:\s*["']?-["']?\s*$/m);
  });

  it('desktop release workflow builds all three platforms on native runners and verifies them', () => {
    expect(workflow).toMatch(/workflow_dispatch:/);
    expect(workflow).toMatch(/tags:\s*\n\s*-\s*'v\*'/);
    // Candidate desktop builds run automatically on every push to main, so the
    // Actions tab shows installer builds without anyone pressing Run workflow.
    expect(workflow).toMatch(/branches:\s*\[main\]/);
    for (const runner of ['windows-latest', 'macos-15', 'macos-15-intel', 'ubuntu-latest']) expect(workflow).toContain(runner);
    for (const asset of [
      'Tempo-Windows-x64-Setup.exe',
      'Tempo-macOS-arm64.dmg',
      'Tempo-macOS-x64.dmg',
      'Tempo-Linux-x64.AppImage',
      'Tempo-Linux-x64.deb',
      'SHA256SUMS.txt',
    ]) expect(workflow).toContain(asset);
    // Smoke tests run the unpacked apps, including the projector check in --smoke.
    expect(workflow).toContain('release/win-unpacked/Tempo.exe --smoke');
    expect(workflow).toContain("find release -maxdepth 6 -type f -path '*Tempo.app/Contents/MacOS/Tempo'");
    expect(workflow).toContain('xvfb-run');
    expect(workflow).toMatch(/release\/linux-unpacked\/tempo .*--smoke/);
    // Checksums are generated and verified before anything is published, and an
    // existing release is never overwritten.
    expect(workflow).toContain('sha256sum "${EXPECTED[@]}" > SHA256SUMS.txt');
    expect(workflow).toContain('sha256sum -c SHA256SUMS.txt');
    expect(workflow).toContain('Refusing to overwrite it');
    expect(workflow).toMatch(/if: needs\.prepare\.outputs\.is_release == 'true'/);
    expect(workflow).toContain('gh release create "$TAG"');
    expect(workflow).toContain('needs: [prepare, checksums]');
  });

  it('ships the required icon and web assets', () => {
    for (const file of [
      'public/favicon.svg', 'public/icons/icon.svg', 'public/icons/icon-192.png', 'public/icons/icon-512.png',
      'public/icons/icon-maskable-512.png', 'public/icons/apple-touch-icon.png', 'public/manifest.webmanifest',
      'public/sw.js', 'desktop-assets/icon.png', 'marketing/hero.png', 'electron/main.cjs',
    ]) {
      expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(fs.statSync(path.join(ROOT, file)).size, file).toBeGreaterThan(100);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
    expect(manifest.start_url).toBe('/Tempo/');
    expect(manifest.display).toBe('standalone');
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(ROOT, 'public', icon.src)), icon.src).toBe(true);
    }
  });

  it('keeps the Electron renderer sandboxed and offline', () => {
    const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
    expect(main).toMatch(/contextIsolation:\s*true/);
    expect(main).toMatch(/nodeIntegration:\s*false/);
    expect(main).toMatch(/sandbox:\s*true/);
    expect(main).toMatch(/setWindowOpenHandler/);
    expect(main).toMatch(/action:\s*'deny'/);
    expect(main).toMatch(/setPermissionRequestHandler/);
    expect(main).toMatch(/callback\(false\)/);
    expect(main).toMatch(/--smoke/);
    // No remote origins are loaded by the shell.
    expect(main).not.toMatch(/loadURL\(\s*['"]https?:/);
    // The bundled app is served from a private standard scheme (one origin for
    // the teacher window and its projector, so BroadcastChannel works) and the
    // custom scheme is registered as privileged before the app is ready.
    expect(main).toMatch(/protocol\.registerSchemesAsPrivileged\(/);
    expect(main).toMatch(/standard:\s*true,\s*secure:\s*true/);
    expect(main).toContain("const APP_URL = `${APP_SCHEME}://${APP_HOST}/index.html`");
  });

  it('allows only the read-only projector popup in the desktop shell', () => {
    const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
    // A popup is allowed only when it is the app's own projector page...
    expect(main).toMatch(/function isProjectorUrl/);
    expect(main).toContain("parsed.searchParams.get('projector') === '1'");
    expect(main).toMatch(/if \(isProjectorUrl\(url\)\)\s*\{\s*return \{\s*action: 'allow'/);
    // ...with the same sandboxed renderer preferences as the main window.
    expect(main).toMatch(/overrideBrowserWindowOptions:\s*\{[\s\S]*?webPreferences: rendererPreferences\(\)/);
    // Everything else is denied, and every other web contents (including the
    // projector) cannot open further windows or navigate away.
    expect(main).toMatch(/return \{ action: 'deny' \};\s*\}\);/);
    expect(main).toMatch(/setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
    expect(main).toContain("url.startsWith(`${APP_SCHEME}://`)");
  });
});

describe('README screenshots', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

  it('shows the hero image and a Screenshots gallery right after the download badges', () => {
    const hero = readme.indexOf('marketing/hero.png');
    const gallery = readme.indexOf('## Screenshots');
    const firstFeature = readme.indexOf('## What Tempo does');
    expect(hero).toBeGreaterThan(-1);
    expect(gallery).toBeGreaterThan(hero);
    expect(firstFeature).toBeGreaterThan(gallery);
    // Captioned tables of real screenshots (three or four columns), like Scatter.
    const tables = readme.slice(gallery, firstFeature).split('\n\n').filter((block) => block.includes('docs/screenshots/'));
    expect(tables.length).toBeGreaterThanOrEqual(2);
    for (const table of tables) {
      const rows = table.trim().split('\n');
      const header = rows[0].split('|').filter((cell) => cell.trim()).length;
      expect([3, 4]).toContain(header);
      expect(rows[2].split('|').filter((cell) => cell.trim()).length).toBe(header);
    }
    expect(readme).toContain('npm run capture:screenshots');
  });

  it('links only screenshots that exist in docs/screenshots/', () => {
    // Markdown image links may carry a quoted title after the path.
    const linked = [...readme.matchAll(/\]\((docs\/screenshots\/[^)\s]+)(?:\s+"[^"]*")?\)/g)].map((match) => match[1]);
    expect(linked.length).toBeGreaterThanOrEqual(9);
    for (const relative of linked) {
      const file = path.join(ROOT, relative);
      expect(fs.existsSync(file), relative).toBe(true);
      expect(fs.statSync(file).size, relative).toBeGreaterThan(8_000);
    }
    // Every captured screenshot is shown in the README.
    const onDisk = fs.readdirSync(path.join(ROOT, 'docs', 'screenshots')).filter((name) => name.endsWith('.jpg'));
    expect(onDisk.length).toBe(linked.length);
    for (const name of onDisk) expect(linked).toContain(`docs/screenshots/${name}`);
  });

  it('capture script writes the files the README embeds', () => {
    const script = fs.readFileSync(path.join(ROOT, 'scripts', 'capture-screenshots.mjs'), 'utf8');
    expect(script).toContain("path.join(root, 'docs', 'screenshots')");
    expect(script).toMatch(/type: 'jpeg'/);
    const named = [...script.matchAll(/shoot\([a-zA-Z]+, '(\d\d-[a-z0-9-]+)'\)/g)].map((match) => match[1]);
    for (const name of named) expect(readme).toContain(`docs/screenshots/${name}.jpg`);
  });
});

describe('marketing hero', () => {
  it('keeps the headline clear of the clock panel and the note text inside its pill', async () => {
    // The hero is rendered from SVG on whichever machine runs generate:assets,
    // so the fallback font decides the text width. These checks guard the
    // measured layout against a headline that runs under the clock panel.
    const { data, info } = await sharp(path.join(ROOT, 'marketing', 'hero.png')).raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(1600);
    expect(info.height).toBe(900);
    const rgb = (x: number, y: number): [number, number, number] => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    const lum = (x: number, y: number): number => {
      const [r, g, b] = rgb(x, y);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    // Gutter between the text column and the clock panel (panel starts at x = 960) stays plain background.
    let gutterInk = 0;
    for (let y = 200; y < 480; y += 1) {
      for (let x = 904; x < 956; x += 1) if (lum(x, y) < 140) gutterInk += 1;
    }
    expect(gutterInk, 'headline ink in the gutter before the clock panel').toBe(0);

    // The headline is still large in the left column (guards against shrinking it to nothing).
    let headlineInk = 0;
    for (let y = 250; y < 340; y += 1) {
      for (let x = 96; x < 880; x += 4) if (lum(x, y) < 100) headlineInk += 1;
    }
    expect(headlineInk, 'headline ink in the left column').toBeGreaterThan(400);

    // Every row of the "PRIVATE TEACHER NOTE" text (inside the pill's band) has pill background
    // (warm dark) 6 px to the left and right of the text; the clock panel behind it is cool dark.
    let textRows = 0;
    for (let y = 726; y < 766; y += 1) {
      let min = 1600;
      let max = -1;
      // Stay inside the panel (it begins at x = 960) so the paper margin beside its edge is never read as ink.
      for (let x = 1004; x < 1460; x += 1) {
        if (lum(x, y) > 170) {
          min = Math.min(min, x);
          max = Math.max(max, x);
        }
      }
      if (max < 0) continue;
      textRows += 1;
      for (const probe of [min - 6, max + 6]) {
        const [r, , b] = rgb(probe, y);
        expect(r - b, `pill background at (${probe}, ${y})`).toBeGreaterThan(8);
      }
    }
    expect(textRows, 'rows containing the note label').toBeGreaterThan(10);
  });
});

describe('sounds, timer labels and clock-chain snapshots', () => {
  const ALL_CUES = ['expired', 'target', 'stage', 'complete'] as const;

  it('offers five distinct sounds, each with a synthesised bank for every cue', () => {
    expect([...SOUND_IDS]).toEqual(['chime', 'soft', 'bell', 'wood', 'beep']);
    expect(new Set(SOUND_IDS).size).toBe(SOUND_IDS.length);
    expect(DEFAULT_SOUND).toBe('chime');
    for (const id of SOUND_IDS) {
      expect(isSoundId(id), id).toBe(true);
      expect(SOUND_LABELS['en-GB'][id]?.trim().length, `en-GB ${id}`).toBeGreaterThan(0);
      expect(SOUND_LABELS['zh-Hans'][id]?.trim().length, `zh-Hans ${id}`).toBeGreaterThan(0);
      expect(Object.keys(SOUND_CUES[id]).sort()).toEqual([...ALL_CUES].sort());
      for (const cue of ALL_CUES) {
        const steps = SOUND_CUES[id][cue];
        expect(steps.length, `${id}.${cue}`).toBeGreaterThan(0);
        for (const step of steps) {
          expect(step.frequency, `${id}.${cue} frequency`).toBeGreaterThan(0);
          expect(step.durationMs, `${id}.${cue} duration`).toBeGreaterThan(0);
          expect(step.startMs, `${id}.${cue} start`).toBeGreaterThanOrEqual(0);
          expect(step.gain, `${id}.${cue} gain`).toBeGreaterThan(0);
          expect(step.gain, `${id}.${cue} gain`).toBeLessThanOrEqual(1);
        }
      }
    }
    for (const bad of ['', 'bell2', 'Chime', null, undefined, 7, {}]) expect(isSoundId(bad)).toBe(false);
    // The default chime keeps the original three-note expiry cue, and each sound is a different voice.
    expect(SOUND_CUES.chime.expired.map((step) => step.frequency)).toEqual([880, 880, 1174.66]);
    expect(new Set(SOUND_IDS.map((id) => JSON.stringify(SOUND_CUES[id].expired))).size).toBe(SOUND_IDS.length);
    expect(new Set(SOUND_IDS.map((id) => JSON.stringify(SOUND_CUES[id].complete))).size).toBe(SOUND_IDS.length);
  });

  it('selects the chosen sound, falls back to the chime for unknown ids, and fails silently without audio', () => {
    const engine = new AudioEngine();
    expect(engine.currentSound).toBe('chime');
    engine.setSound('soft');
    expect(engine.currentSound).toBe('soft');
    engine.setSound('wood');
    expect(engine.currentSound).toBe('wood');
    engine.setSound('not-a-sound' as never);
    expect(engine.currentSound).toBe('chime');
    // No AudioContext exists in the test runtime: cues fail quietly instead of throwing.
    expect(engine.play('expired')).toBe(false);
    expect(engine.test()).toBe(false);
    engine.setMuted(true);
    expect(engine.play('expired', 'bell')).toBe(false);
    engine.setMuted(false);
    engine.setVolume(0);
    expect(engine.play('expired', 'bell')).toBe(false);
    engine.setVolume(0.5);
    expect(engine.play('expired', 'unknown' as never)).toBe(false);
  });

  it('remembers the chosen sound as a preference', async () => {
    const repo = new TempoRepository(new MemoryBackend());
    expect(STORAGE_KEYS.sound).toBe('tempo.sound');
    expect(await repo.getMeta<string>(STORAGE_KEYS.sound)).toBeUndefined();
    await repo.setMeta(STORAGE_KEYS.sound, 'bell');
    expect(await repo.getMeta<string>(STORAGE_KEYS.sound)).toBe('bell');
    await repo.setMeta(STORAGE_KEYS.sound, 'wood');
    expect(await repo.getMeta<string>(STORAGE_KEYS.sound)).toBe('wood');
  });

  it('puts timer labels and chain titles in projector snapshots without exposing private notes', () => {
    const SECRET = 'PRIVATE-CHAIN-NOTE';
    const quick = createQuickRun(120_000, 'countdown', false, { mono: 0, wall: 1_000 }, undefined, '  Spelling test  ');
    const quickSnap = createProjectorSnapshot(quick, 1, 1_000);
    expect(quickSnap.title).toBe('Spelling test');
    expect(quickSnap.quick).toBe(true);
    expect(quickSnap.chain).toBe(false);
    expect(isValidProjectorSnapshot(quickSnap)).toBe(true);

    const chain = createChainRun([
      { label: 'Warm-up', durationMs: 180_000 },
      { label: 'Reading', durationMs: 300_000 },
      { label: '', durationMs: 600_000 },
    ], { mono: 0, wall: 1_000 }, 'Morning routine');
    chain.templateSnapshot.stages[0].privateNote = SECRET;
    const started = applyAction(chain, { type: 'START', at: { mono: 100, wall: 1_100 } }).run;
    expect(started.quick).toBe(false);
    expect(started.chain).toBe(true);
    const chainSnap = createProjectorSnapshot(started, 1, 2_000);
    expect(chainSnap.chain).toBe(true);
    expect(chainSnap.quick).toBe(false);
    expect(chainSnap.title).toBe('Warm-up');
    expect(chainSnap.nextTitle).toBe('Reading');
    expect(chainSnap.instructions).toBe('');
    expect(isValidProjectorSnapshot(chainSnap)).toBe(true);
    expect(JSON.stringify(chainSnap)).not.toContain(SECRET);

    // Snapshot validation requires the chain flag to be a boolean and rejects unknown fields.
    const missing = { ...chainSnap } as Record<string, unknown>;
    delete missing.chain;
    expect(isValidProjectorSnapshot(missing)).toBe(false);
    expect(isValidProjectorSnapshot({ ...chainSnap, chain: 'yes' })).toBe(false);
    expect(isValidProjectorSnapshot({ ...chainSnap, privateNote: SECRET })).toBe(false);

    // On the last clock the snapshot carries its own (fallback) name and no next title.
    let run = started;
    const at = (mono: number) => ({ mono, wall: 1_000 + mono });
    run = applyAction(run, { type: 'TICK', at: at(180_100), autoAdvanceAllowed: true }).run;
    run = applyAction(run, { type: 'TICK', at: at(480_100), autoAdvanceAllowed: true }).run;
    expect(run.stageIndex).toBe(2);
    const lastSnap = createProjectorSnapshot(run, 2, 480_200);
    expect(lastSnap.title).toBe('Clock 3');
    expect(lastSnap.nextTitle).toBeNull();
    expect(lastSnap.chain).toBe(true);
    expect(isValidProjectorSnapshot(lastSnap)).toBe(true);
  });
});
