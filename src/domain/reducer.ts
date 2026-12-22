import {
  LIMITS,
  type Adjustment,
  type Attempt,
  type AttemptOutcome,
  type ChainClock,
  type DomainEffect,
  type InterruptionReason,
  type Reduction,
  type Run,
  type RunAction,
  type RunEvent,
  type RunEventType,
  type RunStatus,
  type Stage,
  type Template,
  type TemplateSettings,
  type TimeSample,
  type UndoEntry,
} from './types';
import { cloneTemplate, effectivePlannedMs, snapshotOf, totalDurationMs, validateChainClocks, validateStage } from './template';
import { activeAttemptIndex, formatClock, MAX_COUNT_UP_MS, projectRun, type RunView } from './timing';

interface EventFields {
  stageIndex?: number;
  attemptId?: string;
  deltaMs?: number;
  reason?: string;
  autoAdvanced?: boolean;
  autoAdvanceAllowed?: boolean;
  remainingMs?: number;
  attemptElapsedMs?: number;
  activeElapsedMs?: number;
  statusAfter?: RunStatus;
}

/** Trim a clock label and cap it at the title limit (Unicode code points). */
export function cleanLabel(value: string): string {
  return Array.from(String(value ?? '').trim()).slice(0, LIMITS.titleMax).join('');
}

function newId(): string {
  return crypto.randomUUID();
}

function pushEvent(events: RunEvent[], type: RunEventType, at: TimeSample, stageIndex: number, fields: EventFields = {}): RunEvent {
  const event: RunEvent = {
    seq: events.length + 1,
    type,
    atMonoMs: at.mono,
    atWallMs: at.wall,
    stageIndex,
    ...fields,
  };
  events.push(event);
  return event;
}

function attemptNoFor(run: Run, stageId: string): number {
  return run.attempts.filter((attempt) => attempt.stageId === stageId).length + 1;
}

function createAttempt(run: Run, stage: Stage, at: TimeSample, attemptNo?: number): Attempt {
  return {
    id: newId(),
    stageId: stage.id,
    attemptNo: attemptNo ?? attemptNoFor(run, stage.id),
    plannedMs: stage.durationMs,
    activeMs: 0,
    outcome: 'active',
    adjustments: [],
    startedAtWallMs: at.wall,
    endedAtWallMs: null,
  };
}

function withAttempt(run: Run, index: number, attempt: Attempt): Attempt[] {
  const attempts = run.attempts.slice();
  attempts[index] = attempt;
  return attempts;
}

function touch(run: Run, at: TimeSample): Pick<Run, 'updatedAtWallMs' | 'lastObservedMonoMs' | 'lastObservedWallMs'> {
  return {
    updatedAtWallMs: Math.max(run.updatedAtWallMs, at.wall),
    lastObservedMonoMs: at.mono,
    lastObservedWallMs: Math.max(run.lastObservedWallMs, at.wall),
  };
}

/** Build the initial ready/armed state with a single open attempt. */
export function createRunFromTemplate(template: Template, at: TimeSample, id = newId()): Run {
  const snapshot = snapshotOf(template);
  const firstStage = snapshot.stages[0];
  const attempt: Attempt = {
    id: newId(),
    stageId: firstStage.id,
    attemptNo: 1,
    plannedMs: firstStage.durationMs,
    activeMs: 0,
    outcome: 'active',
    adjustments: [],
    startedAtWallMs: at.wall,
    endedAtWallMs: null,
  };
  return {
    id,
    templateSnapshot: snapshot,
    stageIndex: 0,
    status: 'ready',
    anchorMonoMs: null,
    anchorRemainingMs: firstStage.durationMs,
    anchorElapsedMs: 0,
    anchorActiveElapsedMs: 0,
    remainingMs: firstStage.durationMs,
    activeElapsedMs: 0,
    attempts: [attempt],
    revision: 1,
    settings: { ...snapshot.settings },
    startedAtWallMs: at.wall,
    updatedAtWallMs: at.wall,
    completedAtWallMs: null,
    lastObservedMonoMs: at.mono,
    lastObservedWallMs: at.wall,
    targetCuedAttemptId: null,
    lastExpiryKey: null,
    interruption: null,
    undoStack: [],
    sourceTemplateId: template.id,
    quick: false,
    chain: false,
  };
}

export function createQuickRun(
  durationMs: number,
  mode: TemplateSettings['mode'],
  targetCue: boolean,
  at: TimeSample,
  id = newId(),
  label = '',
): Run {
  const effectiveDuration = mode === 'countUp' && !targetCue ? MAX_COUNT_UP_MS : durationMs;
  const name = cleanLabel(label);
  const quickTemplate: Template = {
    id,
    title: name,
    stages: [
      {
        id: newId(),
        title: name,
        instructions: '',
        privateNote: '',
        durationMs: effectiveDuration,
        kind: 'custom',
      },
    ],
    settings: {
      autoAdvance: false,
      mode,
      targetCue,
      soundEnabled: false,
      showTimer: true,
      showInstructions: false,
      showNextTitle: false,
      highContrast: false,
      textScale: 0,
    },
    builtin: false,
    createdAt: at.wall,
    updatedAt: at.wall,
  };
  const run = createRunFromTemplate(quickTemplate, at, id);
  return { ...run, sourceTemplateId: null, quick: true, chain: false };
}

/**
 * A chain is a run of labelled countdown clocks. It reuses the lesson engine
 * with auto-advance and sound switched on: when a clock expires the next one
 * starts immediately (only while the page is visible and any projector is
 * connected), and the final clock stops and waits at "Time's up".
 */
export function createChainRun(
  clocks: readonly ChainClock[],
  at: TimeSample,
  title = '',
  id = newId(),
): Run {
  if (validateChainClocks(clocks).length > 0) throw new RangeError('Invalid clock chain.');
  const chainTemplate: Template = {
    id,
    title: cleanLabel(title) || 'Clock chain',
    stages: clocks.map((clock, index) => ({
      id: newId(),
      title: cleanLabel(clock.label) || `Clock ${index + 1}`,
      instructions: '',
      privateNote: '',
      durationMs: clock.durationMs,
      kind: 'custom' as const,
    })),
    settings: {
      autoAdvance: true,
      mode: 'countdown',
      targetCue: false,
      soundEnabled: true,
      showTimer: true,
      showInstructions: false,
      showNextTitle: true,
      highContrast: false,
      textScale: 0,
    },
    builtin: false,
    createdAt: at.wall,
    updatedAt: at.wall,
  };
  const run = createRunFromTemplate(chainTemplate, at, id);
  return { ...run, sourceTemplateId: null, quick: false, chain: true };
}

/**
 * A reload always invalidates the old monotonic anchor. A run stored while
 * running is restored paused at its last checkpoint; nothing auto-advances.
 */
export function restoreRun(saved: Run, at: TimeSample, reason: InterruptionReason = 'reload'): { run: Run; effects: DomainEffect[]; events: RunEvent[] } {
  const run = structuredClone(saved);
  const effects: DomainEffect[] = [];
  const events: RunEvent[] = [];
  if (run.status === 'running') {
    const index = activeAttemptIndex(run);
    if (index >= 0) {
      run.attempts = withAttempt(run, index, {
        ...run.attempts[index],
        activeMs: Math.min(run.attempts[index].activeMs, effectivePlannedMs(run, run.attempts[index])),
        outcome: 'active',
      });
    }
    run.status = 'paused';
    run.anchorMonoMs = null;
    run.anchorRemainingMs = run.remainingMs;
    run.anchorElapsedMs = index >= 0 ? run.attempts[index].activeMs : 0;
    run.anchorActiveElapsedMs = run.activeElapsedMs;
    run.interruption = reason;
    run.revision += 1;
    run.updatedAtWallMs = Math.max(run.updatedAtWallMs, at.wall);
    run.lastObservedMonoMs = at.mono;
    run.lastObservedWallMs = at.wall;
    effects.push({ type: 'interrupted', reason });
    events.push(pushEvent(events, 'INTERRUPTED', at, run.stageIndex, {
      reason,
      attemptId: index >= 0 ? run.attempts[index].id : undefined,
      remainingMs: run.remainingMs,
      attemptElapsedMs: run.anchorElapsedMs,
      activeElapsedMs: run.activeElapsedMs,
      statusAfter: 'paused',
    }));
  }
  return { run, effects, events };
}

function makeUndo(run: Run, kind: UndoEntry['kind'], fromRemainingMs: number, adjustmentDeltaMs: number, toAttemptId: string, at: TimeSample): UndoEntry {
  return {
    id: newId(),
    kind,
    fromStageIndex: run.stageIndex,
    fromRemainingMs,
    adjustmentDeltaMs,
    toAttemptId,
    atMonoMs: at.mono,
  };
}

/** Snapshot values for a running timer at `at`, without moving the anchor. */
function snapshotRunning(run: Run, at: TimeSample, view: RunView, revision = run.revision + 1): Run {
  const index = activeAttemptIndex(run);
  const attempts = index >= 0 ? withAttempt(run, index, { ...run.attempts[index], activeMs: view.attemptElapsedMs }) : run.attempts;
  return {
    ...run,
    attempts,
    remainingMs: view.remainingMs,
    activeElapsedMs: view.activeElapsedMs,
    revision,
    ...touch(run, at),
  };
}

/**
 * Settle a running timer into an explicit state (pause, extension, stage
 * change). The anchor moves to `at` and snapshot fields equal the projection.
 */
function settleRunning(run: Run, at: TimeSample, view: RunView, status: RunStatus, revision = run.revision + 1): Run {
  const index = activeAttemptIndex(run);
  const attempts = index >= 0 ? withAttempt(run, index, { ...run.attempts[index], activeMs: view.attemptElapsedMs }) : run.attempts;
  return {
    ...run,
    attempts,
    status,
    anchorMonoMs: status === 'running' ? at.mono : null,
    anchorRemainingMs: view.remainingMs,
    anchorElapsedMs: view.attemptElapsedMs,
    anchorActiveElapsedMs: view.activeElapsedMs,
    remainingMs: view.remainingMs,
    activeElapsedMs: view.activeElapsedMs,
    revision,
    ...touch(run, at),
  };
}

function expireAt(run: Run, at: TimeSample, view: RunView, events: RunEvent[], prefixEvents: RunEventType[]): Run {
  const index = activeAttemptIndex(run);
  if (index < 0) return run;
  const attempt = run.attempts[index];
  const revision = run.revision + 1;
  const attempts = withAttempt(run, index, { ...attempt, activeMs: view.attemptElapsedMs, outcome: 'expired' as const, endedAtWallMs: at.wall });
  const expired: Run = {
    ...run,
    attempts,
    status: 'expired',
    anchorMonoMs: null,
    anchorRemainingMs: 0,
    anchorElapsedMs: view.attemptElapsedMs,
    anchorActiveElapsedMs: view.activeElapsedMs,
    remainingMs: 0,
    activeElapsedMs: view.activeElapsedMs,
    revision,
    lastExpiryKey: `${attempt.id}:${revision}`,
    interruption: null,
    ...touch(run, at),
  };
  for (const type of prefixEvents) pushEvent(events, type, at, expired.stageIndex, { attemptId: attempt.id, deltaMs: type === 'TICK' ? 0 : undefined, remainingMs: 0 });
  pushEvent(events, 'EXPIRED', at, expired.stageIndex, {
    attemptId: attempt.id,
    remainingMs: 0,
    attemptElapsedMs: view.attemptElapsedMs,
    activeElapsedMs: view.activeElapsedMs,
    statusAfter: 'expired',
  });
  return expired;
}

function autoAdvance(expired: Run, at: TimeSample, events: RunEvent[]): Reduction {
  const nextIndex = expired.stageIndex + 1;
  const stage = expired.templateSnapshot.stages[nextIndex];
  const revision = expired.revision + 1;
  const attempt = createAttempt(expired, stage, at);
  const previousAttemptId = expired.attempts[expired.attempts.length - 1]?.id ?? attempt.id;
  const undoEntry = makeUndo(expired, 'stage', 0, 0, attempt.id, at);
  const run: Run = {
    ...expired,
    stageIndex: nextIndex,
    status: 'running',
    anchorMonoMs: at.mono,
    anchorRemainingMs: stage.durationMs,
    anchorElapsedMs: 0,
    anchorActiveElapsedMs: expired.activeElapsedMs,
    remainingMs: stage.durationMs,
    attempts: [...expired.attempts, attempt],
    revision,
    targetCuedAttemptId: null,
    interruption: null,
    undoStack: [...expired.undoStack, undoEntry],
    ...touch(expired, at),
  };
  pushEvent(events, 'AUTO_ADVANCED', at, nextIndex, {
    attemptId: attempt.id,
    autoAdvanced: true,
    autoAdvanceAllowed: true,
    remainingMs: stage.durationMs,
    attemptElapsedMs: 0,
    activeElapsedMs: expired.activeElapsedMs,
    statusAfter: 'running',
  });
  return {
    run,
    effects: [
      { type: 'expired', attemptId: previousAttemptId, stageIndex: expired.stageIndex, autoAdvanced: true, final: false },
      { type: 'stageChanged', stageIndex: nextIndex, reason: 'auto' },
    ],
    events,
  };
}

function reconcileBase(
  run: Run,
  at: TimeSample,
  autoAdvanceAllowed: boolean,
  allowAuto: boolean,
  events: RunEvent[],
): Reduction {
  if (run.status !== 'running' || run.anchorMonoMs === null) return { run, effects: [], events };
  const index = activeAttemptIndex(run);
  if (index < 0) return { run, effects: [], events };
  const attempt = run.attempts[index];
  const delta = Math.max(0, at.mono - run.anchorMonoMs);
  const effects: DomainEffect[] = [];

  if (run.settings.mode === 'countdown') {
    if (delta >= run.anchorRemainingMs) {
      const consumed = run.anchorRemainingMs;
      const elapsed = run.anchorElapsedMs + consumed;
      const total = run.anchorActiveElapsedMs + consumed;
      const expired = expireAt(
        run,
        at,
        {
          status: 'running',
          remainingMs: 0,
          displayMs: 0,
          activeElapsedMs: total,
          attemptElapsedMs: elapsed,
          effectivePlannedMs: effectivePlannedMs(run, attempt),
          progress: 1,
          stageIndex: run.stageIndex,
          stageCount: run.templateSnapshot.stages.length,
        },
        events,
        [],
      );
      const final = expired.stageIndex >= expired.templateSnapshot.stages.length - 1;
      if (allowAuto && autoAdvanceAllowed && run.settings.autoAdvance && !final) {
        const advanced = autoAdvance(expired, at, events);
        return advanced;
      }
      effects.push({ type: 'expired', attemptId: attempt.id, stageIndex: expired.stageIndex, autoAdvanced: false, final });
      return { run: expired, effects, events };
    }

    const view = projectRun(run, at.mono);
    return { run: snapshotRunning(run, at, view), effects, events };
  }

  // Count-up is only available in quick mode. The target cue is one-shot and
  // the timer continues until the 24-hour ceiling.
  const elapsed = run.anchorElapsedMs + delta;
  if (elapsed >= MAX_COUNT_UP_MS) {
    const consumed = Math.max(0, MAX_COUNT_UP_MS - run.anchorElapsedMs);
    const total = run.anchorActiveElapsedMs + consumed;
    const expired = expireAt(
      run,
      at,
      {
        status: 'running',
        remainingMs: 0,
        displayMs: MAX_COUNT_UP_MS,
        activeElapsedMs: total,
        attemptElapsedMs: MAX_COUNT_UP_MS,
        effectivePlannedMs: effectivePlannedMs(run, attempt),
        progress: 1,
        stageIndex: run.stageIndex,
        stageCount: 1,
      },
      events,
      [],
    );
    effects.push({ type: 'expired', attemptId: attempt.id, stageIndex: expired.stageIndex, autoAdvanced: false, final: true });
    return { run: expired, effects, events };
  }

  const rawRemaining = run.anchorRemainingMs - delta;
  const total = run.anchorActiveElapsedMs + delta;
  let targetCuedAttemptId = run.targetCuedAttemptId;
  if (run.settings.targetCue && rawRemaining <= 0 && targetCuedAttemptId !== attempt.id) {
    targetCuedAttemptId = attempt.id;
    effects.push({ type: 'targetReached', attemptId: attempt.id, stageIndex: run.stageIndex });
    pushEvent(events, 'TARGET_REACHED', at, run.stageIndex, {
      attemptId: attempt.id,
      remainingMs: 0,
      attemptElapsedMs: elapsed,
      activeElapsedMs: total,
      statusAfter: 'running',
    });
  }
  const attempts = withAttempt(run, index, { ...attempt, activeMs: elapsed });
  const next: Run = {
    ...run,
    attempts,
    remainingMs: Math.max(0, rawRemaining),
    activeElapsedMs: total,
    targetCuedAttemptId,
    revision: run.revision + 1,
    ...touch(run, at),
  };
  return { run: next, effects, events };
}

function resumeRun(run: Run, at: TimeSample, resume: boolean, events: RunEvent[]): Reduction {
  if (run.status === 'complete' || run.status === 'expired' || run.status === 'running') return { run, effects: [], events };
  const index = activeAttemptIndex(run);
  if (index < 0) return { run, effects: [], events };
  const attempt = run.attempts[index];
  const wasInterrupted = run.status === 'interrupted' || run.status === 'paused';
  const next: Run = {
    ...run,
    attempts: withAttempt(run, index, { ...attempt, outcome: 'active' }),
    status: 'running',
    anchorMonoMs: at.mono,
    anchorRemainingMs: run.remainingMs,
    anchorElapsedMs: attempt.activeMs,
    anchorActiveElapsedMs: run.activeElapsedMs,
    interruption: null,
    revision: run.revision + 1,
    ...touch(run, at),
  };
  pushEvent(events, wasInterrupted && resume ? 'RESUMED' : 'STARTED', at, next.stageIndex, {
    attemptId: attempt.id,
    remainingMs: next.remainingMs,
    attemptElapsedMs: attempt.activeMs,
    activeElapsedMs: next.activeElapsedMs,
    statusAfter: 'running',
  });
  return { run: next, effects: [], events };
}

function closeOpenAttempt(run: Run, index: number, outcome: AttemptOutcome, at: TimeSample): Attempt[] {
  const attempt = run.attempts[index];
  if (attempt.outcome !== 'active' && attempt.outcome !== 'interrupted') return run.attempts;
  return withAttempt(run, index, { ...attempt, outcome, endedAtWallMs: at.wall });
}

function pauseRun(run: Run, at: TimeSample, events: RunEvent[]): Reduction {
  if (run.status !== 'running') return { run, effects: [], events };
  const reconciled = reconcileBase(run, at, false, false, events);
  if (reconciled.run.status !== 'running') return reconciled;
  const view = projectRun(reconciled.run, at.mono);
  const next = settleRunning(reconciled.run, at, view, 'paused');
  const index = activeAttemptIndex(next);
  pushEvent(events, 'PAUSED', at, next.stageIndex, {
    attemptId: index >= 0 ? next.attempts[index].id : undefined,
    remainingMs: next.remainingMs,
    attemptElapsedMs: next.anchorElapsedMs,
    activeElapsedMs: next.activeElapsedMs,
    statusAfter: 'paused',
  });
  return { run: next, effects: reconciled.effects, events };
}

function stageTransition(
  run: Run,
  at: TimeSample,
  targetIndex: number,
  oldOutcome: AttemptOutcome,
  reason: 'next' | 'skip' | 'previous',
  eventType: RunEventType,
  events: RunEvent[],
): Reduction {
  if (run.status === 'complete' || run.status === 'interrupted') return { run, effects: [], events };
  let working = run;
  const effects: DomainEffect[] = [];

  if (working.status === 'running') {
    const reconciled = reconcileBase(working, at, false, false, events);
    working = reconciled.run;
    effects.push(...reconciled.effects);
    if (working.status === 'interrupted') return { run: working, effects, events };
  }

  const openIndex = activeAttemptIndex(working);
  const fromStageIndex = working.stageIndex;
  const fromRemainingMs = working.status === 'expired' ? 0 : working.remainingMs;
  let attempts = working.attempts;
  if (openIndex >= 0) {
    attempts = closeOpenAttempt(working, openIndex, oldOutcome, at);
  }
  const stageCount = working.templateSnapshot.stages.length;

  if (targetIndex >= stageCount || targetIndex < 0) {
    const completedAt = Math.max(working.updatedAtWallMs, at.wall);
    const completed: Run = {
      ...working,
      attempts,
      status: 'complete',
      anchorMonoMs: null,
      anchorRemainingMs: 0,
      remainingMs: working.settings.mode === 'countUp' ? working.remainingMs : 0,
      completedAtWallMs: completedAt,
      interruption: null,
      undoStack: [],
      revision: working.revision + 1,
      ...touch(working, at),
    };
    pushEvent(events, eventType, at, completed.stageIndex, {
      remainingMs: completed.remainingMs,
      activeElapsedMs: completed.activeElapsedMs,
      statusAfter: 'complete',
    });
    pushEvent(events, 'COMPLETED', at, completed.stageIndex, { activeElapsedMs: completed.activeElapsedMs, statusAfter: 'complete' });
    effects.push({ type: 'completed', stageIndex: completed.stageIndex });
    return { run: completed, effects, events };
  }

  const stage = working.templateSnapshot.stages[targetIndex];
  const attempt = createAttempt(working, stage, at);
  const undoEntry = makeUndo({ ...working, stageIndex: fromStageIndex }, 'stage', fromRemainingMs, 0, attempt.id, at);
  const next: Run = {
    ...working,
    attempts: [...attempts, attempt],
    stageIndex: targetIndex,
    status: 'ready',
    anchorMonoMs: null,
    anchorRemainingMs: stage.durationMs,
    anchorElapsedMs: 0,
    anchorActiveElapsedMs: working.activeElapsedMs,
    remainingMs: stage.durationMs,
    targetCuedAttemptId: null,
    interruption: null,
    undoStack: [...working.undoStack, undoEntry],
    revision: working.revision + 1,
    ...touch(working, at),
  };
  pushEvent(events, eventType, at, next.stageIndex, {
    attemptId: attempt.id,
    remainingMs: next.remainingMs,
    attemptElapsedMs: 0,
    activeElapsedMs: next.activeElapsedMs,
    statusAfter: 'ready',
  });
  effects.push({ type: 'stageChanged', stageIndex: next.stageIndex, reason });
  return { run: next, effects, events };
}

function restartStage(run: Run, at: TimeSample, events: RunEvent[]): Reduction {
  if (run.status === 'complete' || run.status === 'interrupted') return { run, effects: [], events };
  let working = run;
  const effects: DomainEffect[] = [];
  if (working.status === 'running') {
    const reconciled = reconcileBase(working, at, false, false, events);
    working = reconciled.run;
    effects.push(...reconciled.effects);
  }
  const openIndex = activeAttemptIndex(working);
  const fromRemainingMs = working.status === 'expired' ? 0 : working.remainingMs;
  const attempts = openIndex >= 0 ? closeOpenAttempt(working, openIndex, 'restarted', at) : working.attempts;
  const stage = working.templateSnapshot.stages[working.stageIndex];
  const attempt = createAttempt(working, stage, at);
  const undoEntry = makeUndo(working, 'restart', fromRemainingMs, 0, attempt.id, at);
  const next: Run = {
    ...working,
    attempts: [...attempts, attempt],
    status: 'ready',
    anchorMonoMs: null,
    anchorRemainingMs: stage.durationMs,
    anchorElapsedMs: 0,
    anchorActiveElapsedMs: working.activeElapsedMs,
    remainingMs: stage.durationMs,
    targetCuedAttemptId: null,
    interruption: null,
    undoStack: [...working.undoStack, undoEntry],
    revision: working.revision + 1,
    ...touch(working, at),
  };
  pushEvent(events, 'STAGE_RESTARTED', at, next.stageIndex, {
    attemptId: attempt.id,
    remainingMs: next.remainingMs,
    attemptElapsedMs: 0,
    activeElapsedMs: next.activeElapsedMs,
    statusAfter: 'ready',
  });
  effects.push({ type: 'stageChanged', stageIndex: next.stageIndex, reason: 'restart' });
  return { run: next, effects, events };
}

function extendRun(run: Run, at: TimeSample, deltaMs: number, events: RunEvent[]): Reduction {
  if (run.settings.mode !== 'countdown' || run.status === 'complete' || run.status === 'interrupted') return { run, effects: [], events };
  if (!Number.isInteger(deltaMs) || deltaMs <= 0) return { run, effects: [], events };
  const reconciled = reconcileBase(run, at, false, false, events);
  let working = reconciled.run;
  const effects = reconciled.effects;
  if (working.status === 'complete' || working.status === 'interrupted') return { run: working, effects, events };
  if (working.status === 'running') {
    working = snapshotRunning(working, at, projectRun(working, at.mono));
  }
  // An expired stage keeps its attempt closed, but extension explicitly
  // reopens that same attempt at the zero remaining point.
  const index = working.status === 'expired' ? working.attempts.length - 1 : activeAttemptIndex(working);
  if (index < 0) return { run: working, effects, events };
  const attempt = working.attempts[index];
  if (attempt.stageId !== working.templateSnapshot.stages[working.stageIndex]?.id) return { run: working, effects, events };
  const view = projectRun(working, at.mono);
  const oldRemaining = Math.max(0, view.remainingMs);
  const maxPlan = working.quick ? LIMITS.stageMaxMs : LIMITS.sequenceTotalMaxMs;
  const newRemaining = Math.min(oldRemaining + deltaMs, Math.max(oldRemaining, maxPlan - view.attemptElapsedMs));
  const actualDelta = newRemaining - oldRemaining;
  if (actualDelta <= 0) return { run: working, effects, events };

  const resuming = working.status === 'expired';
  const wasRunning = working.status === 'running';
  const adjustment: Adjustment = { atMonoMs: at.mono, deltaMs: actualDelta };
  const updatedAttempt: Attempt = {
    ...attempt,
    activeMs: view.attemptElapsedMs,
    adjustments: [...attempt.adjustments, adjustment],
    outcome: 'active',
    endedAtWallMs: null,
  };
  const undoEntry = makeUndo(working, 'adjust', oldRemaining, actualDelta, attempt.id, at);
  const nextStatus: RunStatus = wasRunning ? 'running' : resuming ? 'paused' : working.status;
  const next: Run = {
    ...working,
    attempts: withAttempt(working, index, updatedAttempt),
    status: nextStatus,
    anchorMonoMs: wasRunning ? at.mono : null,
    anchorRemainingMs: newRemaining,
    anchorElapsedMs: view.attemptElapsedMs,
    anchorActiveElapsedMs: view.activeElapsedMs,
    remainingMs: newRemaining,
    activeElapsedMs: view.activeElapsedMs,
    interruption: null,
    undoStack: [...working.undoStack, undoEntry],
    revision: working.revision + 1,
    ...touch(working, at),
  };
  pushEvent(events, 'EXTENDED', at, next.stageIndex, {
    attemptId: attempt.id,
    deltaMs: actualDelta,
    remainingMs: newRemaining,
    attemptElapsedMs: view.attemptElapsedMs,
    activeElapsedMs: view.activeElapsedMs,
    statusAfter: nextStatus,
  });
  return { run: next, effects, events };
}

function subtractRun(run: Run, at: TimeSample, requestedMs: number, events: RunEvent[]): Reduction {
  if (run.settings.mode !== 'countdown' || run.status === 'complete' || run.status === 'interrupted' || run.status === 'expired') {
    return { run, effects: [], events };
  }
  if (!Number.isInteger(requestedMs) || requestedMs <= 0) return { run, effects: [], events };
  const reconciled = reconcileBase(run, at, false, false, events);
  let working = reconciled.run;
  const effects = reconciled.effects;
  if (working.status !== 'running' && working.status !== 'paused' && working.status !== 'ready') {
    return { run: working, effects, events };
  }
  if (working.status === 'running') {
    working = snapshotRunning(working, at, projectRun(working, at.mono));
  }
  const index = activeAttemptIndex(working);
  if (index < 0) return { run: working, effects, events };
  const attempt = working.attempts[index];
  const view = projectRun(working, at.mono);
  const oldRemaining = Math.max(0, view.remainingMs);
  const actualDelta = Math.min(requestedMs, oldRemaining);
  if (actualDelta <= 0) return { run: working, effects, events };
  const newRemaining = oldRemaining - actualDelta;
  const wasRunning = working.status === 'running';
  const adjustment: Adjustment = { atMonoMs: at.mono, deltaMs: -actualDelta };
  const updatedAttempt: Attempt = {
    ...attempt,
    activeMs: view.attemptElapsedMs,
    adjustments: [...attempt.adjustments, adjustment],
  };
  const undoEntry = makeUndo(working, 'adjust', oldRemaining, -actualDelta, attempt.id, at);
  let next: Run = {
    ...working,
    attempts: withAttempt(working, index, updatedAttempt),
    anchorMonoMs: wasRunning ? at.mono : null,
    anchorRemainingMs: newRemaining,
    anchorElapsedMs: view.attemptElapsedMs,
    anchorActiveElapsedMs: view.activeElapsedMs,
    remainingMs: newRemaining,
    activeElapsedMs: view.activeElapsedMs,
    undoStack: [...working.undoStack, undoEntry],
    revision: working.revision + 1,
    ...touch(working, at),
  };
  pushEvent(events, 'SUBTRACTED', at, next.stageIndex, {
    attemptId: attempt.id,
    deltaMs: -actualDelta,
    remainingMs: newRemaining,
    attemptElapsedMs: view.attemptElapsedMs,
    activeElapsedMs: view.activeElapsedMs,
    statusAfter: wasRunning ? 'running' : working.status,
  });

  if (newRemaining <= 0) {
    const expiredView: RunView = {
      ...view,
      remainingMs: 0,
      displayMs: 0,
      progress: 1,
      attemptElapsedMs: view.attemptElapsedMs,
      activeElapsedMs: view.activeElapsedMs,
    };
    next = expireAt(next, at, expiredView, events, []);
    effects.push({ type: 'expired', attemptId: attempt.id, stageIndex: next.stageIndex, autoAdvanced: false, final: next.stageIndex >= next.templateSnapshot.stages.length - 1 });
  }
  return { run: next, effects, events };
}

function undoLast(run: Run, at: TimeSample, events: RunEvent[]): Reduction {
  if (run.status !== 'paused' || run.undoStack.length === 0) return { run, effects: [], events };
  const entry = run.undoStack[run.undoStack.length - 1];
  const undoStack = run.undoStack.slice(0, -1);
  const effects: DomainEffect[] = [];
  const openIndex = activeAttemptIndex(run);
  const revision = run.revision + 1;

  if (entry.kind === 'adjust') {
    const index = openIndex;
    if (index < 0) return { run, effects: [], events };
    const attempt = run.attempts[index];
    const deltaFromCurrent = entry.fromRemainingMs - run.remainingMs;
    const adjustments = deltaFromCurrent !== 0
      ? [...attempt.adjustments, { atMonoMs: at.mono, deltaMs: deltaFromCurrent }]
      : attempt.adjustments;
    const expired = entry.fromRemainingMs <= 0;
    const updated: Attempt = {
      ...attempt,
      adjustments,
      outcome: expired ? 'expired' : 'active',
      endedAtWallMs: expired ? at.wall : null,
    };
    const next: Run = {
      ...run,
      attempts: withAttempt(run, index, updated),
      status: expired ? 'expired' : 'paused',
      anchorMonoMs: null,
      anchorRemainingMs: entry.fromRemainingMs,
      anchorElapsedMs: attempt.activeMs,
      anchorActiveElapsedMs: run.activeElapsedMs,
      remainingMs: entry.fromRemainingMs,
      undoStack,
      revision,
      ...touch(run, at),
    };
    pushEvent(events, 'UNDONE', at, next.stageIndex, {
      attemptId: attempt.id,
      deltaMs: deltaFromCurrent,
      remainingMs: next.remainingMs,
      attemptElapsedMs: attempt.activeMs,
      activeElapsedMs: next.activeElapsedMs,
      statusAfter: next.status,
    });
    return { run: next, effects, events };
  }

  // Stage / restart undo: retain the undone attempt and its elapsed time in
  // the audit trail, then create a fresh paused attempt for the prior stage.
  const attempts = openIndex >= 0 ? closeOpenAttempt(run, openIndex, 'undone', at) : run.attempts;
  const restoredStage = run.templateSnapshot.stages[entry.fromStageIndex];
  const restoredAttempt = createAttempt({ ...run, attempts }, restoredStage, at);
  const expired = entry.fromRemainingMs <= 0;
  const updatedAttempt: Attempt = expired
    ? { ...restoredAttempt, outcome: 'expired', endedAtWallMs: at.wall }
    : restoredAttempt;
  const next: Run = {
    ...run,
    attempts: [...attempts, updatedAttempt],
    stageIndex: entry.fromStageIndex,
    status: expired ? 'expired' : 'paused',
    anchorMonoMs: null,
    anchorRemainingMs: entry.fromRemainingMs,
    anchorElapsedMs: 0,
    anchorActiveElapsedMs: run.activeElapsedMs,
    remainingMs: entry.fromRemainingMs,
    targetCuedAttemptId: null,
    interruption: null,
    undoStack,
    revision,
    ...touch(run, at),
  };
  pushEvent(events, 'UNDONE', at, next.stageIndex, {
    attemptId: updatedAttempt.id,
    remainingMs: next.remainingMs,
    attemptElapsedMs: 0,
    activeElapsedMs: next.activeElapsedMs,
    statusAfter: next.status,
  });
  effects.push({ type: 'stageChanged', stageIndex: next.stageIndex, reason: 'undo' });
  return { run: next, effects, events };
}

function endRun(run: Run, at: TimeSample, events: RunEvent[]): Reduction {
  if (run.status === 'complete') return { run, effects: [], events };
  let working = run;
  const effects: DomainEffect[] = [];
  if (working.status === 'running') {
    const reconciled = reconcileBase(working, at, false, false, events);
    working = reconciled.run;
    effects.push(...reconciled.effects);
  }
  const openIndex = activeAttemptIndex(working);
  const attempts = openIndex >= 0 ? closeOpenAttempt(working, openIndex, 'ended', at) : working.attempts;
  const next: Run = {
    ...working,
    attempts,
    status: 'complete',
    anchorMonoMs: null,
    completedAtWallMs: Math.max(working.updatedAtWallMs, at.wall),
    interruption: null,
    undoStack: [],
    revision: working.revision + 1,
    ...touch(working, at),
  };
  pushEvent(events, 'ENDED', at, next.stageIndex, {
    remainingMs: next.remainingMs,
    activeElapsedMs: next.activeElapsedMs,
    statusAfter: 'complete',
  });
  pushEvent(events, 'COMPLETED', at, next.stageIndex, { activeElapsedMs: next.activeElapsedMs, statusAfter: 'complete' });
  effects.push({ type: 'completed', stageIndex: next.stageIndex });
  return { run: next, effects, events };
}

function updateSettings(run: Run, partial: Partial<TemplateSettings>): Reduction {
  // Timer mode and target semantics are immutable during a run. All other
  // preferences may change live and are copied into the run, never the template.
  const allowed: Partial<TemplateSettings> = {};
  if (typeof partial.autoAdvance === 'boolean') allowed.autoAdvance = partial.autoAdvance;
  if (typeof partial.soundEnabled === 'boolean') allowed.soundEnabled = partial.soundEnabled;
  if (typeof partial.showTimer === 'boolean') allowed.showTimer = partial.showTimer;
  if (typeof partial.showInstructions === 'boolean') allowed.showInstructions = partial.showInstructions;
  if (typeof partial.showNextTitle === 'boolean') allowed.showNextTitle = partial.showNextTitle;
  if (typeof partial.highContrast === 'boolean') allowed.highContrast = partial.highContrast;
  if (typeof partial.textScale === 'number' && Number.isFinite(partial.textScale)) {
    allowed.textScale = Math.min(4, Math.max(0, Math.round(partial.textScale)));
  }
  const next: Run = {
    ...run,
    settings: { ...run.settings, ...allowed },
    revision: run.revision + 1,
    updatedAtWallMs: Math.max(run.updatedAtWallMs, run.lastObservedWallMs),
  };
  return { run: next, effects: [], events: [] };
}

function applyCurrentStage(run: Run, stage: Stage, at: TimeSample, autoAdvanceAllowed: boolean, events: RunEvent[]): Reduction {
  if (run.status === 'complete' || run.status === 'interrupted' || run.settings.mode === 'countUp') return { run, effects: [], events };
  if (validateStage(stage).length > 0) return { run, effects: [], events };
  let working = run;
  const effects: DomainEffect[] = [];
  if (working.status === 'running') {
    const reconciled = reconcileBase(working, at, autoAdvanceAllowed, false, events);
    working = reconciled.run;
    effects.push(...reconciled.effects);
  }
  if (working.status === 'expired' || working.status === 'complete' || working.status === 'interrupted') {
    return { run: working, effects, events };
  }
  if (working.status === 'running') {
    working = snapshotRunning(working, at, projectRun(working, at.mono));
  }
  const index = activeAttemptIndex(working);
  if (index < 0) return { run: working, effects, events };
  const attempt = working.attempts[index];
  const view = projectRun(working, at.mono);
  const currentStage = working.templateSnapshot.stages[working.stageIndex];
  const appliedStage: Stage = { ...stage, id: currentStage.id };
  const adjustmentSum = attempt.adjustments.reduce((sum, adjustment) => sum + adjustment.deltaMs, 0);
  const newPlanned = stage.durationMs;
  const newEffectivePlan = newPlanned + adjustmentSum;
  const elapsed = view.attemptElapsedMs;
  const newRemaining = Math.max(0, newEffectivePlan - elapsed);
  const wasRunning = working.status === 'running';
  const stages = working.templateSnapshot.stages.slice();
  stages[working.stageIndex] = appliedStage;
  let next: Run = {
    ...working,
    templateSnapshot: { ...working.templateSnapshot, stages },
    attempts: withAttempt(working, index, { ...attempt, plannedMs: newPlanned, activeMs: elapsed }),
    anchorMonoMs: wasRunning ? at.mono : null,
    anchorRemainingMs: newRemaining,
    anchorElapsedMs: elapsed,
    anchorActiveElapsedMs: view.activeElapsedMs,
    remainingMs: newRemaining,
    activeElapsedMs: view.activeElapsedMs,
    revision: working.revision + 1,
    ...touch(working, at),
  };
  pushEvent(events, 'STAGE_APPLIED', at, next.stageIndex, {
    attemptId: attempt.id,
    deltaMs: newPlanned - attempt.plannedMs,
    remainingMs: newRemaining,
    attemptElapsedMs: elapsed,
    activeElapsedMs: view.activeElapsedMs,
    statusAfter: wasRunning ? 'running' : working.status,
  });
  if (newRemaining <= 0) {
    next = expireAt(next, at, { ...view, remainingMs: 0, displayMs: 0, progress: 1, attemptElapsedMs: elapsed, effectivePlannedMs: newEffectivePlan }, events, []);
    effects.push({ type: 'expired', attemptId: attempt.id, stageIndex: next.stageIndex, autoAdvanced: false, final: next.stageIndex >= next.templateSnapshot.stages.length - 1 });
  }
  return { run: next, effects, events };
}

/**
 * Pure domain reducer. It never reads the system clock: callers pass a
 * monotonic + wall sample. Timer state is always anchor-based and idempotent.
 */
export function applyAction(run: Run, action: RunAction): Reduction {
  const events: RunEvent[] = [];
  switch (action.type) {
    case 'START':
      return resumeRun(run, action.at, false, events);
    case 'RESUME':
      return resumeRun(run, action.at, true, events);
    case 'PAUSE':
      return pauseRun(run, action.at, events);
    case 'TICK': {
      if (run.status !== 'running') return { run, effects: [], events };
      const before = events.length;
      const result = reconcileBase(run, action.at, action.autoAdvanceAllowed, true, events);
      if (events.length === before) {
        const index = activeAttemptIndex(result.run);
        pushEvent(events, 'TICK', action.at, result.run.stageIndex, {
          attemptId: index >= 0 ? result.run.attempts[index].id : undefined,
          remainingMs: result.run.remainingMs,
          attemptElapsedMs: index >= 0 ? result.run.attempts[index].activeMs : 0,
          activeElapsedMs: result.run.activeElapsedMs,
          autoAdvanceAllowed: action.autoAdvanceAllowed,
          statusAfter: 'running',
        });
      }
      return result;
    }
    case 'INTERRUPT': {
      if (run.status !== 'running') return { run, effects: [], events };
      // Roll back to the last trustworthy snapshot; the uncertain gap is never
      // counted and no expiry can fire from it.
      const index = activeAttemptIndex(run);
      if (index < 0) return { run, effects: [], events };
      const attempt = run.attempts[index];
      const next: Run = {
        ...run,
        attempts: withAttempt(run, index, { ...attempt, outcome: 'interrupted', endedAtWallMs: null }),
        status: 'interrupted',
        anchorMonoMs: null,
        anchorRemainingMs: run.remainingMs,
        anchorElapsedMs: attempt.activeMs,
        anchorActiveElapsedMs: run.activeElapsedMs,
        interruption: action.reason,
        revision: run.revision + 1,
        ...touch(run, action.at),
      };
      pushEvent(events, 'INTERRUPTED', action.at, next.stageIndex, {
        attemptId: attempt.id,
        reason: action.reason,
        remainingMs: next.remainingMs,
        attemptElapsedMs: attempt.activeMs,
        activeElapsedMs: next.activeElapsedMs,
        statusAfter: 'interrupted',
      });
      return { run: next, effects: [{ type: 'interrupted', reason: action.reason }], events };
    }
    case 'NEXT': {
      const { events: ev, ...result } = stageTransition(run, action.at, run.stageIndex + 1, 'completed', 'next', 'STAGE_NEXT', events);
      return { ...result, events: ev };
    }
    case 'SKIP':
      return stageTransition(run, action.at, run.stageIndex + 1, 'skipped', 'skip', 'STAGE_SKIPPED', events);
    case 'PREVIOUS':
      if (run.stageIndex === 0) return { run, effects: [], events };
      return stageTransition(run, action.at, run.stageIndex - 1, 'left', 'previous', 'STAGE_PREVIOUS', events);
    case 'RESTART':
      return restartStage(run, action.at, events);
    case 'EXTEND':
      return extendRun(run, action.at, action.deltaMs, events);
    case 'SUBTRACT':
      return subtractRun(run, action.at, action.deltaMs, events);
    case 'END':
      return endRun(run, action.at, events);
    case 'UNDO':
      return undoLast(run, action.at, events);
    case 'UPDATE_SETTINGS':
      return updateSettings(run, action.settings);
    case 'APPLY_CURRENT_STAGE':
      return applyCurrentStage(run, action.stage, action.at, action.autoAdvanceAllowed ?? false, events);
    case 'RESTORE': {
      const restored = restoreRun(run, action.at);
      return { ...restored, events: restored.events };
    }
    default:
      return { run, effects: [], events };
  }
}

export function plannedTotalMs(run: Run): number {
  return totalDurationMs(run.templateSnapshot.stages);
}

export function currentDisplay(run: Run, monoNow: number): { clock: string; view: RunView } {
  const view = projectRun(run, monoNow);
  return { clock: formatClock(view.displayMs, run.settings.mode), view };
}

export function cloneForStorage(run: Run): Run {
  return structuredClone(run);
}

export { cloneTemplate };
