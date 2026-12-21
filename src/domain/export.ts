import { DEFAULT_SETTINGS, validateTemplate, textLength } from './template';
import { LIMITS, type RunSummary, type Template } from './types';
import type { SupportedLocale } from './samples';

export const BACKUP_APP = 'tempo';
export const BACKUP_VERSION = 1;

export interface TempoBackup {
  app: typeof BACKUP_APP;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  templates: Template[];
  summaries?: RunSummary[];
}

export interface ImportPreview {
  ok: boolean;
  errors: string[];
  warnings: string[];
  backup?: TempoBackup;
  templateCount: number;
  stageCount: number;
  totalDurationMs: number;
  summaryCount: number;
  bytes: number;
  demoOverrides: number;
}

export type ImportMode = 'merge' | 'replace';

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

const encoder = new TextEncoder();

export function backupByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

export function buildBackup(templates: readonly Template[], summaries: readonly RunSummary[] | undefined, now = new Date()): TempoBackup {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    templates: templates.map((template) => structuredClone(template)),
    ...(summaries ? { summaries: summaries.map((summary) => structuredClone(summary)) } : {}),
  };
}

export function serializeBackup(backup: TempoBackup, maxBytes = LIMITS.maxBackupBytes): string {
  const text = JSON.stringify(backup, null, 2);
  if (backupByteLength(text) > maxBytes) {
    throw new BackupError(`The backup would be ${(backupByteLength(text) / 1024 / 1024).toFixed(2)} MB, above the 5 MB limit. Nothing was exported.`);
  }
  return text;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateSummary(value: unknown, index: number): string[] {
  const errors: string[] = [];
  const path = `summaries[${index}]`;
  if (!isObject(value)) return [`${path} must be an object.`];
  if (typeof value.id !== 'string' || value.id.length < 1) errors.push(`${path}.id is required.`);
  if (typeof value.title !== 'string' || textLength(value.title) > LIMITS.titleMax) errors.push(`${path}.title is invalid.`);
  if (!Number.isInteger(value.completedAtWallMs)) errors.push(`${path}.completedAtWallMs must be an integer.`);
  for (const key of ['plannedMs', 'actualMs', 'stagesPlanned', 'stagesTouched', 'skipped', 'extendedMs'] as const) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || (value[key] as number) < 0) errors.push(`${path}.${key} must be a non-negative number.`);
  }
  if (typeof value.quick !== 'boolean') errors.push(`${path}.quick must be boolean.`);
  if (!Array.isArray(value.attempts)) {
    errors.push(`${path}.attempts must be an array.`);
  } else {
    const attemptIds = new Set<string>();
    value.attempts.forEach((attempt, attemptIndex) => {
      if (!isObject(attempt)) {
        errors.push(`${path}.attempts[${attemptIndex}] must be an object.`);
        return;
      }
      if (typeof attempt.id !== 'string' || attemptIds.has(attempt.id)) errors.push(`${path}.attempts[${attemptIndex}].id is missing or duplicated.`);
      if (typeof attempt.id === 'string') attemptIds.add(attempt.id);
      if (typeof attempt.stageId !== 'string' || attempt.stageId.length < 1) errors.push(`${path}.attempts[${attemptIndex}].stageId is missing.`);
      if (typeof attempt.plannedMs !== 'number' || attempt.plannedMs < 0) errors.push(`${path}.attempts[${attemptIndex}].plannedMs is invalid.`);
      if (typeof attempt.activeMs !== 'number' || attempt.activeMs < 0) errors.push(`${path}.attempts[${attemptIndex}].activeMs is invalid.`);
      if (!Array.isArray(attempt.adjustments)) errors.push(`${path}.attempts[${attemptIndex}].adjustments must be an array.`);
    });
  }
  return errors;
}

/**
 * Parses and validates backup JSON before anything is written. Rejects
 * malformed JSON, unknown versions, oversized files, invalid durations,
 * duplicate template or stage IDs, excess counts, and demo-key references
 * that do not point at a bundled demo id.
 */
export function previewBackup(text: string, maxBytes = LIMITS.maxBackupBytes): ImportPreview {
  const bytes = backupByteLength(text);
  const errors: string[] = [];
  const warnings: string[] = [];
  const preview: ImportPreview = {
    ok: false,
    errors,
    warnings,
    templateCount: 0,
    stageCount: 0,
    totalDurationMs: 0,
    summaryCount: 0,
    bytes,
    demoOverrides: 0,
  };
  if (bytes > maxBytes) {
    errors.push(`Backup is ${(bytes / 1024 / 1024).toFixed(2)} MB; the limit is 5 MB.`);
    return preview;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    errors.push('The file is not valid JSON.');
    return preview;
  }
  if (!isObject(raw)) {
    errors.push('The backup root must be a JSON object.');
    return preview;
  }
  if (raw.app !== BACKUP_APP) errors.push('This is not a Tempo backup (app must be "tempo").');
  if (raw.version !== BACKUP_VERSION) errors.push(`Unsupported backup version: ${String(raw.version)}. This build reads version ${BACKUP_VERSION} only.`);
  if (typeof raw.exportedAt !== 'string' || Number.isNaN(Date.parse(raw.exportedAt))) errors.push('exportedAt must be an ISO date string.');
  if (!Array.isArray(raw.templates)) {
    errors.push('templates must be an array.');
  } else if (raw.templates.length > LIMITS.maxTemplates) {
    errors.push(`The backup contains ${raw.templates.length} templates; the limit is ${LIMITS.maxTemplates}. Nothing can be truncated silently.`);
  } else {
    const ids = new Set<string>();
    const demoIds = new Set(['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002']);
    raw.templates.forEach((template, index) => {
      const issues = validateTemplate(template);
      for (const issue of issues) errors.push(`templates[${index}].${issue.path}: ${issue.message}`);
      if (isObject(template)) {
        if (typeof template.id === 'string') {
          if (ids.has(template.id)) errors.push(`templates[${index}].id duplicates another template in this backup.`);
          ids.add(template.id);
        }
        if (template.demoKey !== undefined) {
          if (!demoIds.has(String(template.id)) || template.demoKey !== 'oralEnglish40' && template.demoKey !== 'revision15') {
            errors.push(`templates[${index}].demoKey references an unknown bundled demo.`);
          } else {
            preview.demoOverrides += 1;
          }
        }
        if (isObject(template.settings) && template.settings.mode === 'countUp') {
          warnings.push(`templates[${index}] uses count-up, which is only supported by the Quick timer. It will open as countdown.`);
        }
      }
    });
  }
  if (raw.summaries !== undefined) {
    if (!Array.isArray(raw.summaries)) {
      errors.push('summaries must be an array when present.');
    } else if (raw.summaries.length > LIMITS.maxRunSummaries) {
      errors.push(`The backup contains ${raw.summaries.length} run summaries; the limit is ${LIMITS.maxRunSummaries}.`);
    } else {
      const summaryIds = new Set<string>();
      raw.summaries.forEach((summary, index) => {
        for (const error of validateSummary(summary, index)) errors.push(error);
        if (isObject(summary) && typeof summary.id === 'string') {
          if (summaryIds.has(summary.id)) errors.push(`summaries[${index}].id is duplicated.`);
          summaryIds.add(summary.id);
        }
      });
    }
  }

  if (Array.isArray(raw.templates)) {
    preview.templateCount = raw.templates.length;
    for (const template of raw.templates) {
      if (isObject(template) && Array.isArray(template.stages)) {
        preview.stageCount += template.stages.length;
        for (const stage of template.stages) {
          if (isObject(stage) && typeof stage.durationMs === 'number' && Number.isFinite(stage.durationMs)) preview.totalDurationMs += stage.durationMs;
        }
      }
    }
  }
  preview.summaryCount = Array.isArray(raw.summaries) ? raw.summaries.length : 0;
  preview.ok = errors.length === 0;
  if (preview.ok) {
    preview.backup = raw as unknown as TempoBackup;
  }
  return preview;
}

function remapTemplate(template: Template, now: number): Template {
  return {
    ...structuredClone(template),
    id: crypto.randomUUID(),
    builtin: false,
    demoKey: undefined,
    createdAt: now,
    updatedAt: now,
    stages: template.stages.map((stage) => ({ ...structuredClone(stage), id: crypto.randomUUID() })),
  };
}

/**
 * Applies a validated import. Merge mode always remaps template and stage IDs
 * so imported data can never overwrite an existing template. Replace mode is
 * the caller's explicit choice after taking a backup.
 */
export function applyImport(
  current: readonly Template[],
  backup: TempoBackup,
  mode: ImportMode,
  now = Date.now(),
): { templates: Template[]; summariesToMerge: RunSummary[]; summariesReplace: boolean } {
  const incoming = backup.templates.map((template) => {
    const clone = structuredClone(template);
    if (isObject(clone.settings) && clone.settings.mode === 'countUp') {
      clone.settings.mode = 'countdown';
    }
    clone.settings = { ...DEFAULT_SETTINGS, ...clone.settings };
    return clone;
  });

  if (mode === 'replace') {
    if (incoming.length > LIMITS.maxTemplates) {
      throw new BackupError(`Replace would create ${incoming.length} templates, above the ${LIMITS.maxTemplates} limit.`);
    }
    return {
      templates: incoming.map((template) => ({ ...template, updatedAt: now })),
      summariesToMerge: backup.summaries ? structuredClone(backup.summaries) : [],
      summariesReplace: backup.summaries !== undefined,
    };
  }

  const customCount = current.filter((template) => template.demoKey === undefined).length;
  if (customCount + incoming.length > LIMITS.maxTemplates) {
    throw new BackupError(`Merging would create ${customCount + incoming.length} saved templates, above the ${LIMITS.maxTemplates} limit. Nothing was truncated.`);
  }
  const merged = incoming.map((template) => remapTemplate(template, now));
  return {
    templates: merged,
    summariesToMerge: backup.summaries ? structuredClone(backup.summaries) : [],
    summariesReplace: false,
  };
}

/** RFC 4180 quoting plus spreadsheet-formula neutralisation for every cell. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function summariesToCsv(summaries: readonly RunSummary[]): string {
  const header = ['title', 'completed_at_utc', 'planned_ms', 'actual_ms', 'stages_planned', 'stages_touched', 'skipped', 'extended_ms', 'quick'];
  const rows = summaries.map((summary) => [
    summary.title,
    new Date(summary.completedAtWallMs).toISOString(),
    summary.plannedMs,
    summary.actualMs,
    summary.stagesPlanned,
    summary.stagesTouched,
    summary.skipped,
    summary.extendedMs,
    summary.quick ? 'yes' : 'no',
  ].map(csvCell).join(','));
  return [header.map(csvCell).join(','), ...rows].join('\r\n') + '\r\n';
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDurationForPrint(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? (s > 0 ? `${m}m ${s}s` : `${m} min`) : `${s} sec`;
}

const PRINT_COPY: Record<SupportedLocale, { planned: string; total: string; name: string; type: string; time: string; instructions: string; noInstructions: string; footer: string }> = {
  'en-GB': {
    planned: 'Lesson schedule',
    total: 'Planned total',
    name: 'Activity',
    type: 'Type',
    time: 'Time',
    instructions: 'What students do',
    noInstructions: 'No instructions',
    footer: 'Printed from Tempo. Teacher-only notes are never included on this schedule.',
  },
  'zh-Hans': {
    planned: '课堂活动安排',
    total: '计划总时长',
    name: '活动',
    type: '类型',
    time: '时长',
    instructions: '学生任务',
    noInstructions: '无说明',
    footer: '由 Tempo 打印。此安排不包含教师私人备注。',
  },
};

/** Self-contained printable schedule. Teacher-only notes are deliberately omitted. */
export function buildPrintableSchedule(template: Template, locale: SupportedLocale): string {
  const copy = PRINT_COPY[locale] ?? PRINT_COPY['en-GB'];
  const total = template.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  const rows = template.stages.map((stage, index) => `
      <tr>
        <td class="num">${index + 1}</td>
        <td><strong>${escapeHtml(stage.title)}</strong></td>
        <td>${escapeHtml(stage.kind)}</td>
        <td class="num">${escapeHtml(formatDurationForPrint(stage.durationMs))}</td>
        <td>${stage.instructions.trim() ? escapeHtml(stage.instructions) : `<span class="muted">${escapeHtml(copy.noInstructions)}</span>`}</td>
      </tr>`).join('');
  return `<!doctype html>
<html lang="${locale === 'zh-Hans' ? 'zh-Hans' : 'en-GB'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(template.title)} · Tempo</title>
<style>
  @page { margin: 16mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #182C3B; margin: 0; padding: 28px; line-height: 1.45; }
  h1 { margin: 0 0 6px; font-size: 26px; }
  .meta { margin: 0 0 18px; color: #425766; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; vertical-align: top; padding: 9px 8px; border-bottom: 1px solid #c9d2d8; overflow-wrap: anywhere; }
  th { background: #F7F5EF; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
  .num { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .muted { color: #687b88; }
  footer { margin-top: 16px; font-size: 11px; color: #687b88; }
  @media print { body { padding: 0; } th { background: #fff; } }
</style>
</head>
<body>
  <h1>${escapeHtml(template.title)}</h1>
  <p class="meta">${escapeHtml(copy.planned)} · ${escapeHtml(copy.total)}: ${escapeHtml(formatDurationForPrint(total))}</p>
  <table>
    <thead><tr><th>#</th><th>${escapeHtml(copy.name)}</th><th>${escapeHtml(copy.type)}</th><th>${escapeHtml(copy.time)}</th><th>${escapeHtml(copy.instructions)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <footer>${escapeHtml(copy.footer)}</footer>
</body>
</html>`;
}
