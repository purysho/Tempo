import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine, DEFAULT_SOUND, isSoundId, type SoundId } from './audio/audio';
import { DiscontinuityDetector, createBrowserClock } from './clock/clock';
import {
  BackupError,
  applyImport,
  buildBackup,
  buildPrintableSchedule,
  previewBackup,
  serializeBackup,
  summariesToCsv,
  type ImportMode,
  type ImportPreview,
} from './domain/export';
import { applyAction, cleanLabel, createChainRun, createQuickRun, createRunFromTemplate } from './domain/reducer';
import { DEMO_IDS, getDemoTemplates, type SupportedLocale } from './domain/samples';
import { DEFAULT_SETTINGS, makeStage } from './domain/template';
import { projectRun, summaryFromRun } from './domain/timing';
import { LIMITS, type ChainClock, type DomainEffect, type Run, type RunAction, type RunSummary, type Template, type TimerMode } from './domain/types';
import { createTranslator, detectLocale, formatClockWords, persistLocale } from './i18n';
import { ProjectorHost, type ProjectorStatus } from './projector/host';
import { STORAGE_KEYS, TempoRepository, cloneAsNewTemplate, createBackend } from './storage/repository';
import { Editor } from './ui/Editor';
import { HistoryView } from './ui/HistoryView';
import { Home } from './ui/Home';
import { ConfirmDialog, Modal } from './ui/Modal';
import { BrandMark } from './ui/Dial';
import { RunView } from './ui/RunView';
import { SettingsView } from './ui/SettingsView';
import { downloadText, exitFullscreenIfActive, formatBytes, isFullscreenActive, isTypingTarget, toggleFullscreen } from './ui/helpers';
import type { ConfirmRequest, ThemeName } from './ui/types';

type ViewName = 'home' | 'run' | 'editor' | 'history' | 'settings';

interface EditorState {
  initial: Template;
  isNew: boolean;
  isDemoOverride: boolean;
}

interface ImportState {
  fileName: string;
  preview: ImportPreview;
  mode: ImportMode;
}

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const browserClock = createBrowserClock();

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preference persistence is best effort.
  }
}

function initialTheme(): ThemeName {
  const stored = readStored(STORAGE_KEYS.theme);
  if (stored === 'light' || stored === 'dark' || stored === 'contrast') return stored;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function isConflict(error: unknown): boolean {
  return error instanceof Error && (error as { code?: string }).code === 'REVISION_CONFLICT';
}

function isActiveRunExists(error: unknown): boolean {
  return error instanceof Error && (error as { code?: string }).code === 'ACTIVE_RUN_EXISTS';
}

function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('title', 'Tempo schedule');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.srcdoc = html;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      // Printing can be blocked by the host; the schedule stays readable in the frame.
    }
    window.setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

function timestampForFile(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
}

export default function App() {
  const repoRef = useRef<TempoRepository | null>(null);
  if (!repoRef.current) repoRef.current = new TempoRepository(createBackend());

  const [locale, setLocale] = useState<SupportedLocale>(() => detectLocale());
  const [theme, setTheme] = useState<ThemeName>(() => initialTheme());
  const [volume, setVolume] = useState(0.7);
  const [muted, setMuted] = useState(false);
  const [sound, setSound] = useState<SoundId>(() => {
    const stored = readStored(STORAGE_KEYS.sound);
    return isSoundId(stored) ? stored : DEFAULT_SOUND;
  });
  const [fullscreen, setFullscreen] = useState(false);
  const [keepSummaries, setKeepSummaries] = useState(true);
  const [storageOk, setStorageOk] = useState(true);
  const [ready, setReady] = useState(false);

  const [view, setView] = useState<ViewName>('home');
  const [templates, setTemplates] = useState<Template[]>(() => getDemoTemplates(detectLocale()));
  const [editedDemoIds, setEditedDemoIds] = useState<Set<string>>(new Set());
  const [templateVersion, setTemplateVersion] = useState(0);
  const [editorState, setEditorState] = useState<EditorState | null>(null);
  const [summaries, setSummaries] = useState<RunSummary[]>([]);

  const [run, setRun] = useState<Run | null>(null);
  const runRef = useRef<Run | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [flash, setFlash] = useState<'none' | 'expired' | 'target'>('none');
  const flashRef = useRef<'none' | 'expired' | 'target'>('none');
  const flashTimer = useRef<number | null>(null);
  const [autoAdvancedNotice, setAutoAdvancedNotice] = useState(false);
  const autoNoticeRef = useRef(false);
  const [storageError, setStorageError] = useState(false);
  const [storageConflict, setStorageConflict] = useState(false);

  const [projectorStatus, setProjectorStatus] = useState<ProjectorStatus>({ mode: 'off' });
  const hostRef = useRef<ProjectorHost | null>(null);

  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const confirmReqRef = useRef<ConfirmRequest | null>(null);
  confirmReqRef.current = confirmReq;

  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<number | null>(null);
  const [soundStatus, setSoundStatus] = useState<string | null>(null);
  const [importState, setImportState] = useState<ImportState | null>(null);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);

  const detectorRef = useRef(new DiscontinuityDetector(LIMITS.interruptionGapMs));
  const lastSavedRef = useRef(0);
  const keepRef = useRef(keepSummaries);
  keepRef.current = keepSummaries;
  const t = useMemo(() => createTranslator(locale), [locale]);
  const tRef = useRef(t);
  tRef.current = t;
  const templatesRef = useRef(templates);
  templatesRef.current = templates;

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 5_000);
  }, []);

  // ---- Preferences and document attributes ---------------------------------
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = locale === 'zh-Hans' ? 'zh-Hans' : 'en-GB';
    writeStored(STORAGE_KEYS.theme, theme);
    persistLocale(locale);
  }, [theme, locale]);

  useEffect(() => {
    audioEngine.setVolume(volume);
    audioEngine.setMuted(muted);
    audioEngine.setSound(sound);
  }, [volume, muted, sound]);

  // Keep the Full screen button in step with the browser (F key, Esc, OS controls).
  useEffect(() => {
    const sync = () => setFullscreen(isFullscreenActive());
    sync();
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  // Leaving the run view always exits full screen so navigation stays reachable.
  useEffect(() => {
    if (view !== 'run') void exitFullscreenIfActive();
  }, [view]);

  const applyStoredNumber = useCallback((value: number) => {
    setVolume(Math.min(1, Math.max(0, value)));
  }, []);

  // ---- Initial load: preferences, checkpoint restore, summaries -----------
  useEffect(() => {
    const repo = repoRef.current as TempoRepository;
    let cancelled = false;
    void (async () => {
      try {
        const storedKeep = await repo.getMeta<boolean>(STORAGE_KEYS.keepSummaries);
        if (!cancelled && typeof storedKeep === 'boolean') setKeepSummaries(storedKeep);
        const storedVolume = await repo.getMeta<number>(STORAGE_KEYS.volume);
        if (!cancelled && typeof storedVolume === 'number' && Number.isFinite(storedVolume)) applyStoredNumber(storedVolume);
        const storedMuted = await repo.getMeta<boolean>(STORAGE_KEYS.muted);
        if (!cancelled && typeof storedMuted === 'boolean') setMuted(storedMuted);
        const storedSound = await repo.getMeta<string>(STORAGE_KEYS.sound);
        if (!cancelled && isSoundId(storedSound)) setSound(storedSound);
        const restored = await repo.loadActiveRun(browserClock.sample());
        if (!cancelled && restored.run) {
          runRef.current = restored.run;
          setRun(restored.run);
          if (restored.restored) {
            flashRef.current = 'none';
            setFlash('none');
          }
        }
        const list = await repo.listSummaries();
        if (!cancelled) setSummaries(list);
      } catch {
        if (!cancelled) setStorageOk(false);
      } finally {
        if (!cancelled) {
          setReady(true);
          setNow(performance.now());
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyStoredNumber]);

  // ---- Templates for the current locale -----------------------------------
  useEffect(() => {
    const repo = repoRef.current as TempoRepository;
    let cancelled = false;
    void (async () => {
      try {
        const [list, stored] = await Promise.all([repo.effectiveTemplates(locale), repo.backend.listTemplates()]);
        if (cancelled) return;
        setTemplates(list);
        setEditedDemoIds(new Set(stored.filter((item) => (DEMO_IDS as readonly string[]).includes(item.id)).map((item) => item.id)));
        setStorageOk(true);
      } catch {
        if (!cancelled) setTemplates(getDemoTemplates(locale));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [locale, templateVersion]);

  // ---- Checkpointing and completion ---------------------------------------
  const persistCheckpoint = useCallback((nextRun: Run, force: boolean) => {
    const repo = repoRef.current as TempoRepository;
    const mono = performance.now();
    if (!force && mono - lastSavedRef.current < 1_000) return;
    lastSavedRef.current = mono;
    void repo.saveCheckpoint(structuredClone(nextRun)).catch((error: unknown) => {
      if (isConflict(error)) setStorageConflict(true);
      else setStorageError(true);
    });
  }, []);

  const finalizeRun = useCallback(async (nextRun: Run) => {
    const repo = repoRef.current as TempoRepository;
    const result = summaryFromRun(nextRun);
    try {
      await repo.finishRun(structuredClone(nextRun), keepRef.current);
      setStorageOk(true);
    } catch (error) {
      if (isConflict(error)) setStorageConflict(true);
      else setStorageError(true);
    }
    setSummary(result);
    try {
      setSummaries(await repo.listSummaries());
    } catch {
      // Summary list refresh is best effort.
    }
  }, []);

  const clearFlashTimer = useCallback(() => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = null;
  }, []);

  const dispatch = useCallback((action: RunAction) => {
    const current = runRef.current;
    if (!current) return;
    if (action.type !== 'TICK') audioEngine.unlock();
    if (action.type === 'START' || action.type === 'RESUME') {
      detectorRef.current.reset();
      detectorRef.current.observe(action.at);
    }
    const result = applyAction(current, action);
    if (result.run === current && result.effects.length === 0) return;

    runRef.current = result.run;
    setRun(result.run);
    setNow(performance.now());

    let nextFlash = flashRef.current;
    let autoNotice = autoNoticeRef.current;
    if (action.type !== 'TICK') {
      nextFlash = 'none';
      autoNotice = false;
    }
    let completed = false;
    const play = (kind: 'expired' | 'target' | 'stage' | 'complete') => {
      if (result.run.settings.soundEnabled) audioEngine.play(kind);
    };
    for (const effect of result.effects as DomainEffect[]) {
      if (effect.type === 'expired') {
        nextFlash = 'expired';
        play('expired');
      } else if (effect.type === 'targetReached') {
        nextFlash = 'target';
        play('target');
        clearFlashTimer();
        flashTimer.current = window.setTimeout(() => {
          flashRef.current = 'none';
          setFlash('none');
        }, 4_500);
      } else if (effect.type === 'stageChanged') {
        if (effect.reason !== 'auto') play('stage');
        if (effect.reason === 'auto') autoNotice = true;
        if (nextFlash !== 'target') nextFlash = 'none';
      } else if (effect.type === 'completed') {
        play('complete');
        completed = true;
      }
    }
    flashRef.current = nextFlash;
    setFlash(nextFlash);
    autoNoticeRef.current = autoNotice;
    setAutoAdvancedNotice(autoNotice);

    if (completed) {
      void finalizeRun(result.run);
      return;
    }
    persistCheckpoint(result.run, action.type !== 'TICK');
  }, [clearFlashTimer, finalizeRun, persistCheckpoint]);

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  // ---- Auto-advance gating -------------------------------------------------
  const autoAllowedRef = useRef(false);
  useEffect(() => {
    const compute = () => {
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      const projectorOk = projectorStatus.mode === 'off' || projectorStatus.mode === 'connected';
      autoAllowedRef.current = visible && projectorOk;
    };
    compute();
    document.addEventListener('visibilitychange', compute);
    return () => document.removeEventListener('visibilitychange', compute);
  }, [projectorStatus.mode]);

  // ---- Timer loop ----------------------------------------------------------
  const running = run?.status === 'running';
  const runningId = running ? run?.id : null;
  useEffect(() => {
    if (!runningId) return;
    const timer = window.setInterval(() => {
      const sample = browserClock.sample();
      const anomaly = detectorRef.current.observe(sample);
      if (anomaly) {
        dispatchRef.current({ type: 'INTERRUPT', at: sample, reason: anomaly.reason });
        return;
      }
      dispatchRef.current({ type: 'TICK', at: sample, autoAdvanceAllowed: autoAllowedRef.current });
    }, 250);
    return () => window.clearInterval(timer);
  }, [runningId]);

  // Hiding the tab interrupts conservatively: the uncertain gap is never counted.
  useEffect(() => {
    const onVisibility = () => {
      const current = runRef.current;
      if (document.visibilityState === 'hidden') {
        if (current && current.status === 'running') {
          dispatchRef.current({ type: 'INTERRUPT', at: browserClock.sample(), reason: 'hidden' });
        }
      } else if (current && current.status === 'running') {
        detectorRef.current.reset();
        detectorRef.current.observe(browserClock.sample());
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // ---- Projector host ------------------------------------------------------
  useEffect(() => {
    const host = new ProjectorHost((status) => setProjectorStatus(status));
    hostRef.current = host;
    return () => {
      host.close();
      hostRef.current = null;
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !run || projectorStatus.mode === 'off' || projectorStatus.mode === 'unavailable') return;
    host.publish(run, performance.now());
  }, [run, projectorStatus.mode]);

  const openProjector = useCallback(() => {
    audioEngine.unlock();
    const host = hostRef.current;
    if (!host) return;
    const base = `${window.location.origin}${window.location.pathname}`;
    const opened = host.open(base);
    if (opened && runRef.current) host.publish(runRef.current, performance.now());
  }, []);

  const closeProjector = useCallback(() => hostRef.current?.close(), []);
  const dismissProjector = useCallback(() => hostRef.current?.dismissDisconnect(), []);

  // ---- Starting runs -------------------------------------------------------
  const beginRun = useCallback(async (nextRun: Run) => {
    audioEngine.unlock();
    const repo = repoRef.current as TempoRepository;
    let saved = true;
    try {
      await repo.startRun(structuredClone(nextRun));
      setStorageOk(true);
    } catch (error) {
      if (isActiveRunExists(error)) {
        showNotice(tRef.current('activeRunExists'));
        return;
      }
      saved = false;
      setStorageError(true);
    }
    runRef.current = nextRun;
    setRun(nextRun);
    setSummary(null);
    setStorageConflict(false);
    flashRef.current = 'none';
    setFlash('none');
    autoNoticeRef.current = false;
    setAutoAdvancedNotice(false);
    lastSavedRef.current = performance.now();
    detectorRef.current.reset();
    detectorRef.current.observe(browserClock.sample());
    setNow(performance.now());
    setView('run');
    if (!saved) setStorageError(true);
  }, [showNotice]);

  const startTemplate = useCallback((template: Template) => {
    const next = createRunFromTemplate(template, browserClock.sample());
    void beginRun(next);
  }, [beginRun]);

  const startQuick = useCallback((durationMs: number, mode: TimerMode, targetCue: boolean, label: string) => {
    const next = createQuickRun(durationMs, mode, targetCue, browserClock.sample(), undefined, label);
    void beginRun(next);
  }, [beginRun]);

  const startChain = useCallback((title: string, clocks: ChainClock[]) => {
    const translate = tRef.current;
    // Unlabelled clocks are stored with a localised name so the run snapshot,
    // projector and History read the same in the language the chain started in.
    const labelled = clocks.map((clock, index) => ({
      label: cleanLabel(clock.label) || translate('clockN', { n: index + 1 }),
      durationMs: clock.durationMs,
    }));
    try {
      const next = createChainRun(labelled, browserClock.sample(), title.trim() || translate('chainDefaultTitle'));
      void beginRun(next);
    } catch {
      showNotice(translate('chainInvalid', { max: LIMITS.chainMaxClocks }));
    }
  }, [beginRun, showNotice]);

  const toggleRunFullscreen = useCallback(() => {
    void toggleFullscreen(document.documentElement);
  }, []);

  const backToLessons = useCallback(() => {
    clearFlashTimer();
    flashRef.current = 'none';
    setFlash('none');
    setAutoAdvancedNotice(false);
    autoNoticeRef.current = false;
    if (runRef.current?.status === 'complete') {
      runRef.current = null;
      setRun(null);
      setSummary(null);
      if (hostRef.current && hostRef.current.currentStatus.mode !== 'off') hostRef.current.close();
    }
    setView('home');
    setNow(performance.now());
  }, [clearFlashTimer]);

  // ---- Library actions -----------------------------------------------------
  const bumpTemplates = useCallback(() => setTemplateVersion((value) => value + 1), []);

  const openNewLesson = useCallback(() => {
    const nowWall = Date.now();
    const draft: Template = {
      id: crypto.randomUUID(),
      title: '',
      stages: [makeStage({ title: tRef.current('stageN', { n: 1 }), durationMs: 300_000, kind: 'custom' })],
      settings: { ...DEFAULT_SETTINGS },
      builtin: false,
      createdAt: nowWall,
      updatedAt: nowWall,
    };
    setEditorState({ initial: draft, isNew: true, isDemoOverride: false });
    setView('editor');
  }, []);

  const openEdit = useCallback((template: Template) => {
    setEditorState({
      initial: structuredClone(template),
      isNew: false,
      isDemoOverride: template.demoKey !== undefined && editedDemoIds.has(template.id),
    });
    setView('editor');
  }, [editedDemoIds]);

  const saveFromEditor = useCallback(async (draft: Template, asCopy: boolean): Promise<string | null> => {
    const repo = repoRef.current as TempoRepository;
    try {
      const toSave: Template = asCopy
        ? cloneAsNewTemplate(draft, draft.title)
        : { ...structuredClone(draft), demoKey: draft.demoKey, builtin: draft.demoKey !== undefined };
      if (asCopy) toSave.builtin = false;
      if (!asCopy && toSave.demoKey === undefined) toSave.builtin = false;
      await repo.saveTemplate(toSave);
      setEditorState(null);
      setView('home');
      bumpTemplates();
      showNotice(tRef.current('savedNotice'));
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/limited to/i.test(message)) return tRef.current('templateLimit', { max: LIMITS.maxTemplates });
      return message || 'Could not save the lesson.';
    }
  }, [bumpTemplates, showNotice]);

  const duplicateTemplate = useCallback(async (template: Template) => {
    const repo = repoRef.current as TempoRepository;
    try {
      await repo.saveTemplate(cloneAsNewTemplate(template, template.title));
      bumpTemplates();
      showNotice(tRef.current('savedNotice'));
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      showNotice(/limited to/i.test(message) ? tRef.current('templateLimit', { max: LIMITS.maxTemplates }) : message);
    }
  }, [bumpTemplates, showNotice]);

  const requestDeleteTemplate = useCallback((template: Template) => {
    setConfirmReq({
      title: tRef.current('delete'),
      message: tRef.current('confirmDeleteTemplate', { title: template.title }),
      confirmLabel: tRef.current('delete'),
      cancelLabel: tRef.current('cancel'),
      danger: true,
      onConfirm: () => {
        void (async () => {
          try {
            await (repoRef.current as TempoRepository).deleteTemplate(template.id);
            bumpTemplates();
            showNotice(tRef.current('deletedNotice'));
          } catch (error) {
            showNotice(error instanceof Error ? error.message : 'Could not delete the lesson.');
          }
        })();
      },
    });
  }, [bumpTemplates, showNotice]);

  const resetDemoTemplates = useCallback(async () => {
    try {
      await (repoRef.current as TempoRepository).resetDemoTemplates();
      bumpTemplates();
      showNotice(tRef.current('deletedNotice'));
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not reset the demos.');
    }
  }, [bumpTemplates, showNotice]);

  const applyToCurrentFromEditor = useCallback((draft: Template, stage: Template['stages'][number]) => {
    const current = runRef.current;
    if (!current || current.quick || current.chain) return;
    const runStage = current.templateSnapshot.stages[current.stageIndex];
    if (!runStage) return;
    dispatchRef.current({
      type: 'APPLY_CURRENT_STAGE',
      stage: { ...structuredClone(stage), id: runStage.id },
      at: browserClock.sample(),
      autoAdvanceAllowed: autoAllowedRef.current,
    });
    showNotice(tRef.current('appliedNotice'));
  }, [showNotice]);

  // ---- Export / import / clear --------------------------------------------
  const exportCsv = useCallback(async () => {
    try {
      const list = await (repoRef.current as TempoRepository).listSummaries();
      if (list.length === 0) {
        showNotice(tRef.current('noSummariesToExport'));
        return;
      }
      downloadText(`tempo-history-${timestampForFile()}.csv`, summariesToCsv(list), 'text/csv');
    } catch {
      showNotice(tRef.current('storageError'));
    }
  }, [showNotice]);

  const exportBackup = useCallback(async (includeSummaries: boolean) => {
    const repo = repoRef.current as TempoRepository;
    try {
      const [stored, list] = await Promise.all([repo.backend.listTemplates(), includeSummaries ? repo.listSummaries() : Promise.resolve(undefined)]);
      const backup = buildBackup(stored, list);
      const text = serializeBackup(backup);
      downloadText(`tempo-backup-${timestampForFile()}.json`, text, 'application/json');
      await repo.setMeta(STORAGE_KEYS.lastBackupAt, Date.now());
    } catch (error) {
      if (error instanceof BackupError) showNotice(tRef.current('backupTooLarge'));
      else showNotice(tRef.current('storageError'));
    }
  }, [showNotice]);

  const handleImportFile = useCallback(async (file: File) => {
    try {
      if (file.size > LIMITS.maxBackupBytes + 64 * 1024) {
        setImportState({
          fileName: file.name,
          preview: { ok: false, errors: [tRef.current('backupTooLarge')], warnings: [], templateCount: 0, stageCount: 0, totalDurationMs: 0, summaryCount: 0, bytes: file.size, demoOverrides: 0 },
          mode: 'merge',
        });
        return;
      }
      const text = await file.text();
      const preview = previewBackup(text);
      setImportState({ fileName: file.name, preview, mode: 'merge' });
    } catch {
      setImportState({
        fileName: file.name,
        preview: { ok: false, errors: [tRef.current('notFoundBody')], warnings: [], templateCount: 0, stageCount: 0, totalDurationMs: 0, summaryCount: 0, bytes: file.size, demoOverrides: 0 },
        mode: 'merge',
      });
    }
  }, []);

  const applyImportNow = useCallback(async () => {
    const state = importState;
    if (!state || !state.preview.ok || !state.preview.backup) return;
    const repo = repoRef.current as TempoRepository;
    const backup = state.preview.backup;
    try {
      const stored = await repo.backend.listTemplates();
      const result = applyImport(stored, backup, state.mode, Date.now());
      if (state.mode === 'replace') {
        // Download a safety backup of everything currently stored before erasing it.
        try {
          const currentBackup = buildBackup(stored, await repo.listSummaries());
          downloadText(`tempo-pre-import-backup-${timestampForFile()}.json`, serializeBackup(currentBackup), 'application/json');
        } catch {
          // The safety copy is best effort; the import itself was explicitly confirmed.
        }
        for (const existing of stored) await repo.backend.deleteTemplate(existing.id);
        for (const template of result.templates) await repo.saveTemplate(template);
        if (result.summariesReplace) {
          for (const existing of await repo.listSummaries()) await repo.deleteSummary(existing.id);
          for (const item of result.summariesToMerge) await repo.putSummary(item);
        }
      } else {
        for (const template of result.templates) await repo.saveTemplate(template);
        for (const item of result.summariesToMerge) await repo.putSummary(item);
      }
      setImportState(null);
      bumpTemplates();
      setSummaries(await repo.listSummaries());
      showNotice(tRef.current('importDone'));
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      setImportState({
        ...state,
        preview: { ...state.preview, ok: false, errors: [...state.preview.errors, message || 'Import failed.'] },
      });
    }
  }, [bumpTemplates, importState, showNotice]);

  const clearAllData = useCallback(async () => {
    const repo = repoRef.current as TempoRepository;
    try {
      await repo.clearAll();
      if (hostRef.current) hostRef.current.close();
      clearFlashTimer();
      runRef.current = null;
      setRun(null);
      setSummary(null);
      setSummaries([]);
      setStorageConflict(false);
      setStorageError(false);
      setView('home');
      bumpTemplates();
      showNotice(tRef.current('clearedNotice'));
    } catch {
      showNotice(tRef.current('storageError'));
    }
  }, [bumpTemplates, clearFlashTimer, showNotice]);

  // ---- Preferences handlers ------------------------------------------------
  const changeKeepSummaries = useCallback((value: boolean) => {
    setKeepSummaries(value);
    keepRef.current = value;
    writeStored(STORAGE_KEYS.keepSummaries, String(value));
    void (repoRef.current as TempoRepository).setMeta(STORAGE_KEYS.keepSummaries, value).catch(() => undefined);
  }, []);

  const changeVolume = useCallback((value: number) => {
    const clamped = Math.min(1, Math.max(0, value));
    setVolume(clamped);
    writeStored(STORAGE_KEYS.volume, String(clamped));
    void (repoRef.current as TempoRepository).setMeta(STORAGE_KEYS.volume, clamped).catch(() => undefined);
  }, []);

  const changeMuted = useCallback((value: boolean) => {
    setMuted(value);
    writeStored(STORAGE_KEYS.muted, String(value));
    void (repoRef.current as TempoRepository).setMeta(STORAGE_KEYS.muted, value).catch(() => undefined);
  }, []);

  const changeSound = useCallback((value: SoundId) => {
    const next = isSoundId(value) ? value : DEFAULT_SOUND;
    setSound(next);
    audioEngine.setSound(next);
    setSoundStatus(null);
    writeStored(STORAGE_KEYS.sound, next);
    void (repoRef.current as TempoRepository).setMeta(STORAGE_KEYS.sound, next).catch(() => undefined);
  }, []);

  const testSound = useCallback(() => {
    audioEngine.unlock();
    audioEngine.setVolume(volume);
    audioEngine.setMuted(muted);
    audioEngine.test();
    setSoundStatus(tRef.current('soundTested'));
  }, [muted, volume]);

  const deleteSummaryById = useCallback(async (id: string) => {
    try {
      await (repoRef.current as TempoRepository).deleteSummary(id);
      setSummaries(await (repoRef.current as TempoRepository).listSummaries());
    } catch {
      showNotice(tRef.current('storageError'));
    }
  }, [showNotice]);

  // ---- Install prompt ------------------------------------------------------
  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const installApp = useCallback(() => {
    if (!installEvent) return;
    void installEvent.prompt().then(() => setInstallEvent(null)).catch(() => setInstallEvent(null));
  }, [installEvent]);

  // ---- Keyboard shortcuts (run view) --------------------------------------
  const shortcutsRef = useRef<{ space: () => void; next: () => void }>({ space: () => undefined, next: () => undefined });
  shortcutsRef.current = {
    space: () => {
      const current = runRef.current;
      if (!current) return;
      const sample = browserClock.sample();
      if (current.status === 'running') dispatchRef.current({ type: 'PAUSE', at: sample });
      else if (current.status === 'paused' || current.status === 'interrupted') dispatchRef.current({ type: 'RESUME', at: sample });
      else if (current.status === 'ready' || current.status === 'expired') dispatchRef.current({ type: 'START', at: sample });
    },
    next: () => {
      const current = runRef.current;
      if (!current || current.status === 'complete') return;
      const sample = browserClock.sample();
      if (current.status === 'running') {
        setConfirmReq({
          title: tRef.current('next'),
          message: tRef.current('confirmNext'),
          confirmLabel: tRef.current('finishEarly'),
          cancelLabel: tRef.current('cancel'),
          onConfirm: () => dispatchRef.current({ type: 'NEXT', at: browserClock.sample() }),
        });
      } else {
        dispatchRef.current({ type: 'NEXT', at: sample });
      }
    },
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (confirmReqRef.current) return;
      if (isTypingTarget(event.target)) return;
      if (view !== 'run') return;
      const current = runRef.current;
      if (!current) return;
      if (event.code === 'Space') {
        if (current.status === 'complete') return;
        event.preventDefault();
        shortcutsRef.current.space();
      } else if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        shortcutsRef.current.next();
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        void toggleFullscreen(document.documentElement);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view]);

  // ---- Derived view data ---------------------------------------------------
  const viewData = useMemo(() => (run ? projectRun(run, now) : null), [run, now]);
  const isProjectorRoute = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('projector');
  if (isProjectorRoute) return null;

  const navItems: { view: ViewName; label: string; match: ViewName[] }[] = [
    { view: 'home', label: t('navHome'), match: ['home', 'run', 'editor'] },
    { view: 'history', label: t('navHistory'), match: ['history'] },
    { view: 'settings', label: t('navSettings'), match: ['settings'] },
  ];

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">{t('skipToContent')}</a>
      <header className="app-header">
        <button
          type="button"
          className="brand"
          onClick={() => { if (view !== 'run') setView('home'); }}
          aria-label={`${t('appName')} — ${t('navHome')}`}
        >
          <BrandMark size={38} />
          <span className="brand-text">
            <span className="brand-name">{t('appName')}</span>
            <span className="brand-tag">{t('tagline')}</span>
          </span>
        </button>
        <nav className="app-nav" aria-label={t('appName')}>
          {navItems.map((item) => (
            <button
              key={item.view}
              type="button"
              className={`nav-button ${item.match.includes(view) ? 'active' : ''}`}
              aria-current={item.match.includes(view) ? 'page' : undefined}
              onClick={() => {
                if (item.view === 'home' && view === 'run' && runRef.current?.status === 'complete') backToLessons();
                else setView(item.view);
              }}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            className="nav-icon"
            onClick={() => setLocale(locale === 'en-GB' ? 'zh-Hans' : 'en-GB')}
            aria-label={t('language')}
            title={t('language')}
          >
            {locale === 'en-GB' ? '中文' : 'EN'}
          </button>
        </nav>
      </header>

      <main id="main-content" className="app-main" tabIndex={-1}>
        {view === 'home' || !ready ? (
          ready ? (
            <Home
              t={t}
              locale={locale}
              templates={templates}
              editedDemoIds={editedDemoIds}
              activeRun={run && run.status !== 'complete' ? run : null}
              notice={notice}
              confirm={setConfirmReq}
              onResumeRun={() => { setView('run'); setNow(performance.now()); }}
              onStartTemplate={startTemplate}
              onStartQuick={startQuick}
              onStartChain={startChain}
              onNewLesson={openNewLesson}
              onEdit={openEdit}
              onDuplicate={(template) => { void duplicateTemplate(template); }}
              onDelete={requestDeleteTemplate}
              onResetDemo={() => { void resetDemoTemplates(); }}
              onPrint={(template) => printHtml(buildPrintableSchedule(template, locale))}
            />
          ) : <p className="loading">{t('loading')}</p>
        ) : null}

        {view === 'editor' && editorState && ready ? (
          <Editor
            key={`${editorState.initial.id}:${editorState.isNew ? 'new' : 'edit'}:${templateVersion}`}
            initial={editorState.initial}
            isNew={editorState.isNew}
            isDemoOverride={editorState.isDemoOverride}
            locale={locale}
            t={t}
            activeRun={run}
            onSave={saveFromEditor}
            onCancel={() => { setEditorState(null); setView('home'); }}
            onPrint={(draft) => printHtml(buildPrintableSchedule(draft, locale))}
            onApplyToCurrent={applyToCurrentFromEditor}
          />
        ) : null}

        {view === 'run' && run && viewData ? (
          <RunView
            run={run}
            view={viewData}
            nowSample={{ mono: now, wall: Date.now() }}
            t={t}
            locale={locale}
            dispatch={dispatch}
            confirm={setConfirmReq}
            projectorStatus={projectorStatus}
            onOpenProjector={openProjector}
            onCloseProjector={closeProjector}
            onDismissProjector={dismissProjector}
            onBackToLessons={backToLessons}
            onStartQuickAgain={() => { backToLessons(); }}
            summary={summary}
            keepSummaries={keepSummaries}
            onKeepSummariesChange={changeKeepSummaries}
            flash={flash}
            storageError={storageError ? 'storage-failed' : null}
            storageConflict={storageConflict}
            autoAdvancedNotice={autoAdvancedNotice}
            fullscreen={fullscreen}
            onToggleFullscreen={toggleRunFullscreen}
          />
        ) : null}

        {view === 'history' && ready ? (
          <HistoryView
            t={t}
            locale={locale}
            summaries={summaries}
            keepSummaries={keepSummaries}
            onKeepSummariesChange={changeKeepSummaries}
            onDeleteSummary={(id) => { void deleteSummaryById(id); }}
            onExportCsv={() => { void exportCsv(); }}
            onExportBackup={(include) => { void exportBackup(include); }}
            onImportFile={(file) => { void handleImportFile(file); }}
            onClearAll={() => { void clearAllData(); }}
            confirm={setConfirmReq}
            storageAvailable={storageOk}
          />
        ) : null}

        {view === 'settings' && ready ? (
          <SettingsView
            t={t}
            locale={locale}
            onLocaleChange={setLocale}
            theme={theme}
            onThemeChange={setTheme}
            volume={volume}
            muted={muted}
            sound={sound}
            soundStatus={soundStatus}
            onVolumeChange={changeVolume}
            onMutedChange={changeMuted}
            onSoundChange={changeSound}
            onTestSound={testSound}
            keepSummaries={keepSummaries}
            onKeepSummariesChange={changeKeepSummaries}
            canInstall={installEvent !== null}
            onInstall={installApp}
            onExportBackup={() => { void exportBackup(true); }}
          />
        ) : null}
      </main>

      <footer className="app-footer">
        <p>{t('appName')} {__APP_VERSION__} · {t('tagline')}</p>
        <p>{t('privateExcluded')}</p>
      </footer>

      <ConfirmDialog
        open={confirmReq !== null}
        title={confirmReq?.title ?? ''}
        message={confirmReq?.message ?? ''}
        confirmLabel={confirmReq?.confirmLabel ?? t('confirm')}
        cancelLabel={confirmReq?.cancelLabel ?? t('cancel')}
        danger={confirmReq?.danger}
        onCancel={() => setConfirmReq(null)}
        onConfirm={() => {
          const request = confirmReqRef.current;
          setConfirmReq(null);
          request?.onConfirm();
        }}
      />

      <Modal open={importState !== null} title={t('importTitle')} onClose={() => setImportState(null)} wide>
        {importState ? (
          <div className="import-preview">
            <p className="muted">{importState.fileName} · {formatBytes(importState.preview.bytes)}</p>
            {importState.preview.ok ? (
              <p>
                {t('importSummary', {
                  templates: importState.preview.templateCount,
                  stages: importState.preview.stageCount,
                  time: formatClockWords(importState.preview.totalDurationMs, locale),
                  summaries: importState.preview.summaryCount,
                  size: formatBytes(importState.preview.bytes),
                })}
              </p>
            ) : null}
            {importState.preview.warnings.length > 0 ? (
              <div className="notice notice-warn">
                <p><strong>{t('importWarnings')}</strong></p>
                <ul>{importState.preview.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
              </div>
            ) : null}
            {importState.preview.errors.length > 0 ? (
              <div className="notice notice-danger" role="alert">
                <p><strong>{t('importErrors')}</strong></p>
                <ul>{importState.preview.errors.slice(0, 12).map((error, index) => <li key={index}>{error}</li>)}</ul>
                {importState.preview.errors.length > 12 ? <p>+{importState.preview.errors.length - 12}</p> : null}
              </div>
            ) : null}
            {importState.preview.ok ? (
              <fieldset className="import-modes">
                <legend>{t('importApply')}</legend>
                <label className="radio-row">
                  <input type="radio" name="import-mode" checked={importState.mode === 'merge'} onChange={() => setImportState({ ...importState, mode: 'merge' })} />
                  <span>{t('importMerge')}</span>
                </label>
                <label className="radio-row">
                  <input type="radio" name="import-mode" checked={importState.mode === 'replace'} onChange={() => setImportState({ ...importState, mode: 'replace' })} />
                  <span>{t('importReplace')}</span>
                </label>
                {importState.mode === 'replace' ? <p className="warning-text">{t('importReplaceHint')}</p> : null}
              </fieldset>
            ) : null}
            <div className="modal-actions">
              <button type="button" className="button ghost" onClick={() => setImportState(null)}>{t('cancel')}</button>
              {importState.preview.ok ? (
                <button type="button" className={`button ${importState.mode === 'replace' ? 'danger' : 'primary'}`} onClick={() => { void applyImportNow(); }}>
                  {importState.mode === 'replace' ? t('importReplace') : t('importApply')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
