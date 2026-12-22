import { LIMITS, type Run, type TimerMode } from '../domain/types';
import { activeAttemptIndex, formatClock, projectRun } from '../domain/timing';
import { currentStage } from '../domain/template';

export const PROJECTOR_CHANNEL = 'tempo-projector-v1';

export interface ProjectorSnapshot {
  seq: number;
  runId: string;
  revision: number;
  status: Run['status'];
  mode: TimerMode;
  stageIndex: number;
  stageCount: number;
  clock: string;
  displayMs: number;
  remainingMs: number;
  activeElapsedMs: number;
  progress: number;
  title: string;
  instructions: string;
  nextTitle: string | null;
  expiry: boolean;
  targetReached: boolean;
  showTimer: boolean;
  showInstructions: boolean;
  showNextTitle: boolean;
  highContrast: boolean;
  textScale: number;
  quick: boolean;
  /** True for a clock chain, so the projector can say "Clock 1 of 3" instead of "Stage 1 of 3". */
  chain: boolean;
}

export type HostMessage =
  | { channel: typeof PROJECTOR_CHANNEL; kind: 'snapshot'; token: string; snapshot: ProjectorSnapshot }
  | { channel: typeof PROJECTOR_CHANNEL; kind: 'heartbeat'; token: string; seq: number }
  | { channel: typeof PROJECTOR_CHANNEL; kind: 'bye'; token: string };

export type ProjectorMessage =
  | { channel: typeof PROJECTOR_CHANNEL; kind: 'ready' | 'ack' | 'closed'; token: string; clientId: string };

export function isProjectorToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

export function randomProjectorToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0')).join('');
}

function isString(value: unknown, max: number): value is string {
  return typeof value === 'string' && Array.from(value).length <= max;
}

function isBool(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isSafeNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

const SNAPSHOT_KEYS = new Set([
  'seq', 'runId', 'revision', 'status', 'mode', 'stageIndex', 'stageCount', 'clock', 'displayMs',
  'remainingMs', 'activeElapsedMs', 'progress', 'title', 'instructions', 'nextTitle', 'expiry',
  'targetReached', 'showTimer', 'showInstructions', 'showNextTitle', 'highContrast', 'textScale', 'quick', 'chain',
]);

const STATUSES = new Set(['ready', 'running', 'paused', 'expired', 'complete', 'interrupted']);

/**
 * Strict allowlist validation for any snapshot accepted by the read-only
 * projector. Unknown fields are rejected; teacher-only notes are not part of
 * the schema and therefore can never cross the channel.
 */
export function isValidProjectorSnapshot(value: unknown): value is ProjectorSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const snapshot = value as Record<string, unknown>;
  if (Object.keys(snapshot).some((key) => !SNAPSHOT_KEYS.has(key))) return false;
  if (SNAPSHOT_KEYS.size !== Object.keys(snapshot).length) return false;
  if (!Number.isInteger(snapshot.seq) || (snapshot.seq as number) < 1) return false;
  if (typeof snapshot.runId !== 'string' || snapshot.runId.length < 1 || snapshot.runId.length > 128) return false;
  if (!Number.isInteger(snapshot.revision) || (snapshot.revision as number) < 0) return false;
  if (!STATUSES.has(snapshot.status as string)) return false;
  if (snapshot.mode !== 'countdown' && snapshot.mode !== 'countUp') return false;
  if (!Number.isInteger(snapshot.stageIndex) || (snapshot.stageIndex as number) < 0) return false;
  if (!Number.isInteger(snapshot.stageCount) || (snapshot.stageCount as number) < 1 || (snapshot.stageCount as number) > LIMITS.sequenceMaxStages) return false;
  if ((snapshot.stageIndex as number) >= (snapshot.stageCount as number)) return false;
  if (typeof snapshot.clock !== 'string' || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(snapshot.clock)) return false;
  if (!isSafeNumber(snapshot.displayMs, 0, LIMITS.quickMaxMs)) return false;
  if (!isSafeNumber(snapshot.remainingMs, 0, LIMITS.quickMaxMs)) return false;
  if (!isSafeNumber(snapshot.activeElapsedMs, 0, LIMITS.quickMaxMs)) return false;
  if (!isSafeNumber(snapshot.progress, 0, 1)) return false;
  if (!isString(snapshot.title, LIMITS.titleMax)) return false;
  if (!isString(snapshot.instructions, LIMITS.instructionsMax)) return false;
  if (!(snapshot.nextTitle === null || isString(snapshot.nextTitle, LIMITS.titleMax))) return false;
  for (const key of ['expiry', 'targetReached', 'showTimer', 'showInstructions', 'showNextTitle', 'highContrast', 'quick', 'chain'] as const) {
    if (!isBool(snapshot[key])) return false;
  }
  if (!Number.isInteger(snapshot.textScale) || (snapshot.textScale as number) < 0 || (snapshot.textScale as number) > 4) return false;
  return true;
}

export function createProjectorSnapshot(run: Run, seq: number, monoNow: number): ProjectorSnapshot {
  const view = projectRun(run, monoNow);
  const stage = currentStage(run);
  const nextStage = run.stageIndex + 1 < run.templateSnapshot.stages.length ? run.templateSnapshot.stages[run.stageIndex + 1] : null;
  const attemptIndex = activeAttemptIndex(run);
  const targetReached = run.settings.mode === 'countUp'
    && Boolean(
      (run.settings.targetCue && (run.targetCuedAttemptId === run.attempts[attemptIndex]?.id || view.remainingMs <= 0))
      || view.attemptElapsedMs >= LIMITS.quickMaxMs,
    );
  return {
    seq,
    runId: run.id,
    revision: run.revision,
    status: run.status,
    mode: run.settings.mode,
    stageIndex: run.stageIndex,
    stageCount: run.templateSnapshot.stages.length,
    clock: formatClock(view.displayMs, run.settings.mode),
    displayMs: view.displayMs,
    remainingMs: view.remainingMs,
    activeElapsedMs: view.activeElapsedMs,
    progress: view.progress,
    // Quick timers carry their optional label in the stage title; private notes
    // are never part of this snapshot.
    title: stage.title,
    instructions: run.settings.showInstructions ? stage.instructions : '',
    nextTitle: run.settings.showNextTitle && nextStage ? nextStage.title : null,
    expiry: run.status === 'expired' || targetReached,
    targetReached,
    showTimer: run.settings.showTimer,
    showInstructions: run.settings.showInstructions,
    showNextTitle: run.settings.showNextTitle,
    highContrast: run.settings.highContrast,
    textScale: run.settings.textScale,
    quick: run.quick,
    chain: run.chain,
  };
}

export function encodeHostMessage(message: HostMessage): HostMessage {
  return message;
}

export function parseHostMessage(raw: unknown, expectedToken: string): HostMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const message = raw as Partial<HostMessage>;
  if (message.channel !== PROJECTOR_CHANNEL || message.token !== expectedToken) return null;
  if (message.kind === 'snapshot') {
    return isValidProjectorSnapshot(message.snapshot) ? (message as HostMessage) : null;
  }
  if (message.kind === 'heartbeat') {
    return Number.isInteger(message.seq) && (message.seq as number) >= 1 ? (message as HostMessage) : null;
  }
  if (message.kind === 'bye') return message as HostMessage;
  return null;
}

export function parseProjectorMessage(raw: unknown, expectedToken: string): ProjectorMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const message = raw as Partial<ProjectorMessage>;
  if (message.channel !== PROJECTOR_CHANNEL || message.token !== expectedToken) return null;
  if (message.kind !== 'ready' && message.kind !== 'ack' && message.kind !== 'closed') return null;
  if (typeof message.clientId !== 'string' || message.clientId.length < 1 || message.clientId.length > 128) return null;
  return message as ProjectorMessage;
}

export type ReceiveCore =
  | { accepted: true; snapshot: ProjectorSnapshot; heartbeatOnly: false }
  | { accepted: true; snapshot: ProjectorSnapshot | null; heartbeatOnly: true }
  | { accepted: false; snapshot: ProjectorSnapshot | null; reason: string };

export type ReceiveResult = ReceiveCore & { stale: boolean };

/**
 * Read-only projector receiver. It never sends timer actions, only receipts.
 * Out-of-order or replayed snapshot sequence numbers are ignored, and the
 * display becomes stale after three seconds without a valid heartbeat.
 */
export class ProjectorReceiver {
  private lastSeq = 0;
  private current: ProjectorSnapshot | null = null;
  private lastHeardMono = 0;
  private stale = true;
  private closed = false;

  constructor(private readonly token: string) {}

  receive(raw: unknown, monoNow: number): ReceiveResult {
    const result = this.apply(raw, monoNow);
    this.stale = this.closed || this.lastHeardMono === 0 || monoNow - this.lastHeardMono > LIMITS.staleProjectorMs;
    return { ...result, stale: this.stale };
  }

  private apply(raw: unknown, monoNow: number): ReceiveCore {
    const message = parseHostMessage(raw, this.token);
    if (!message) return { accepted: false, snapshot: this.current, reason: 'invalid-or-wrong-token' };
    if (message.kind === 'bye') {
      this.closed = true;
      return { accepted: true, snapshot: this.current, heartbeatOnly: true };
    }
    if (message.kind === 'heartbeat') {
      if (message.seq < this.lastSeq) return { accepted: false, snapshot: this.current, reason: 'stale-heartbeat' };
      this.lastHeardMono = monoNow;
      return { accepted: true, snapshot: this.current, heartbeatOnly: true };
    }
    if (message.snapshot.seq <= this.lastSeq) {
      return { accepted: false, snapshot: this.current, reason: 'stale-or-duplicate-sequence' };
    }
    this.lastSeq = message.snapshot.seq;
    this.current = message.snapshot;
    this.lastHeardMono = monoNow;
    this.closed = false;
    return { accepted: true, snapshot: this.current, heartbeatOnly: false };
  }

  tick(monoNow: number): { stale: boolean; snapshot: ProjectorSnapshot | null } {
    this.stale = this.closed || this.lastHeardMono === 0 || monoNow - this.lastHeardMono > LIMITS.staleProjectorMs;
    return { stale: this.stale, snapshot: this.current };
  }

  get lastSequence(): number {
    return this.lastSeq;
  }
}
