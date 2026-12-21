import { LIMITS, type Attempt, type Run, type RunAction, type RunStatus, type RunSummary, type TimeSample } from './types';
import { effectivePlannedMs } from './template';

export interface RunView {
  status: RunStatus;
  /** Countdown remaining in whole milliseconds; always clamped to zero. */
  remainingMs: number;
  /** Primary display value: countdown remaining or count-up elapsed. */
  displayMs: number;
  /** Total active elapsed across every attempt in this run. */
  activeElapsedMs: number;
  /** Active elapsed in the current attempt. */
  attemptElapsedMs: number;
  effectivePlannedMs: number;
  /** 0..1 progress for the current stage or count-up target. */
  progress: number;
  stageIndex: number;
  stageCount: number;
}

export const MAX_COUNT_UP_MS = LIMITS.quickMaxMs;

/** Find the single open attempt (active or interrupted). */
export function activeAttemptIndex(run: Run): number {
  for (let index = run.attempts.length - 1; index >= 0; index -= 1) {
    const outcome = run.attempts[index].outcome;
    if (outcome === 'active' || outcome === 'interrupted') return index;
  }
  return -1;
}

export function activeAttempt(run: Run): Attempt | undefined {
  const index = activeAttemptIndex(run);
  return index >= 0 ? run.attempts[index] : undefined;
}

/**
 * Pure render projection. It never mutates the run and never accumulates
 * drift: every value is derived from the anchor and the supplied monotonic time.
 */
export function projectRun(run: Run, monoNow: number): RunView {
  // Running timers use the open attempt. Terminal states keep the current
  // stage's last (closed) attempt so expiry shows the full elapsed value.
  const attempt = run.status === 'running' ? activeAttempt(run) : run.attempts[run.attempts.length - 1];
  const planned = attempt ? effectivePlannedMs(run, attempt) : 0;
  const stageCount = run.templateSnapshot.stages.length;

  if (run.status === 'running' && run.anchorMonoMs !== null) {
    const delta = Math.max(0, monoNow - run.anchorMonoMs);
    const rawRemaining = run.anchorRemainingMs - delta;

    if (run.settings.mode === 'countUp') {
      const cappedDelta = Math.min(delta, Math.max(0, MAX_COUNT_UP_MS - run.anchorElapsedMs));
      const elapsedInAttempt = run.anchorElapsedMs + cappedDelta;
      const remaining = Math.max(0, rawRemaining);
      return {
        status: run.status,
        remainingMs: remaining,
        displayMs: elapsedInAttempt,
        activeElapsedMs: run.anchorActiveElapsedMs + cappedDelta,
        attemptElapsedMs: elapsedInAttempt,
        effectivePlannedMs: planned,
        progress: run.settings.targetCue ? Math.min(1, elapsedInAttempt / Math.max(1, planned)) : Math.min(1, elapsedInAttempt / MAX_COUNT_UP_MS),
        stageIndex: run.stageIndex,
        stageCount,
      };
    }

    const consumed = Math.min(delta, run.anchorRemainingMs);
    const remaining = Math.max(0, rawRemaining);
    return {
      status: run.status,
      remainingMs: remaining,
      displayMs: remaining,
      activeElapsedMs: run.anchorActiveElapsedMs + consumed,
      attemptElapsedMs: run.anchorElapsedMs + consumed,
      effectivePlannedMs: planned,
      progress: planned > 0 ? Math.min(1, Math.max(0, 1 - remaining / planned)) : 1,
      stageIndex: run.stageIndex,
      stageCount,
    };
  }

  const attemptElapsed = attempt?.activeMs ?? 0;
  const display = run.settings.mode === 'countUp' ? attemptElapsed : run.remainingMs;
  return {
    status: run.status,
    remainingMs: run.remainingMs,
    displayMs: display,
    activeElapsedMs: run.activeElapsedMs,
    attemptElapsedMs: attemptElapsed,
    effectivePlannedMs: planned,
    progress: run.settings.mode === 'countUp'
      ? Math.min(1, attemptElapsed / Math.max(1, run.settings.targetCue ? planned : MAX_COUNT_UP_MS))
      : planned > 0 ? Math.min(1, Math.max(0, 1 - run.remainingMs / planned)) : 1,
    stageIndex: run.stageIndex,
    stageCount,
  };
}

/** Countdown rounds up so 4:00 is shown until the final second has elapsed. */
export function formatClock(ms: number, mode: 'countdown' | 'countUp'): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSeconds = mode === 'countdown' ? Math.ceil(safe / 1000) : Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatMinutesSeconds(ms: number, mode: 'countdown' | 'countUp' = 'countdown'): string {
  return formatClock(ms, mode);
}

export function formatDurationWords(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}s`;
  if (seconds === 0) return `${minutes}m`;
  return `${minutes}m ${seconds}s`;
}

export function sampleNow(clock: { monoNow: () => number; wallNow: () => number }): TimeSample {
  return { mono: clock.monoNow(), wall: clock.wallNow() };
}

export function summaryFromRun(run: Run): RunSummary {
  const touchedStages = new Set(run.attempts.filter((attempt) => attempt.activeMs > 0 || attempt.outcome !== 'undone').map((attempt) => attempt.stageId));
  return {
    id: run.id,
    title: run.templateSnapshot.title,
    completedAtWallMs: run.completedAtWallMs ?? run.updatedAtWallMs,
    plannedMs: run.templateSnapshot.stages.reduce((sum, stage) => sum + stage.durationMs, 0),
    actualMs: run.activeElapsedMs + (run.status === 'running' && run.anchorMonoMs !== null ? Math.min(Math.max(0, (run.lastObservedMonoMs || run.anchorMonoMs) - run.anchorMonoMs), run.anchorRemainingMs) : 0),
    stagesPlanned: run.templateSnapshot.stages.length,
    stagesTouched: touchedStages.size,
    skipped: run.attempts.filter((attempt) => attempt.outcome === 'skipped').length,
    extendedMs: run.attempts.reduce((sum, attempt) => sum + attempt.adjustments.reduce((inner, adjustment) => inner + Math.max(0, adjustment.deltaMs), 0), 0),
    attempts: structuredClone(run.attempts),
    quick: run.quick,
  };
}

export function isTerminal(status: RunStatus): boolean {
  return status === 'complete' || status === 'interrupted';
}

export function isUserActionable(action: RunAction): boolean {
  return action.type !== 'TICK';
}
