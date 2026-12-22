export const LIMITS = {
  stageMinMs: 1_000,
  stageMaxMs: 7_200_000,
  sequenceMaxStages: 40,
  sequenceTotalMaxMs: 43_200_000,
  quickMaxMs: 86_400_000,
  chainMaxClocks: 12,
  titleMax: 100,
  instructionsMax: 500,
  noteMax: 500,
  maxTemplates: 100,
  maxRunSummaries: 100,
  maxBackupBytes: 5 * 1024 * 1024,
  checkpointIntervalMs: 1_000,
  interruptionGapMs: 5_000,
  staleProjectorMs: 3_000,
  minTouchTargetPx: 44,
} as const;

export const STAGE_KINDS = [
  'warmup',
  'instruction',
  'individual',
  'pair',
  'group',
  'review',
  'transition',
  'custom',
] as const;

export type StageKind = (typeof STAGE_KINDS)[number];

export interface Stage {
  id: string;
  title: string;
  instructions: string;
  privateNote: string;
  durationMs: number;
  kind: StageKind;
}

export type TimerMode = 'countdown' | 'countUp';

export interface TemplateSettings {
  autoAdvance: boolean;
  mode: TimerMode;
  targetCue: boolean;
  soundEnabled: boolean;
  showTimer: boolean;
  showInstructions: boolean;
  showNextTitle: boolean;
  highContrast: boolean;
  textScale: number;
}

export interface Template {
  id: string;
  title: string;
  stages: Stage[];
  settings: TemplateSettings;
  builtin: boolean;
  createdAt: number;
  updatedAt: number;
  /** Set only for the two bundled demo templates (stable localisation keys). */
  demoKey?: 'oralEnglish40' | 'revision15';
}

export interface TemplateSnapshot {
  title: string;
  stages: Stage[];
  settings: TemplateSettings;
}

export type RunStatus = 'ready' | 'running' | 'paused' | 'expired' | 'complete' | 'interrupted';

export type AttemptOutcome =
  | 'active'
  | 'interrupted'
  | 'expired'
  | 'completed'
  | 'skipped'
  | 'left'
  | 'restarted'
  | 'ended'
  | 'undone';

export interface Adjustment {
  atMonoMs: number;
  deltaMs: number;
}

export interface Attempt {
  id: string;
  stageId: string;
  attemptNo: number;
  plannedMs: number;
  activeMs: number;
  outcome: AttemptOutcome;
  adjustments: Adjustment[];
  startedAtWallMs: number;
  endedAtWallMs: number | null;
}

export interface UndoEntry {
  id: string;
  kind: 'stage' | 'restart' | 'adjust';
  fromStageIndex: number;
  fromRemainingMs: number;
  adjustmentDeltaMs: number;
  toAttemptId: string;
  atMonoMs: number;
}

export type InterruptionReason = 'hidden' | 'suspension' | 'clock-jump' | 'projector' | 'reload' | 'storage' | 'manual';

export interface Run {
  id: string;
  templateSnapshot: TemplateSnapshot;
  stageIndex: number;
  status: RunStatus;
  /** Monotonic anchor; null while not running. */
  anchorMonoMs: number | null;
  anchorRemainingMs: number;
  /** Active attempt elapsed at the anchor. */
  anchorElapsedMs: number;
  /** Total active elapsed at the anchor (before the current running delta). */
  anchorActiveElapsedMs: number;
  /** Last checkpointed countdown remaining (0 when count-up target passed). */
  remainingMs: number;
  /** Last checkpointed total active elapsed, captured at lastObservedMonoMs. */
  activeElapsedMs: number;
  attempts: Attempt[];
  revision: number;
  settings: TemplateSettings;
  startedAtWallMs: number;
  updatedAtWallMs: number;
  completedAtWallMs: number | null;
  lastObservedMonoMs: number;
  lastObservedWallMs: number;
  targetCuedAttemptId: string | null;
  lastExpiryKey: string | null;
  interruption: InterruptionReason | null;
  undoStack: UndoEntry[];
  sourceTemplateId: string | null;
  quick: boolean;
  /** True for a clock chain: labelled countdown clocks that hand over automatically. */
  chain: boolean;
}

/** One clock in a chain. Labels are optional; duration is 1 s – 120 min. */
export interface ChainClock {
  label: string;
  durationMs: number;
}

export interface TimeSample {
  mono: number;
  wall: number;
}

export type RunAction =
  | { type: 'START'; at: TimeSample; autoAdvanceAllowed?: boolean }
  | { type: 'RESUME'; at: TimeSample }
  | { type: 'PAUSE'; at: TimeSample }
  | { type: 'TICK'; at: TimeSample; autoAdvanceAllowed: boolean }
  | { type: 'INTERRUPT'; at: TimeSample; reason: InterruptionReason }
  | { type: 'NEXT'; at: TimeSample }
  | { type: 'SKIP'; at: TimeSample }
  | { type: 'PREVIOUS'; at: TimeSample }
  | { type: 'RESTART'; at: TimeSample }
  | { type: 'EXTEND'; at: TimeSample; deltaMs: number }
  | { type: 'SUBTRACT'; at: TimeSample; deltaMs: number }
  | { type: 'END'; at: TimeSample }
  | { type: 'UNDO'; at: TimeSample }
  | { type: 'UPDATE_SETTINGS'; settings: Partial<TemplateSettings> }
  | { type: 'APPLY_CURRENT_STAGE'; stage: Stage; at: TimeSample; autoAdvanceAllowed?: boolean }
  | { type: 'RESTORE'; at: TimeSample };

export type DomainEffect =
  | { type: 'expired'; attemptId: string; stageIndex: number; autoAdvanced: boolean; final: boolean }
  | { type: 'targetReached'; attemptId: string; stageIndex: number }
  | { type: 'stageChanged'; stageIndex: number; reason: 'next' | 'skip' | 'previous' | 'auto' | 'restart' | 'undo' }
  | { type: 'completed'; stageIndex: number }
  | { type: 'interrupted'; reason: InterruptionReason };

export interface Reduction {
  run: Run;
  effects: DomainEffect[];
  events: RunEvent[];
}

export interface RunSummary {
  id: string;
  title: string;
  completedAtWallMs: number;
  plannedMs: number;
  actualMs: number;
  stagesPlanned: number;
  stagesTouched: number;
  skipped: number;
  extendedMs: number;
  attempts: Attempt[];
  quick: boolean;
}

export type RunEventType =
  | 'RUN_CREATED'
  | 'STARTED'
  | 'PAUSED'
  | 'INTERRUPTED'
  | 'RESUMED'
  | 'TICK'
  | 'EXPIRED'
  | 'TARGET_REACHED'
  | 'AUTO_ADVANCED'
  | 'STAGE_NEXT'
  | 'STAGE_SKIPPED'
  | 'STAGE_PREVIOUS'
  | 'STAGE_RESTARTED'
  | 'EXTENDED'
  | 'SUBTRACTED'
  | 'ENDED'
  | 'COMPLETED'
  | 'UNDONE'
  | 'STAGE_APPLIED'
  | 'SETTINGS_UPDATED';

export interface RunEvent {
  seq: number;
  type: RunEventType;
  atMonoMs: number;
  atWallMs: number;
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
