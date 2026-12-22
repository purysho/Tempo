import { useEffect, useMemo, useRef, useState } from 'react';
import type { RunView as RunViewData } from '../domain/timing';
import { formatClock } from '../domain/timing';
import { LIMITS, STAGE_KINDS, type InterruptionReason, type Run, type RunAction, type RunSummary, type Stage, type StageKind, type TimeSample } from '../domain/types';
import type { ProjectorStatus } from '../projector/host';
import { STAGE_KIND_LABELS, formatClockWords, formatDateTime, type SupportedLocale, type Translator } from '../i18n';
import { Dial } from './Dial';
import { clamp, parseDurationFields, splitDuration, stageLayoutWarnings } from './helpers';
import type { ConfirmRequest } from './types';

export interface RunViewProps {
  run: Run;
  view: RunViewData;
  nowSample: TimeSample;
  t: Translator;
  locale: SupportedLocale;
  dispatch: (action: RunAction) => void;
  confirm: (request: ConfirmRequest) => void;
  projectorStatus: ProjectorStatus;
  onOpenProjector: () => void;
  onCloseProjector: () => void;
  onDismissProjector: () => void;
  onBackToLessons: () => void;
  onStartQuickAgain: () => void;
  summary: RunSummary | null;
  keepSummaries: boolean;
  onKeepSummariesChange: (value: boolean) => void;
  flash: 'none' | 'expired' | 'target';
  storageError: string | null;
  storageConflict: boolean;
  autoAdvancedNotice: boolean;
  /** True while the document is in full screen (F key or the Full screen button). */
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}

const INTERRUPTION_KEYS: Record<InterruptionReason, 'interruptHidden' | 'interruptSuspension' | 'interruptClockJump' | 'interruptReload' | 'interruptProjector' | 'interruptStorage' | 'interruptManual'> = {
  hidden: 'interruptHidden',
  suspension: 'interruptSuspension',
  'clock-jump': 'interruptClockJump',
  reload: 'interruptReload',
  projector: 'interruptProjector',
  storage: 'interruptStorage',
  manual: 'interruptManual',
};

export function RunView(props: RunViewProps) {
  const {
    run, view, t, locale, dispatch, confirm, projectorStatus, onOpenProjector, onCloseProjector,
    onDismissProjector, onBackToLessons, onStartQuickAgain, summary, keepSummaries, onKeepSummariesChange,
    flash, storageError, storageConflict, autoAdvancedNotice, fullscreen, onToggleFullscreen,
  } = props;
  const [editOpen, setEditOpen] = useState(false);
  const flashRef = useRef<HTMLDivElement>(null);

  const stages = run.templateSnapshot.stages;
  const stage = stages[run.stageIndex];
  const nextStage = run.stageIndex + 1 < stages.length ? stages[run.stageIndex + 1] : null;
  const mode = run.settings.mode;
  const clock = formatClock(view.displayMs, mode);
  const statusLabel = t(view.status);
  const clockSize = clock.length > 6 ? 'clock-long' : clock.length > 5 ? 'clock-medium' : '';
  const at = (): TimeSample => ({ mono: performance.now(), wall: Date.now() });

  // Labels: a quick timer uses its optional name; a chain uses each clock's
  // name (or a localised fallback); a lesson keeps its template and stage names.
  const isChain = run.chain;
  const fallbackQuick = mode === 'countUp' ? t('countUpLabel') : t('quickLabel');
  const quickName = run.templateSnapshot.title.trim() || fallbackQuick;
  const clockNameOf = (item: Stage, index: number) => item.title.trim() || t('clockN', { n: index + 1 });
  const stageTitleText = isChain ? clockNameOf(stage, run.stageIndex) : stage.title;
  const heading = run.quick ? quickName : (run.templateSnapshot.title.trim() || t('appName'));
  const currentTitle = run.quick ? quickName : stageTitleText;
  const nextTitle = nextStage ? (isChain ? clockNameOf(nextStage, run.stageIndex + 1) : nextStage.title) : null;
  const positionLabel = t(isChain ? 'clockOf' : 'stageOf', { n: run.stageIndex + 1, total: stages.length });

  // Move focus to the timer status when it changes so screen-reader users hear it.
  useEffect(() => {
    if (run.status === 'expired' || run.status === 'complete') flashRef.current?.focus({ preventScroll: true });
  }, [run.status]);

  const confirmReset = () => {
    const perform = () => dispatch({ type: 'RESTART', at: at() });
    if (run.status === 'running' || view.attemptElapsedMs > 0) {
      confirm({
        title: `${t('reset')} — ${currentTitle}`,
        message: t('confirmReset'),
        confirmLabel: t('reset'),
        cancelLabel: t('cancel'),
        onConfirm: perform,
      });
    } else {
      perform();
    }
  };

  const requestNext = (type: 'NEXT' | 'SKIP' | 'PREVIOUS') => {
    const perform = () => dispatch({ type, at: at() });
    if (type === 'NEXT' && run.status === 'running') {
      confirm({ title: isChain ? t('nextClock') : t('next'), message: isChain ? t('confirmNextClock') : t('confirmNext'), confirmLabel: t('finishEarly'), cancelLabel: t('cancel'), onConfirm: perform });
    } else if (type === 'PREVIOUS') {
      confirm({ title: t('previous'), message: t('confirmPrevious'), confirmLabel: t('previous'), cancelLabel: t('cancel'), onConfirm: perform });
    } else {
      perform();
    }
  };

  const requestEnd = () => {
    confirm({
      title: isChain ? t('endChain') : t('endLesson'),
      message: isChain ? t('confirmEndChain') : t('confirmEnd'),
      confirmLabel: isChain ? t('endChain') : t('endLesson'),
      cancelLabel: t('cancel'),
      danger: true,
      onConfirm: () => dispatch({ type: 'END', at: at() }),
    });
  };

  const isLive = run.status === 'running' || run.status === 'paused' || run.status === 'ready' || run.status === 'interrupted' || run.status === 'expired';
  const canUndo = run.status === 'paused' && run.undoStack.length > 0;
  const primaryLabel = run.status === 'running' ? t('pause') : run.status === 'paused' || run.status === 'interrupted' ? t('resume') : t('startTimer');
  const primaryAction = () => {
    const sample = at();
    if (run.status === 'running') dispatch({ type: 'PAUSE', at: sample });
    else if (run.status === 'paused' || run.status === 'interrupted') dispatch({ type: 'RESUME', at: sample });
    else if (run.status === 'ready' || run.status === 'expired') dispatch({ type: 'START', at: sample });
  };
  const finalNextLabel = run.stageIndex >= stages.length - 1
    ? (isChain ? t('endChain') : t('endLesson'))
    : (isChain ? t('nextClock') : t('next'));

  const bannerText = (() => {
    if (storageError) return t('storageError');
    if (storageConflict) return t('storageConflict');
    if (run.status === 'interrupted' && run.interruption) return t(INTERRUPTION_KEYS[run.interruption]);
    return null;
  })();

  if (run.status === 'complete' && summary) {
    return (
      <SummaryPanel
        run={run}
        summary={summary}
        t={t}
        locale={locale}
        keepSummaries={keepSummaries}
        onKeepSummariesChange={onKeepSummariesChange}
        onBackToLessons={onBackToLessons}
        onStartQuickAgain={onStartQuickAgain}
        onCloseProjector={onCloseProjector}
        projectorStatus={projectorStatus}
      />
    );
  }

  return (
    <section className={`run-view ${fullscreen ? 'run-fullscreen' : ''} ${isChain ? 'run-chain' : ''}`} aria-label={heading}>
      <header className="run-header">
        <button type="button" className="button ghost run-back" onClick={onBackToLessons}>
          <span aria-hidden="true">←</span> {t('backToLessons')}
        </button>
        <div className="run-heading">
          <p className="eyebrow">{isChain ? positionLabel : run.quick ? t('quickLabel') : positionLabel}</p>
          <h1>{heading}</h1>
        </div>
        <div className="run-header-tools">
          <span className={`status-pill status-${run.status}`}>{statusLabel}</span>
          <button
            type="button"
            className="button secondary fullscreen-button"
            onClick={onToggleFullscreen}
            aria-pressed={fullscreen}
            title={`${t(fullscreen ? 'fullscreenExit' : 'fullscreenEnter')} (F)`}
          >
            <FullscreenIcon active={fullscreen} /> {t(fullscreen ? 'fullscreenExit' : 'fullscreenEnter')}
          </button>
          {projectorStatus.mode === 'off' ? (
            <button type="button" className="button secondary" onClick={onOpenProjector}>{t('openProjector')}</button>
          ) : projectorStatus.mode === 'connecting' ? (
            <button type="button" className="button secondary" onClick={onCloseProjector}>{t('projectorConnecting')}</button>
          ) : projectorStatus.mode === 'connected' ? (
            <button type="button" className="button secondary" onClick={onCloseProjector}>{t('projectorConnected')} · {t('closeProjector')}</button>
          ) : null}
        </div>
      </header>

      <div className="notice-stack" aria-live="polite">
        {bannerText ? (
          <div className={`notice ${run.status === 'interrupted' || storageConflict ? 'notice-warn' : 'notice-danger'}`} role="alert">
            <p>{bannerText}</p>
          </div>
        ) : null}
        {projectorStatus.mode === 'disconnected' || projectorStatus.mode === 'unavailable' ? (
          <div className="notice notice-warn" role="alert">
            <p>{projectorStatus.mode === 'unavailable' ? t('projectorUnavailable') : t('projectorDisconnected')}</p>
            <div className="notice-actions">
              <button type="button" className="button secondary small" onClick={onOpenProjector}>{t('reconnectProjector')}</button>
              <button type="button" className="button ghost small" onClick={onDismissProjector}>{t('continueWithout')}</button>
            </div>
          </div>
        ) : null}
        {autoAdvancedNotice ? <div className="notice notice-info" role="status"><p>{t(isChain ? 'chainAdvanced' : 'autoAdvanced')}</p></div> : null}
        {flash === 'expired' || (run.status === 'expired' && flash !== 'target') ? (
          <div className="notice notice-expired" role="status" ref={flashRef} tabIndex={-1}>
            <p><strong>{t('timeUpBanner', { title: currentTitle })}</strong></p>
          </div>
        ) : flash === 'target' ? (
          <div className="notice notice-target" role="status" ref={flashRef} tabIndex={-1}>
            <p><strong>{t('targetBanner')}</strong></p>
          </div>
        ) : null}
      </div>

      <div className="run-grid">
        <div className={`clock-panel ${run.settings.highContrast ? 'high-contrast' : ''}`}>
          <div className="dial-wrap">
            <Dial progress={view.progress} size={300} title={t('progressLabel')} />
            <div className="clock-center" aria-hidden="true">
              <span className="clock-caption">
                {mode === 'countUp' ? t('countUpLabel') : t('clock')}
              </span>
              <span className="clock-elapsed">{formatClockWords(view.activeElapsedMs, locale)}</span>
            </div>
          </div>
          <div className="clock-readout">
            <p className={`clock-value ${clockSize}`} role="timer" aria-label={`${statusLabel} ${clock}`}>{clock}</p>
            <p className="stage-title">{currentTitle}</p>
            <p className="clock-meta">
              {run.quick ? null : <span>{positionLabel}</span>}
              <span>{t('totalElapsed', { time: formatClockWords(view.activeElapsedMs, locale) })}</span>
              {run.settings.targetCue && mode === 'countUp' ? <span>{t('targetReached')}: {formatClockWords(view.effectivePlannedMs, locale)}</span> : null}
            </p>
            {!run.quick ? (
              <p className="next-up">{nextTitle ? t('nextUp', { title: nextTitle }) : t(isChain ? 'finalClock' : 'finalStage')}</p>
            ) : null}
            {!run.quick && !isChain && run.settings.showInstructions && stage.instructions ? (
              <p className="stage-instructions">{stage.instructions}</p>
            ) : null}
          </div>
          <div className="progress-track" aria-hidden="true">
            <div className="progress-fill" style={{ width: `${Math.round(clamp(view.progress, 0, 1) * 100)}%` }} />
          </div>
        </div>

        <div className="run-side">
          {fullscreen && !run.quick && !isChain ? <p className="hint fullscreen-note">{t('fullscreenPrivateHidden')}</p> : null}
          <div className="control-card">
            <div className="primary-controls">
              {run.status === 'expired' ? (
                <button type="button" className="button primary xl" onClick={() => requestNext('NEXT')}>
                  {finalNextLabel} <span aria-hidden="true">→</span>
                </button>
              ) : (
                <button type="button" className="button primary xl" onClick={primaryAction}>
                  {primaryLabel}
                </button>
              )}
              <button type="button" className="button secondary" onClick={() => requestNext('NEXT')}>
                {finalNextLabel}
              </button>
            </div>
            <div className="adjust-row" role="group" aria-label={t('addTime')}>
              {mode === 'countdown' ? (
                <>
                  <button type="button" className="button secondary" onClick={() => dispatch({ type: 'EXTEND', at: at(), deltaMs: 30_000 })} disabled={run.status === 'complete' || run.status === 'interrupted'}>{t('add30')}</button>
                  <button type="button" className="button secondary" onClick={() => dispatch({ type: 'EXTEND', at: at(), deltaMs: 60_000 })} disabled={run.status === 'complete' || run.status === 'interrupted'}>{t('add1m')}</button>
                  <button type="button" className="button secondary" onClick={() => dispatch({ type: 'SUBTRACT', at: at(), deltaMs: 30_000 })} disabled={run.status === 'expired' || run.status === 'complete' || run.status === 'interrupted'}>{t('subtract30')}</button>
                </>
              ) : null}
              <button
                type="button"
                className="button ghost"
                onClick={() => dispatch({ type: 'UNDO', at: at() })}
                disabled={!canUndo}
                title={canUndo ? t('undo') : t('undoUnavailable')}
              >
                {t('undo')}
              </button>
            </div>
            <div className="secondary-controls">
              <button type="button" className="button ghost" onClick={confirmReset} disabled={!isLive || run.status === 'interrupted'}>{t('reset')}</button>
              {!run.quick ? (
                <>
                  <button type="button" className="button ghost" onClick={() => requestNext('PREVIOUS')} disabled={run.stageIndex === 0 || run.status === 'complete' || run.status === 'interrupted'}>{t('previous')}</button>
                  <button type="button" className="button ghost" onClick={() => requestNext('SKIP')} disabled={run.status === 'complete' || run.status === 'interrupted'}>{t('skip')}</button>
                </>
              ) : null}
              <button type="button" className="button ghost danger-text" onClick={requestEnd} disabled={run.status === 'complete'}>{isChain ? t('endChain') : t('endLesson')}</button>
            </div>
          </div>

          {run.status === 'interrupted' ? (
            <div className="control-card resume-card">
              <p>{t('undoUnavailable')}</p>
              <button type="button" className="button primary" onClick={() => dispatch({ type: 'RESUME', at: at() })}>{t('resume')}</button>
            </div>
          ) : null}

          {!run.quick && !isChain ? (
            <div className="side-card private-card">
              <h2>{t('privateLabel')}</h2>
              {stage.privateNote ? <p className="private-text">{stage.privateNote}</p> : <p className="muted">{t('noPrivateNote')}</p>}
              <p className="hint">{t('privateNoteHint')}</p>
            </div>
          ) : null}

          {!run.quick && stages.length > 1 ? (
            <div className="side-card">
              <h2>{isChain ? t('clockList') : t('stageList')}</h2>
              <ol className="stage-overview">
                {stages.map((item, index) => (
                  <li key={item.id} className={index === run.stageIndex ? 'current' : index < run.stageIndex ? 'done' : ''}>
                    <span className="stage-num">{index + 1}</span>
                    <span className="stage-name">{isChain ? clockNameOf(item, index) : item.title}</span>
                    <span className="stage-time">{formatClock(item.durationMs, 'countdown')}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {!run.quick && !isChain && isLive ? (
            <EditCurrentStage
              key={`${run.id}:${stage.id}:${run.status}`}
              open={editOpen}
              onToggle={() => setEditOpen((value) => !value)}
              stage={stage}
              t={t}
              locale={locale}
              canAdjustDuration={mode === 'countdown'}
              onApply={(draft) => {
                dispatch({ type: 'APPLY_CURRENT_STAGE', stage: draft, at: at() });
                setEditOpen(false);
              }}
            />
          ) : null}

          {isLive ? (
            <div className="side-card sound-card">
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={run.settings.soundEnabled}
                  onChange={(event) => dispatch({ type: 'UPDATE_SETTINGS', settings: { soundEnabled: event.target.checked } })}
                />
                <span>{t('soundInLesson')}</span>
              </label>
              <p className="hint">{t('soundHint')}</p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function FullscreenIcon({ active }: { active: boolean }) {
  return (
    <svg className="fullscreen-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {active ? (
        <>
          <path d="M9 4v5H4" />
          <path d="M15 4v5h5" />
          <path d="M9 20v-5H4" />
          <path d="M15 20v-5h5" />
        </>
      ) : (
        <>
          <path d="M4 9V4h5" />
          <path d="M20 9V4h-5" />
          <path d="M4 15v5h5" />
          <path d="M20 15v5h-5" />
        </>
      )}
    </svg>
  );
}

interface EditCurrentStageProps {
  open: boolean;
  onToggle: () => void;
  stage: Stage;
  t: Translator;
  locale: SupportedLocale;
  canAdjustDuration: boolean;
  onApply: (stage: Stage) => void;
}

function EditCurrentStage({ open, onToggle, stage, t, locale, canAdjustDuration, onApply }: EditCurrentStageProps) {
  const initial = splitDuration(stage.durationMs);
  const [title, setTitle] = useState(stage.title);
  const [instructions, setInstructions] = useState(stage.instructions);
  const [privateNote, setPrivateNote] = useState(stage.privateNote);
  const [kind, setKind] = useState<StageKind>(stage.kind);
  const [minutes, setMinutes] = useState(String(initial.minutes));
  const [seconds, setSeconds] = useState(String(initial.seconds));
  const [error, setError] = useState<string | null>(null);

  const warnings = useMemo(() => stageLayoutWarnings({ title, instructions }), [title, instructions]);

  if (!open) {
    return (
      <button type="button" className="button secondary wide" onClick={onToggle} aria-expanded={false}>
        {t('editCurrent')}
      </button>
    );
  }

  const submit = () => {
    const durationMs = parseDurationFields(minutes, seconds);
    if (title.trim().length === 0) return setError(t('stageTitleRequired'));
    if (durationMs === null || durationMs < LIMITS.stageMinMs || durationMs > LIMITS.stageMaxMs) return setError(t('durationInvalid'));
    setError(null);
    onApply({ ...stage, title: title.trim(), instructions, privateNote, kind, durationMs });
  };

  return (
    <div className="side-card edit-stage">
      <div className="side-card-head">
        <h2>{t('editCurrent')}</h2>
        <button type="button" className="button ghost small" onClick={onToggle} aria-expanded={true}>{t('close')}</button>
      </div>
      <p className="hint">{t('applyHint')}</p>
      <label className="field">
        <span>{t('stageTitle')}</span>
        <input value={title} maxLength={LIMITS.titleMax * 2} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <span className="char-count">{t('maxLength', { used: Array.from(title).length, max: LIMITS.titleMax })}</span>
      {warnings.title ? <p className="warning-text">{t('previewWarning', { field: t('fieldTitle') })}</p> : null}
      <label className="field">
        <span>{t('stageInstructions')}</span>
        <textarea value={instructions} rows={3} maxLength={LIMITS.instructionsMax * 2} onChange={(event) => setInstructions(event.target.value)} />
      </label>
      <span className="char-count">{t('maxLength', { used: Array.from(instructions).length, max: LIMITS.instructionsMax })}</span>
      {warnings.instructions ? <p className="warning-text">{t('previewWarning', { field: t('fieldInstructions') })}</p> : null}
      <label className="field">
        <span>{t('privateNote')}</span>
        <textarea value={privateNote} rows={2} maxLength={LIMITS.noteMax * 2} onChange={(event) => setPrivateNote(event.target.value)} />
      </label>
      <span className="char-count">{t('maxLength', { used: Array.from(privateNote).length, max: LIMITS.noteMax })}</span>
      <label className="field">
        <span>{t('stageKind')}</span>
        <select value={kind} onChange={(event) => setKind(event.target.value as StageKind)}>
          {STAGE_KINDS.map((item) => <option key={item} value={item}>{STAGE_KIND_LABELS[locale][item]}</option>)}
        </select>
      </label>
      <fieldset className="duration-fields" disabled={!canAdjustDuration}>
        <legend>{t('duration')}</legend>
        <label className="field inline"><span>{t('minutes')}</span><input type="number" inputMode="numeric" min={0} max={120} value={minutes} onChange={(event) => setMinutes(event.target.value)} /></label>
        <label className="field inline"><span>{t('seconds')}</span><input type="number" inputMode="numeric" min={0} max={59} value={seconds} onChange={(event) => setSeconds(event.target.value)} /></label>
      </fieldset>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      <button type="button" className="button primary" onClick={submit}>{t('applyToCurrent')}</button>
    </div>
  );
}

interface SummaryPanelProps {
  run: Run;
  summary: RunSummary;
  t: Translator;
  locale: SupportedLocale;
  keepSummaries: boolean;
  onKeepSummariesChange: (value: boolean) => void;
  onBackToLessons: () => void;
  onStartQuickAgain: () => void;
  onCloseProjector: () => void;
  projectorStatus: ProjectorStatus;
}

const OUTCOME_LABELS: Record<SupportedLocale, Record<Run['attempts'][number]['outcome'], string>> = {
  'en-GB': {
    active: 'in progress',
    interrupted: 'interrupted',
    expired: 'time up',
    completed: 'completed',
    skipped: 'skipped',
    left: 'left',
    restarted: 'restarted',
    ended: 'ended',
    undone: 'undone',
  },
  'zh-Hans': {
    active: '进行中',
    interrupted: '已中断',
    expired: '时间到',
    completed: '已完成',
    skipped: '已跳过',
    left: '已离开',
    restarted: '已重新开始',
    ended: '已结束',
    undone: '已撤销',
  },
};

export function SummaryPanel({ run, summary, t, locale, keepSummaries, onKeepSummariesChange, onBackToLessons, onStartQuickAgain, onCloseProjector, projectorStatus }: SummaryPanelProps) {
  const isChain = run.chain;
  const summaryName = run.templateSnapshot.title.trim() || (run.quick ? t('quickLabel') : '');
  const stageTitle = (stageId: string) => {
    const index = run.templateSnapshot.stages.findIndex((stage) => stage.id === stageId);
    if (index < 0) return '—';
    const item = run.templateSnapshot.stages[index];
    return item.title.trim() || (isChain ? t('clockN', { n: index + 1 }) : '—');
  };
  return (
    <section className="summary-view" aria-label={isChain ? t('chainSummaryTitle') : t('summaryTitle')}>
      <header className="run-header">
        <div className="run-heading">
          <p className="eyebrow">{isChain ? t('chainTitle') : t('complete')}</p>
          <h1>{isChain ? t('chainSummaryTitle') : t('summaryTitle')}</h1>
          <p className="muted">{summaryName ? `${summaryName} · ` : ''}{t('completedAt', { time: formatDateTime(summary.completedAtWallMs, locale) })}</p>
        </div>
        {projectorStatus.mode !== 'off' ? (
          <button type="button" className="button ghost" onClick={onCloseProjector}>{t('closeProjector')}</button>
        ) : null}
      </header>
      <div className="summary-grid">
        <div className="stat"><span>{t('summaryPlanned')}</span><strong>{formatClockWords(summary.plannedMs, locale)}</strong></div>
        <div className="stat"><span>{t('summaryActual')}</span><strong>{formatClockWords(summary.actualMs, locale)}</strong></div>
        <div className="stat"><span>{t(isChain ? 'summaryClocks' : 'summaryStages')}</span><strong>{summary.stagesTouched} / {summary.stagesPlanned}</strong></div>
        <div className="stat"><span>{t('summarySkipped')}</span><strong>{summary.skipped}</strong></div>
        <div className="stat"><span>{t('summaryExtended')}</span><strong>{formatClockWords(summary.extendedMs, locale)}</strong></div>
      </div>
      <div className="summary-card">
        <h2>{t('summaryAttempts')}</h2>
        <div className="table-wrap">
          <table className="attempt-table">
            <thead>
              <tr>
                <th>{t('stageList')}</th>
                <th>#</th>
                <th>{t('summaryActual')}</th>
                <th>{t('summaryPlanned')}</th>
                <th>{t('summaryUndone')}</th>
              </tr>
            </thead>
            <tbody>
              {summary.attempts.map((attempt) => (
                <tr key={attempt.id}>
                  <td>{run.quick ? summaryName : stageTitle(attempt.stageId)}</td>
                  <td>{attempt.attemptNo}</td>
                  <td>{formatClockWords(attempt.activeMs, locale)}</td>
                  <td>{formatClockWords(attempt.plannedMs + attempt.adjustments.reduce((sum, item) => sum + item.deltaMs, 0), locale)}</td>
                  <td>{OUTCOME_LABELS[locale][attempt.outcome]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="summary-actions">
        <label className="toggle-row">
          <input type="checkbox" checked={keepSummaries} onChange={(event) => onKeepSummariesChange(event.target.checked)} />
          <span>{t('keepSummaries')}</span>
        </label>
        <div className="button-row">
          <button type="button" className="button primary" onClick={onBackToLessons}>{t('backToLessons')}</button>
          {run.quick ? <button type="button" className="button secondary" onClick={onStartQuickAgain}>{t('quickAgain')}</button> : null}
          {isChain ? <button type="button" className="button secondary" onClick={onStartQuickAgain}>{t('chainAgain')}</button> : null}
        </div>
      </div>
    </section>
  );
}
