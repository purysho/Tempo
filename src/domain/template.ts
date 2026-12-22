import { LIMITS, STAGE_KINDS, type ChainClock, type Run, type Stage, type StageKind, type Template, type TemplateSettings } from './types';

export const DEFAULT_SETTINGS: TemplateSettings = {
  autoAdvance: false,
  mode: 'countdown',
  targetCue: true,
  soundEnabled: false,
  showTimer: true,
  showInstructions: true,
  showNextTitle: true,
  highContrast: false,
  textScale: 0,
};

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isFiniteInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value);

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function textLength(value: string): number {
  // Array.from counts Unicode code points rather than UTF-16 code units.
  return Array.from(value).length;
}

export function isStageKind(value: unknown): value is StageKind {
  return typeof value === 'string' && (STAGE_KINDS as readonly string[]).includes(value);
}

export function validateStage(stage: unknown, path = 'stage'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isObject(stage)) return [{ path, code: 'type', message: 'Stage must be an object.' }];
  if (!isUuid(stage.id)) issues.push({ path: `${path}.id`, code: 'uuid', message: 'Stage id must be a UUID.' });
  if (typeof stage.title !== 'string' || textLength(stage.title.trim()) < 1) {
    issues.push({ path: `${path}.title`, code: 'required', message: 'Stage title is required.' });
  } else if (textLength(stage.title) > LIMITS.titleMax) {
    issues.push({ path: `${path}.title`, code: 'maxLength', message: `Stage title must be at most ${LIMITS.titleMax} characters.` });
  }
  if (typeof stage.instructions !== 'string' || textLength(stage.instructions) > LIMITS.instructionsMax) {
    issues.push({ path: `${path}.instructions`, code: 'maxLength', message: `Instructions must be at most ${LIMITS.instructionsMax} characters.` });
  }
  if (typeof stage.privateNote !== 'string' || textLength(stage.privateNote) > LIMITS.noteMax) {
    issues.push({ path: `${path}.privateNote`, code: 'maxLength', message: `Private note must be at most ${LIMITS.noteMax} characters.` });
  }
  if (!isFiniteInteger(stage.durationMs) || stage.durationMs < LIMITS.stageMinMs || stage.durationMs > LIMITS.stageMaxMs) {
    issues.push({ path: `${path}.durationMs`, code: 'duration', message: 'Stage duration must be between 1 second and 120 minutes.' });
  }
  if (!isStageKind(stage.kind)) {
    issues.push({ path: `${path}.kind`, code: 'kind', message: 'Unknown stage type.' });
  }
  return issues;
}

export function validateSettings(settings: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isObject(settings)) return [{ path: 'settings', code: 'type', message: 'Settings must be an object.' }];
  for (const key of ['autoAdvance', 'targetCue', 'soundEnabled', 'showTimer', 'showInstructions', 'showNextTitle', 'highContrast'] as const) {
    if (typeof settings[key] !== 'boolean') {
      issues.push({ path: `settings.${key}`, code: 'boolean', message: `${key} must be true or false.` });
    }
  }
  if (settings.mode !== 'countdown' && settings.mode !== 'countUp') {
    issues.push({ path: 'settings.mode', code: 'enum', message: 'Timer mode must be countdown or countUp.' });
  }
  if (!isFiniteInteger(settings.textScale) || settings.textScale < 0 || settings.textScale > 4) {
    issues.push({ path: 'settings.textScale', code: 'range', message: 'Text scale must be between 0 and 4.' });
  }
  if (issues.some((issue) => issue.path === 'settings.mode' || issue.path === 'settings.autoAdvance' || issue.path === 'settings.targetCue' || issue.path === 'settings.soundEnabled' || issue.path.startsWith('settings.show') || issue.path === 'settings.highContrast' || issue.path === 'settings.textScale')) {
    return issues;
  }
  return issues;
}

export function validateTemplate(template: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isObject(template)) return [{ path: 'template', code: 'type', message: 'Template must be an object.' }];
  if (!isUuid(template.id)) issues.push({ path: 'id', code: 'uuid', message: 'Template id must be a UUID.' });
  if (typeof template.title !== 'string' || textLength(template.title.trim()) < 1) {
    issues.push({ path: 'title', code: 'required', message: 'Template title is required.' });
  } else if (textLength(template.title) > LIMITS.titleMax) {
    issues.push({ path: 'title', code: 'maxLength', message: `Template title must be at most ${LIMITS.titleMax} characters.` });
  }
  if (typeof template.builtin !== 'boolean') issues.push({ path: 'builtin', code: 'boolean', message: 'builtin must be true or false.' });
  if (!isFiniteInteger(template.createdAt) || template.createdAt < 0) issues.push({ path: 'createdAt', code: 'timestamp', message: 'createdAt must be a non-negative integer.' });
  if (!isFiniteInteger(template.updatedAt) || template.updatedAt < 0) issues.push({ path: 'updatedAt', code: 'timestamp', message: 'updatedAt must be a non-negative integer.' });
  issues.push(...validateSettings(template.settings));
  if (!Array.isArray(template.stages)) {
    issues.push({ path: 'stages', code: 'type', message: 'Stages must be an array.' });
    return issues;
  }
  if (template.stages.length < 1 || template.stages.length > LIMITS.sequenceMaxStages) {
    issues.push({ path: 'stages', code: 'count', message: `A sequence must contain 1–${LIMITS.sequenceMaxStages} stages.` });
  }
  const ids = new Set<string>();
  let total = 0;
  template.stages.forEach((stage, index) => {
    issues.push(...validateStage(stage, `stages[${index}]`));
    if (isObject(stage)) {
      if (typeof stage.id === 'string') {
        if (ids.has(stage.id)) issues.push({ path: `stages[${index}].id`, code: 'duplicate', message: 'Stage ids must be unique.' });
        ids.add(stage.id);
      }
      if (isFiniteInteger(stage.durationMs)) total += stage.durationMs;
    }
  });
  if (total > LIMITS.sequenceTotalMaxMs) {
    issues.push({ path: 'stages', code: 'totalDuration', message: 'Total sequence duration must not exceed 12 hours.' });
  }
  return issues;
}

export function totalDurationMs(stages: readonly Pick<Stage, 'durationMs'>[]): number {
  return stages.reduce((sum, stage) => sum + stage.durationMs, 0);
}

export function validateQuickDuration(mode: TemplateSettings['mode'], durationMs: number, targetCue: boolean): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const max = mode === 'countUp' ? LIMITS.quickMaxMs : LIMITS.stageMaxMs;
  if (!isFiniteInteger(durationMs) || durationMs < LIMITS.stageMinMs || durationMs > max) {
    issues.push({
      path: 'durationMs',
      code: 'duration',
      message: mode === 'countUp'
        ? 'Count-up limit must be between 1 second and 24 hours.'
        : 'Quick timer duration must be between 1 second and 120 minutes.',
    });
  }
  if (mode === 'countUp' && targetCue && durationMs > LIMITS.quickMaxMs) {
    issues.push({ path: 'durationMs', code: 'duration', message: 'Count-up target must not exceed 24 hours.' });
  }
  return issues;
}

/** Validate the clocks of a chain before it becomes a run. */
export function validateChainClocks(clocks: readonly ChainClock[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (clocks.length < 1 || clocks.length > LIMITS.chainMaxClocks) {
    issues.push({ path: 'clocks', code: 'count', message: `A chain must contain 1–${LIMITS.chainMaxClocks} clocks.` });
  }
  clocks.forEach((clock, index) => {
    if (typeof clock.label !== 'string' || textLength(clock.label) > LIMITS.titleMax) {
      issues.push({ path: `clocks[${index}].label`, code: 'maxLength', message: `Clock labels must be at most ${LIMITS.titleMax} characters.` });
    }
    if (!isFiniteInteger(clock.durationMs) || clock.durationMs < LIMITS.stageMinMs || clock.durationMs > LIMITS.stageMaxMs) {
      issues.push({ path: `clocks[${index}].durationMs`, code: 'duration', message: 'Each clock must last between 1 second and 120 minutes.' });
    }
  });
  return issues;
}

export function makeStage(overrides: Partial<Stage> = {}): Stage {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    title: overrides.title ?? '',
    instructions: overrides.instructions ?? '',
    privateNote: overrides.privateNote ?? '',
    durationMs: overrides.durationMs ?? 300_000,
    kind: overrides.kind ?? 'custom',
  };
}

export function cloneTemplate(template: Template): Template {
  return structuredClone(template);
}

export function cloneStage(stage: Stage): Stage {
  return structuredClone(stage);
}

export function snapshotOf(template: Template): { title: string; stages: Stage[]; settings: TemplateSettings } {
  return {
    title: template.title,
    stages: structuredClone(template.stages),
    settings: structuredClone(template.settings),
  };
}

export function effectivePlannedMs(run: Run, attempt: AttemptLike): number {
  return attempt.plannedMs + attempt.adjustments.reduce((sum, adjustment) => sum + adjustment.deltaMs, 0);
}

interface AttemptLike {
  plannedMs: number;
  adjustments: readonly { deltaMs: number }[];
}

export function currentStage(run: Run): Stage {
  return run.templateSnapshot.stages[run.stageIndex];
}
