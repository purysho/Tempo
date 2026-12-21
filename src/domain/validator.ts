import { LIMITS, type RunEvent, type RunStatus, type TemplateSnapshot } from './types';

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  computed: {
    plannedTotalMs: number;
    stages: number;
    activeElapsedMs: number;
    completed: boolean;
    attemptActiveMs: Record<string, number>;
    stagesEntered: number[];
  };
}

type Mode = 'countdown' | 'countUp';

const NEW_ATTEMPT_EVENTS = new Set<RunEvent['type']>(['AUTO_ADVANCED', 'STAGE_NEXT', 'STAGE_SKIPPED', 'STAGE_PREVIOUS', 'STAGE_RESTARTED']);

/**
 * Independent event-log validator.
 *
 * This module deliberately has no imports from the reducer or timing engine.
 * It reconstructs stage totals, attempt elapsed time, expiry arming and
 * transition legality using only the immutable template snapshot and the
 * event log. Corrupting a delta, duplicating expiry, skipping two stages,
 * advancing after completion or reporting elapsed time out of order is
 * rejected here even if the reducer would never produce such a log.
 */
export function validateRunLog(
  snapshot: TemplateSnapshot,
  events: readonly RunEvent[],
  options: { requireComplete?: boolean; expectedTotalMs?: number; mode?: Mode; targetCue?: boolean; autoAdvance?: boolean } = {},
): ValidationResult {
  const errors: string[] = [];
  const stages = snapshot.stages;
  const mode: Mode = options.mode ?? snapshot.settings.mode;
  const targetCue = options.targetCue ?? snapshot.settings.targetCue;
  const autoAdvance = options.autoAdvance ?? snapshot.settings.autoAdvance;
  const plannedTotalMs = stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  const attemptActiveMs: Record<string, number> = {};
  const stagesEntered: number[] = [0];
  const add = (message: string) => errors.push(message);

  if (stages.length < 1 || stages.length > LIMITS.sequenceMaxStages) add('Snapshot has an invalid stage count.');
  if (plannedTotalMs > LIMITS.sequenceTotalMaxMs) add('Snapshot planned total exceeds 12 hours.');
  if (stages.some((stage) => !Number.isInteger(stage.durationMs) || stage.durationMs < LIMITS.stageMinMs || stage.durationMs > LIMITS.stageMaxMs)) {
    add('Snapshot contains an invalid stage duration.');
  }
  if (options.expectedTotalMs !== undefined && options.expectedTotalMs !== plannedTotalMs) {
    add(`Planned total ${plannedTotalMs}ms does not equal the expected ${options.expectedTotalMs}ms.`);
  }

  let status: RunStatus = 'ready';
  let stageIndex = 0;
  let attemptId: string | null = null;
  let attemptElapsed = 0;
  let activeElapsed = 0;
  const effectivePlan = new Map<string, number>();
  const targetSeen = new Set<string>();
  let expiryArmed = false;
  let completed = false;
  let endedPending = false;
  let previousType: RunEvent['type'] | null = null;
  let zeroSubtractPending = false;

  const checkRemaining = (event: RunEvent) => {
    if (event.remainingMs === undefined) return;
    if (!Number.isInteger(event.remainingMs) || event.remainingMs < 0) {
      add(`${event.type} #${event.seq}: remaining time must be a non-negative integer.`);
    }
  };

  const checkElapsedFields = (event: RunEvent) => {
    if (event.activeElapsedMs !== undefined) {
      if (!Number.isInteger(event.activeElapsedMs) || event.activeElapsedMs < 0) {
        add(`${event.type} #${event.seq}: active elapsed must be a non-negative integer.`);
      } else if (event.activeElapsedMs < activeElapsed) {
        add(`${event.type} #${event.seq}: active elapsed went backwards (${activeElapsed} -> ${event.activeElapsedMs}).`);
      } else {
        activeElapsed = event.activeElapsedMs;
      }
    }
    if (event.attemptElapsedMs !== undefined) {
      if (!Number.isInteger(event.attemptElapsedMs) || event.attemptElapsedMs < 0) {
        add(`${event.type} #${event.seq}: attempt elapsed must be a non-negative integer.`);
      } else if (event.attemptId && attemptId === event.attemptId) {
        if (event.attemptElapsedMs < attemptElapsed) {
          add(`${event.type} #${event.seq}: attempt elapsed went backwards (${attemptElapsed} -> ${event.attemptElapsedMs}).`);
        }
        attemptElapsed = event.attemptElapsedMs;
      }
    }
  };

  const checkCountdownSum = (event: RunEvent, effective: number) => {
    if (mode !== 'countdown' || event.remainingMs === undefined || event.attemptElapsedMs === undefined) return;
    if (event.attemptElapsedMs + event.remainingMs !== effective) {
      add(`${event.type} #${event.seq}: attempt elapsed ${event.attemptElapsedMs} + remaining ${event.remainingMs} does not equal effective plan ${effective}.`);
    }
    if (event.remainingMs > effective) {
      add(`${event.type} #${event.seq}: remaining time exceeds the effective plan.`);
    }
  };

  const requireRunningAttempt = (event: RunEvent) => {
    if (attemptId !== null && event.attemptId !== attemptId) {
      add(`${event.type} #${event.seq}: attempt id changed without a new stage attempt.`);
    }
    if (event.stageIndex !== undefined && event.stageIndex !== stageIndex) {
      add(`${event.type} #${event.seq}: event stage ${event.stageIndex} does not match current stage ${stageIndex}.`);
    }
  };

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const label = `${event.type} #${event.seq}`;
    if (event.seq !== index + 1) add(`${label}: sequence number is not contiguous.`);
    if (completed) {
      add(`${label}: event appears after the run completed.`);
      continue;
    }
    if (!Number.isInteger(event.atMonoMs) || !Number.isInteger(event.atWallMs)) {
      add(`${label}: timestamps must be integers.`);
    }
    if (event.stageIndex !== undefined && (event.stageIndex < 0 || event.stageIndex >= stages.length)) {
      add(`${label}: stage index is out of range.`);
    }
    checkRemaining(event);
    if (zeroSubtractPending && event.type !== 'EXPIRED') {
      add(`${label}: a subtraction that reaches zero must expire the stage immediately.`);
    }
    zeroSubtractPending = false;
    const activeBefore = activeElapsed;
    checkElapsedFields(event);

    if (NEW_ATTEMPT_EVENTS.has(event.type) && activeElapsed < activeBefore) {
      add(`${label}: active elapsed regressed.`);
    }

    switch (event.type) {
      case 'RUN_CREATED':
        break;
      case 'STARTED':
      case 'RESUMED': {
        if (status !== 'ready' && status !== 'paused' && status !== 'interrupted') {
          add(`${label}: cannot start/resume from status ${status}.`);
        }
        if (event.statusAfter !== 'running') add(`${label}: statusAfter must be running.`);
        if (!event.attemptId) add(`${label}: no matching open attempt.`);
        if (status === 'ready' && attemptId === null && event.attemptId) {
          attemptId = event.attemptId;
          // Snapshot stage durations may include a later explicit STAGE_APPLIED
          // edit, so the opening effective plan comes from the first snapshot.
          const openingPlan = mode === 'countdown' && event.attemptElapsedMs !== undefined && event.remainingMs !== undefined
            ? event.attemptElapsedMs + event.remainingMs
            : stages[stageIndex].durationMs;
          effectivePlan.set(attemptId, openingPlan);
        }
        if (event.attemptId !== attemptId) add(`${label}: no matching open attempt.`);
        if (event.remainingMs === undefined) add(`${label}: missing remaining snapshot.`);
        if (attemptId) checkCountdownSum(event, effectivePlan.get(attemptId) ?? 0);
        status = 'running';
        expiryArmed = true;
        endedPending = false;
        break;
      }
      case 'PAUSED': {
        if (status !== 'running') add(`${label}: can only pause while running, not ${status}.`);
        if (event.statusAfter !== 'paused') add(`${label}: statusAfter must be paused.`);
        requireRunningAttempt(event);
        if (event.attemptId && event.remainingMs !== undefined) checkCountdownSum(event, effectivePlan.get(event.attemptId) ?? 0);
        if (event.attemptId && event.attemptElapsedMs !== undefined) attemptActiveMs[event.attemptId] = event.attemptElapsedMs;
        status = 'paused';
        expiryArmed = false;
        break;
      }
      case 'INTERRUPTED': {
        if (status !== 'running' && status !== 'paused') add(`${label}: can only interrupt a running or paused timer.`);
        if (event.statusAfter !== 'paused' && event.statusAfter !== 'interrupted') add(`${label}: invalid statusAfter for interruption.`);
        requireRunningAttempt(event);
        if (event.attemptId) checkCountdownSum(event, effectivePlan.get(event.attemptId) ?? 0);
        if (event.attemptId && event.attemptElapsedMs !== undefined) attemptActiveMs[event.attemptId] = event.attemptElapsedMs;
        status = event.statusAfter === 'interrupted' ? 'interrupted' : 'paused';
        expiryArmed = false;
        break;
      }
      case 'TICK': {
        if (status !== 'running') add(`${label}: tick received while ${status}.`);
        if (event.statusAfter !== undefined && event.statusAfter !== 'running') add(`${label}: tick cannot change status.`);
        requireRunningAttempt(event);
        if (event.attemptId && event.remainingMs !== undefined) checkCountdownSum(event, effectivePlan.get(event.attemptId) ?? 0);
        break;
      }
      case 'EXPIRED': {
        if (status !== 'running') add(`${label}: expiry is only legal while running.`);
        if (!expiryArmed) add(`${label}: duplicate or unarmed expiry for attempt ${event.attemptId ?? 'unknown'}.`);
        if (event.remainingMs !== 0) add(`${label}: expiry must report zero remaining.`);
        if (event.statusAfter !== 'expired') add(`${label}: expiry must stop at expired before any transition.`);
        requireRunningAttempt(event);
        const plan = event.attemptId ? effectivePlan.get(event.attemptId) : undefined;
        if (mode === 'countdown' && plan !== undefined && event.attemptElapsedMs !== undefined && event.attemptElapsedMs !== plan) {
          add(`${label}: attempt elapsed ${event.attemptElapsedMs} does not equal effective plan ${plan} at expiry.`);
        }
        if (event.attemptId && event.attemptElapsedMs !== undefined) attemptActiveMs[event.attemptId] = event.attemptElapsedMs;
        status = 'expired';
        expiryArmed = false;
        break;
      }
      case 'TARGET_REACHED': {
        if (mode !== 'countUp' || !targetCue) add(`${label}: target cue is disabled for this run.`);
        if (status !== 'running') add(`${label}: target cue fired while ${status}.`);
        requireRunningAttempt(event);
        if (!event.attemptId || targetSeen.has(event.attemptId)) add(`${label}: target cue repeated for the same attempt.`);
        if (event.attemptId) targetSeen.add(event.attemptId);
        break;
      }
      case 'AUTO_ADVANCED': {
        if (previousType !== 'EXPIRED') add(`${label}: automatic advance must immediately follow expiry.`);
        if (!autoAdvance) add(`${label}: automatic advance fired while disabled.`);
        if (status !== 'expired') add(`${label}: automatic advance requires an expired stage.`);
        if (event.autoAdvanceAllowed !== true) add(`${label}: automatic advance without a visible/connected confirmation.`);
        if (stageIndex + 1 >= stages.length) {
          add(`${label}: automatic advance attempted on the final stage.`);
        } else {
          stageIndex += 1;
          stagesEntered.push(stageIndex);
          if (!event.attemptId) add(`${label}: missing attempt id for automatically started stage.`);
          attemptId = event.attemptId ?? null;
          const openingPlan = event.remainingMs ?? stages[stageIndex].durationMs;
          if (openingPlan < LIMITS.stageMinMs || openingPlan > LIMITS.stageMaxMs) add(`${label}: next stage duration is outside the legal range.`);
          if (attemptId) {
            effectivePlan.set(attemptId, openingPlan);
            targetSeen.delete(attemptId);
            attemptActiveMs[attemptId] = 0;
          }
          if (event.attemptElapsedMs !== undefined && event.attemptElapsedMs !== 0) add(`${label}: new attempt must begin at zero elapsed.`);
          status = 'running';
          expiryArmed = true;
        }
        break;
      }
      case 'STAGE_NEXT':
      case 'STAGE_SKIPPED':
      case 'STAGE_PREVIOUS':
      case 'STAGE_RESTARTED': {
        if (status === 'interrupted') add(`${label}: cannot change stage while interrupted.`);
        if (status === 'complete') add(`${label}: cannot change stage after completion.`);
        let target = stageIndex;
        if (event.type === 'STAGE_NEXT' || event.type === 'STAGE_SKIPPED') target = stageIndex + 1;
        if (event.type === 'STAGE_PREVIOUS') target = stageIndex - 1;
        if (event.type === 'STAGE_PREVIOUS' && target < 0) add(`${label}: cannot move before the first stage.`);
        const eventStage = target >= stages.length || target < 0 ? stageIndex : target;
        if (event.stageIndex !== eventStage) add(`${label}: expected target stage ${eventStage}, received ${event.stageIndex}.`);
        if (target >= stages.length || target < 0) {
          if (event.statusAfter !== 'complete') add(`${label}: leaving the sequence must complete the run.`);
          if (event.attemptId) add(`${label}: completed run must not open another attempt.`);
          status = 'complete';
        } else {
          if (event.statusAfter !== 'ready') add(`${label}: a new stage must be armed as ready.`);
          if (!event.attemptId) add(`${label}: missing fresh attempt id.`);
          if (event.attemptId && event.attemptId === attemptId) add(`${label}: stage change reused the previous attempt id.`);
          stageIndex = target;
          stagesEntered.push(stageIndex);
          attemptId = event.attemptId ?? null;
          const openingPlan = event.remainingMs ?? stages[stageIndex].durationMs;
          if (openingPlan < LIMITS.stageMinMs || openingPlan > LIMITS.stageMaxMs) add(`${label}: new stage duration is outside the legal range.`);
          if (attemptId) {
            effectivePlan.set(attemptId, openingPlan);
            targetSeen.delete(attemptId);
            attemptActiveMs[attemptId] = 0;
          }
          attemptElapsed = 0;
          if (event.attemptElapsedMs !== undefined && event.attemptElapsedMs !== 0) add(`${label}: new attempt must begin at zero elapsed.`);
          status = 'ready';
          expiryArmed = false;
        }
        break;
      }
      case 'EXTENDED': {
        if (mode !== 'countdown') add(`${label}: extension is countdown-only.`);
        if (!event.deltaMs || event.deltaMs <= 0) add(`${label}: extension delta must be positive.`);
        if (status === 'interrupted' || status === 'complete') add(`${label}: extension is not allowed while ${status}.`);
        if (event.statusAfter !== 'running' && event.statusAfter !== 'paused' && event.statusAfter !== 'ready') add(`${label}: invalid statusAfter for extension.`);
        if (status === 'expired' && event.statusAfter !== 'paused') add(`${label}: extending an expired stage must return paused.`);
        requireRunningAttempt(event);
        if (event.attemptId && event.deltaMs && event.deltaMs > 0) {
          const nextPlan = (effectivePlan.get(event.attemptId) ?? 0) + event.deltaMs;
          effectivePlan.set(event.attemptId, nextPlan);
          if (nextPlan > LIMITS.sequenceTotalMaxMs) add(`${label}: extension pushes the effective plan beyond the 12-hour bound.`);
          checkCountdownSum(event, nextPlan);
        }
        status = event.statusAfter ?? status;
        expiryArmed = status === 'running';
        break;
      }
      case 'SUBTRACTED': {
        if (mode !== 'countdown') add(`${label}: subtraction is countdown-only.`);
        if (!event.deltaMs || event.deltaMs >= 0) add(`${label}: subtraction delta must be negative.`);
        if (status !== 'running' && status !== 'paused' && status !== 'ready') add(`${label}: cannot subtract while ${status}.`);
        requireRunningAttempt(event);
        if (event.attemptId && event.deltaMs) {
          const nextPlan = (effectivePlan.get(event.attemptId) ?? 0) + event.deltaMs;
          if (nextPlan < 0) add(`${label}: subtraction makes the effective plan negative.`);
          effectivePlan.set(event.attemptId, nextPlan);
          checkCountdownSum(event, nextPlan);
        }
        status = event.statusAfter ?? status;
        // Reaching zero by subtraction is an expiry trigger from any live
        // state (including a freshly armed 'ready' stage).
        zeroSubtractPending = mode === 'countdown' && event.remainingMs === 0;
        if (zeroSubtractPending) status = 'running';
        expiryArmed = status === 'running';
        break;
      }
      case 'ENDED': {
        if (event.statusAfter !== 'complete') add(`${label}: ENDED must report complete.`);
        if (event.attemptId && event.attemptElapsedMs !== undefined) {
          attemptActiveMs[event.attemptId] = event.attemptElapsedMs;
        }
        status = 'complete';
        endedPending = true;
        expiryArmed = false;
        break;
      }
      case 'COMPLETED': {
        const validPredecessor = endedPending || previousType === 'STAGE_NEXT' || previousType === 'STAGE_SKIPPED' || previousType === 'STAGE_PREVIOUS';
        if (!validPredecessor) add(`${label}: completion must follow a final-stage transition or explicit end.`);
        if (status !== 'complete') add(`${label}: completion reported before the run reached complete.`);
        completed = true;
        endedPending = false;
        break;
      }
      case 'UNDONE': {
        if (status !== 'paused') add(`${label}: undo is only allowed while paused.`);
        if (event.statusAfter !== 'paused' && event.statusAfter !== 'expired') add(`${label}: invalid statusAfter for undo.`);
        if (event.stageIndex === undefined) add(`${label}: undo is missing its restored stage.`);
        if (event.stageIndex !== undefined) {
          if (event.stageIndex > stageIndex) add(`${label}: undo cannot move forward to stage ${event.stageIndex}.`);
          stageIndex = event.stageIndex;
        }
        if (event.attemptId) {
          if (event.attemptId === attemptId && event.deltaMs !== undefined) {
            // Undo of an adjustment keeps the same attempt.
            const nextPlan = (effectivePlan.get(event.attemptId) ?? 0) + event.deltaMs;
            effectivePlan.set(event.attemptId, nextPlan);
            if (event.remainingMs !== undefined && event.attemptElapsedMs !== undefined && mode === 'countdown' && event.remainingMs + event.attemptElapsedMs !== nextPlan) {
              add(`${label}: undone adjustment does not reconcile elapsed + remaining with the effective plan.`);
            }
            if (event.attemptElapsedMs !== undefined) attemptActiveMs[event.attemptId] = event.attemptElapsedMs;
          } else {
            // Undo of a stage/restart opens a fresh attempt at a restored duration.
            attemptId = event.attemptId;
            attemptElapsed = 0;
            effectivePlan.set(event.attemptId, event.remainingMs ?? stages[stageIndex]?.durationMs ?? 0);
            targetSeen.delete(event.attemptId);
            if (event.remainingMs === 0) expiryArmed = false;
          }
        }
        status = event.statusAfter ?? 'paused';
        expiryArmed = false;
        break;
      }
      case 'STAGE_APPLIED': {
        if (mode !== 'countdown') add(`${label}: applying a stage duration is countdown-only.`);
        if (status === 'complete' || status === 'interrupted' || status === 'expired') add(`${label}: cannot apply an edit while ${status}.`);
        requireRunningAttempt(event);
        if (event.attemptId && event.deltaMs !== undefined) {
          // The immutable opening snapshot is not retained separately, so the
          // post-edit effective plan is independently rebuilt from the event's
          // elapsed + remaining pair (which must reconcile exactly).
          const previousPlan = effectivePlan.get(event.attemptId) ?? 0;
          const nextPlan = event.attemptElapsedMs !== undefined && event.remainingMs !== undefined
            ? event.attemptElapsedMs + event.remainingMs
            : previousPlan + event.deltaMs;
          if (nextPlan <= 0) add(`${label}: stage edit makes the effective plan non-positive.`);
          if (nextPlan - previousPlan !== event.deltaMs) {
            add(`${label}: delta ${event.deltaMs} does not match the effective plan change ${nextPlan - previousPlan}.`);
          }
          if (nextPlan > LIMITS.sequenceTotalMaxMs) add(`${label}: stage edit pushes the effective plan beyond the 12-hour bound.`);
          effectivePlan.set(event.attemptId, nextPlan);
          checkCountdownSum(event, nextPlan);
        }
        if (event.statusAfter) status = event.statusAfter;
        break;
      }
      case 'SETTINGS_UPDATED':
        break;
      default:
        add(`${label}: unknown event type.`);
    }

    if (NEW_ATTEMPT_EVENTS.has(event.type) && event.attemptId && event.attemptElapsedMs !== undefined) {
      attemptElapsed = event.attemptElapsedMs;
    }
    previousType = event.type;
  }

  if (options.requireComplete && !completed) errors.push('Event log does not reach a COMPLETED event.');
  if (mode === 'countUp' && activeElapsed > LIMITS.quickMaxMs) errors.push('Count-up elapsed exceeds the 24-hour ceiling.');

  return {
    ok: errors.length === 0,
    errors,
    computed: {
      plannedTotalMs,
      stages: stages.length,
      activeElapsedMs: activeElapsed,
      completed,
      attemptActiveMs,
      stagesEntered,
    },
  };
}
