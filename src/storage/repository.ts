import { DEMO_IDS, getDemoTemplates, type SupportedLocale } from '../domain/samples';
import { restoreRun } from '../domain/reducer';
import { snapshotOf, totalDurationMs, validateTemplate } from '../domain/template';
import { summaryFromRun } from '../domain/timing';
import { LIMITS, type Run, type RunSummary, type Template, type TimeSample } from '../domain/types';
import {
  ActiveRunExistsError,
  MAX_TEMPLATE_COUNT,
  MemoryBackend,
  UnavailableBackend,
  type TempoBackend,
} from './backend';
import { IndexedDbBackend } from './indexeddb';

export const STORAGE_KEYS = {
  locale: 'tempo.locale',
  theme: 'tempo.theme',
  keepSummaries: 'tempo.keepSummaries',
  volume: 'tempo.volume',
  muted: 'tempo.muted',
  sound: 'tempo.sound',
  chainDraft: 'tempo.chainDraft',
  deviceId: 'tempo.deviceId',
  writerTab: 'tempo.writerTab',
  lastBackupAt: 'tempo.lastBackupAt',
  installDismissed: 'tempo.installDismissed',
} as const;

export function createBackend(): TempoBackend {
  if (typeof indexedDB === 'undefined') return typeof window === 'undefined' ? new MemoryBackend() : new UnavailableBackend();
  return new IndexedDbBackend();
}

export class TempoRepository {
  constructor(readonly backend: TempoBackend) {}

  async effectiveTemplates(locale: SupportedLocale): Promise<Template[]> {
    const defaults = getDemoTemplates(locale);
    const stored = await this.backend.listTemplates();
    const demoIds = new Set<string>(DEMO_IDS);
    const overrides = new Map(stored.filter((template) => demoIds.has(template.id)).map((template) => [template.id, template]));
    const merged: Template[] = defaults.map((template) => overrides.get(template.id) ?? template);
    const custom = stored
      .filter((template) => !demoIds.has(template.id))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return [...merged, ...custom];
  }

  async saveTemplate(template: Template): Promise<Template> {
    const issues = validateTemplate(template);
    if (issues.length > 0) throw new Error(issues[0].message);
    const saved: Template = {
      ...structuredClone(template),
      updatedAt: Math.max(Date.now(), template.updatedAt),
    };
    await this.backend.putTemplate(saved, MAX_TEMPLATE_COUNT);
    return saved;
  }

  async deleteTemplate(id: string): Promise<void> {
    if ((DEMO_IDS as readonly string[]).includes(id)) throw new Error('Bundled demo templates cannot be deleted; use Reset demo instead.');
    await this.backend.deleteTemplate(id);
  }

  /** Removes edits to the two bundled demos, leaving every user template intact. */
  async resetDemoTemplates(): Promise<void> {
    for (const id of DEMO_IDS) await this.backend.deleteTemplate(id);
  }

  async loadActiveRun(at: TimeSample): Promise<{ run: Run | null; restored: boolean; conflict: boolean }> {
    const saved = await this.backend.loadActiveRun();
    if (!saved) return { run: null, restored: false, conflict: false };
    if (saved.status === 'running') {
      const restored = restoreRun(saved, at, 'reload');
      return { run: restored.run, restored: true, conflict: false };
    }
    return { run: structuredClone(saved), restored: false, conflict: false };
  }

  async startRun(run: Run): Promise<void> {
    try {
      await this.backend.saveRun(run, true);
      await this.backend.setMeta(STORAGE_KEYS.writerTab, run.id);
    } catch (error) {
      if (error instanceof ActiveRunExistsError || (error as { code?: string }).code === 'ACTIVE_RUN_EXISTS') throw error;
      throw error;
    }
  }

  async saveCheckpoint(run: Run): Promise<void> {
    await this.backend.saveRun(run, false);
  }

  async finishRun(run: Run, keepSummary: boolean): Promise<RunSummary> {
    const summary = summaryFromRun(run);
    await this.backend.finishRun(run, summary, keepSummary, LIMITS.maxRunSummaries);
    return summary;
  }

  async listSummaries(): Promise<RunSummary[]> {
    return this.backend.listSummaries();
  }

  async putSummary(summary: RunSummary): Promise<void> {
    await this.backend.putSummary(summary, LIMITS.maxRunSummaries);
  }

  async deleteSummary(id: string): Promise<void> {
    await this.backend.deleteSummary(id);
  }

  async clearAll(): Promise<void> {
    await this.backend.clearAll();
  }

  getMeta<T>(key: string): Promise<T | undefined> {
    return this.backend.getMeta<T>(key);
  }

  setMeta<T>(key: string, value: T): Promise<void> {
    return this.backend.setMeta<T>(key, value);
  }
}

export function makeTemplate(input: {
  title: string;
  stages: Template['stages'];
  settings: Template['settings'];
  id?: string;
  builtin?: boolean;
  demoKey?: Template['demoKey'];
  now?: number;
}): Template {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? crypto.randomUUID(),
    title: input.title,
    stages: structuredClone(input.stages),
    settings: structuredClone(input.settings),
    builtin: input.builtin ?? false,
    ...(input.demoKey ? { demoKey: input.demoKey } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function templateTotalMs(template: Pick<Template, 'stages'>): number {
  return totalDurationMs(template.stages);
}

export function cloneAsNewTemplate(template: Template, title?: string): Template {
  const now = Date.now();
  return {
    ...structuredClone(template),
    id: crypto.randomUUID(),
    title: title ?? `${template.title} (copy)`,
    builtin: false,
    demoKey: undefined,
    createdAt: now,
    updatedAt: now,
    stages: template.stages.map((stage) => ({ ...structuredClone(stage), id: crypto.randomUUID() })),
  };
}

export { snapshotOf };
