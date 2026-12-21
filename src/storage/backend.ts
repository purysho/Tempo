import { LIMITS, type Run, type RunSummary, type Template } from '../domain/types';

export class StorageConflictError extends Error {
  readonly code = 'REVISION_CONFLICT';
  constructor(message = 'A newer revision of this run was saved by another tab.') {
    super(message);
    this.name = 'StorageConflictError';
  }
}

export class StorageLimitError extends Error {
  readonly code = 'STORAGE_LIMIT';
  constructor(message: string) {
    super(message);
    this.name = 'StorageLimitError';
  }
}

export class ActiveRunExistsError extends Error {
  readonly code = 'ACTIVE_RUN_EXISTS';
  constructor(message = 'Another active run already exists. End or save it before starting a new one.') {
    super(message);
    this.name = 'ActiveRunExistsError';
  }
}

export interface TempoBackend {
  readonly kind: 'indexeddb' | 'memory' | 'unavailable';
  listTemplates(): Promise<Template[]>;
  putTemplate(template: Template, maxTemplates: number): Promise<void>;
  deleteTemplate(id: string): Promise<void>;
  loadActiveRun(): Promise<Run | undefined>;
  saveRun(run: Run, createOnly?: boolean): Promise<void>;
  finishRun(run: Run, summary: RunSummary, keepSummary: boolean, maxSummaries: number): Promise<void>;
  listSummaries(): Promise<RunSummary[]>;
  putSummary(summary: RunSummary, maxSummaries: number): Promise<void>;
  deleteSummary(id: string): Promise<void>;
  clearAll(): Promise<void>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta<T>(key: string, value: T): Promise<void>;
}

/** In-memory backend with the same capability checks as IndexedDB. Used by tests. */
export class MemoryBackend implements TempoBackend {
  readonly kind = 'memory' as const;
  private templates = new Map<string, Template>();
  private runs = new Map<string, Run>();
  private summaries = new Map<string, RunSummary>();
  private meta = new Map<string, unknown>();
  failWrites = false;

  private assertWritable(): void {
    if (this.failWrites) throw new Error('Simulated storage write failure.');
  }

  async listTemplates(): Promise<Template[]> {
    return structuredClone([...this.templates.values()]);
  }

  async putTemplate(template: Template, maxTemplates: number): Promise<void> {
    this.assertWritable();
    if (!this.templates.has(template.id) && this.templates.size >= maxTemplates) {
      throw new StorageLimitError(`The template library is limited to ${maxTemplates} saved items.`);
    }
    this.templates.set(template.id, structuredClone(template));
  }

  async deleteTemplate(id: string): Promise<void> {
    this.assertWritable();
    this.templates.delete(id);
  }

  async loadActiveRun(): Promise<Run | undefined> {
    const id = this.meta.get('activeRunId');
    if (typeof id !== 'string') return undefined;
    const run = this.runs.get(id);
    return run ? structuredClone(run) : undefined;
  }

  async saveRun(run: Run, createOnly = false): Promise<void> {
    this.assertWritable();
    const activeId = this.meta.get('activeRunId');
    if (typeof activeId === 'string' && activeId !== run.id) throw new ActiveRunExistsError();
    const existing = this.runs.get(run.id);
    if (createOnly && existing) throw new ActiveRunExistsError();
    if (existing && existing.revision > run.revision) throw new StorageConflictError();
    this.runs.set(run.id, structuredClone(run));
    this.meta.set('activeRunId', run.id);
  }

  async finishRun(run: Run, summary: RunSummary, keepSummary: boolean, maxSummaries: number): Promise<void> {
    this.assertWritable();
    const existing = this.runs.get(run.id);
    if (existing && existing.revision > run.revision) throw new StorageConflictError();
    if (keepSummary) {
      if (!this.summaries.has(summary.id) && this.summaries.size >= maxSummaries) {
        throw new StorageLimitError(`Saved run summaries are limited to ${maxSummaries}. Delete one before saving another.`);
      }
      this.summaries.set(summary.id, structuredClone(summary));
    }
    this.runs.delete(run.id);
    if (this.meta.get('activeRunId') === run.id) this.meta.delete('activeRunId');
  }

  async listSummaries(): Promise<RunSummary[]> {
    return structuredClone([...this.summaries.values()].sort((a, b) => b.completedAtWallMs - a.completedAtWallMs));
  }

  async putSummary(summary: RunSummary, maxSummaries: number): Promise<void> {
    this.assertWritable();
    if (!this.summaries.has(summary.id) && this.summaries.size >= maxSummaries) {
      throw new StorageLimitError(`Saved run summaries are limited to ${maxSummaries}. Delete one before saving another.`);
    }
    this.summaries.set(summary.id, structuredClone(summary));
  }

  async deleteSummary(id: string): Promise<void> {
    this.assertWritable();
    this.summaries.delete(id);
  }

  async clearAll(): Promise<void> {
    this.assertWritable();
    this.templates.clear();
    this.runs.clear();
    this.summaries.clear();
    this.meta.clear();
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return structuredClone(this.meta.get(key)) as T | undefined;
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    this.assertWritable();
    this.meta.set(key, structuredClone(value));
  }
}

/** A deliberate fallback for private browsing modes that refuse IndexedDB. */
export class UnavailableBackend implements TempoBackend {
  readonly kind = 'unavailable' as const;
  private fail(): never {
    throw new Error('Local storage is unavailable. Your work cannot be saved in this browser session.');
  }
  async listTemplates(): Promise<Template[]> { return []; }
  async putTemplate(): Promise<void> { this.fail(); }
  async deleteTemplate(): Promise<void> { this.fail(); }
  async loadActiveRun(): Promise<Run | undefined> { return undefined; }
  async saveRun(): Promise<void> { this.fail(); }
  async finishRun(): Promise<void> { this.fail(); }
  async listSummaries(): Promise<RunSummary[]> { return []; }
  async putSummary(): Promise<void> { this.fail(); }
  async deleteSummary(): Promise<void> { this.fail(); }
  async clearAll(): Promise<void> { this.fail(); }
  async getMeta<T>(): Promise<T | undefined> { return undefined; }
  async setMeta(): Promise<void> { this.fail(); }
}

export const MAX_TEMPLATE_COUNT = LIMITS.maxTemplates;
