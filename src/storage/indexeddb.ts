import type { Run, RunSummary, Template } from '../domain/types';
import {
  ActiveRunExistsError,
  StorageConflictError,
  StorageLimitError,
  type TempoBackend,
} from './backend';

const DB_NAME = 'tempo-db';
const DB_VERSION = 1;
const TEMPLATES = 'templates';
const RUNS = 'runs';
const SUMMARIES = 'summaries';
const META = 'meta';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction was aborted.'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available.'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TEMPLATES)) db.createObjectStore(TEMPLATES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(RUNS)) db.createObjectStore(RUNS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(SUMMARIES)) db.createObjectStore(SUMMARIES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked by another Tempo tab.'));
  });
}

/**
 * IndexedDB backend. Every run write compares revisions inside one readwrite
 * transaction, so an older tab cannot overwrite a newer teacher checkpoint.
 */
export class IndexedDbBackend implements TempoBackend {
  readonly kind = 'indexeddb' as const;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) this.dbPromise = openDatabase();
    return this.dbPromise;
  }

  async listTemplates(): Promise<Template[]> {
    const db = await this.db();
    const tx = db.transaction(TEMPLATES, 'readonly');
    return (await requestResult(tx.objectStore(TEMPLATES).getAll())) as Template[];
  }

  async putTemplate(template: Template, maxTemplates: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(TEMPLATES, 'readwrite');
    const store = tx.objectStore(TEMPLATES);
    const existing = await requestResult(store.get(template.id));
    if (!existing) {
      const count = await requestResult(store.count());
      if (count >= maxTemplates) {
        tx.abort();
        throw new StorageLimitError(`The template library is limited to ${maxTemplates} saved items.`);
      }
    }
    store.put(template);
    await transactionDone(tx);
  }

  async deleteTemplate(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(TEMPLATES, 'readwrite');
    tx.objectStore(TEMPLATES).delete(id);
    await transactionDone(tx);
  }

  async loadActiveRun(): Promise<Run | undefined> {
    const db = await this.db();
    const tx = db.transaction([META, RUNS], 'readonly');
    const meta = (await requestResult(tx.objectStore(META).get('activeRunId'))) as { key: string; value: string } | undefined;
    if (!meta) return undefined;
    return (await requestResult(tx.objectStore(RUNS).get(meta.value))) as Run | undefined;
  }

  async saveRun(run: Run, createOnly = false): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([RUNS, META], 'readwrite');
    try {
      const runs = tx.objectStore(RUNS);
      const meta = tx.objectStore(META);
      const active = (await requestResult(meta.get('activeRunId'))) as { key: string; value: string } | undefined;
      if (active && active.value !== run.id) throw new ActiveRunExistsError();
      const existing = (await requestResult(runs.get(run.id))) as Run | undefined;
      if (createOnly && existing) throw new ActiveRunExistsError('This run already exists in storage.');
      if (existing && existing.revision > run.revision) throw new StorageConflictError();
      runs.put(run);
      meta.put({ key: 'activeRunId', value: run.id });
      await transactionDone(tx);
    } catch (error) {
      try { tx.abort(); } catch { /* already aborted */ }
      throw error;
    }
  }

  async finishRun(run: Run, summary: RunSummary, keepSummary: boolean, maxSummaries: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([RUNS, SUMMARIES, META], 'readwrite');
    try {
      const runs = tx.objectStore(RUNS);
      const summaries = tx.objectStore(SUMMARIES);
      const meta = tx.objectStore(META);
      const existing = (await requestResult(runs.get(run.id))) as Run | undefined;
      if (existing && existing.revision > run.revision) throw new StorageConflictError();
      if (keepSummary) {
        const already = await requestResult(summaries.get(summary.id));
        const count = await requestResult(summaries.count());
        if (!already && count >= maxSummaries) {
          throw new StorageLimitError(`Saved run summaries are limited to ${maxSummaries}. Delete one before saving another.`);
        }
        summaries.put(summary);
      }
      runs.delete(run.id);
      const active = (await requestResult(meta.get('activeRunId'))) as { key: string; value: string } | undefined;
      if (active?.value === run.id) meta.delete('activeRunId');
      await transactionDone(tx);
    } catch (error) {
      try { tx.abort(); } catch { /* already aborted */ }
      throw error;
    }
  }

  async listSummaries(): Promise<RunSummary[]> {
    const db = await this.db();
    const tx = db.transaction(SUMMARIES, 'readonly');
    const summaries = (await requestResult(tx.objectStore(SUMMARIES).getAll())) as RunSummary[];
    return summaries.sort((a, b) => b.completedAtWallMs - a.completedAtWallMs);
  }

  async putSummary(summary: RunSummary, maxSummaries: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(SUMMARIES, 'readwrite');
    try {
      const store = tx.objectStore(SUMMARIES);
      const existing = await requestResult(store.get(summary.id));
      if (!existing) {
        const count = await requestResult(store.count());
        if (count >= maxSummaries) throw new StorageLimitError(`Saved run summaries are limited to ${maxSummaries}. Delete one before saving another.`);
      }
      store.put(summary);
      await transactionDone(tx);
    } catch (error) {
      try { tx.abort(); } catch { /* already aborted */ }
      throw error;
    }
  }

  async deleteSummary(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(SUMMARIES, 'readwrite');
    tx.objectStore(SUMMARIES).delete(id);
    await transactionDone(tx);
  }

  async clearAll(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([TEMPLATES, RUNS, SUMMARIES, META], 'readwrite');
    tx.objectStore(TEMPLATES).clear();
    tx.objectStore(RUNS).clear();
    tx.objectStore(SUMMARIES).clear();
    tx.objectStore(META).clear();
    await transactionDone(tx);
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    const db = await this.db();
    const tx = db.transaction(META, 'readonly');
    const row = (await requestResult(tx.objectStore(META).get(key))) as { key: string; value: T } | undefined;
    return row?.value;
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(META, 'readwrite');
    tx.objectStore(META).put({ key, value });
    await transactionDone(tx);
  }
}
