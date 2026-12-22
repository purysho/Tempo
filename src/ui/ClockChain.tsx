import { useEffect, useState } from 'react';
import { LIMITS, type ChainClock } from '../domain/types';
import { formatClockWords, type SupportedLocale, type Translator } from '../i18n';
import { STORAGE_KEYS } from '../storage/repository';
import { parseDurationFields } from './helpers';

interface DraftRow {
  id: string;
  label: string;
  minutes: string;
  seconds: string;
}

interface Draft {
  title: string;
  rows: DraftRow[];
}

let rowCounter = 0;
function newRowId(): string {
  rowCounter += 1;
  return `chain-row-${Date.now().toString(36)}-${rowCounter}`;
}

function defaultDraft(): Draft {
  return {
    title: '',
    rows: [
      { id: newRowId(), label: '', minutes: '5', seconds: '0' },
      { id: newRowId(), label: '', minutes: '10', seconds: '0' },
    ],
  };
}

function asText(value: unknown, max: number): string | null {
  return typeof value === 'string' && Array.from(value).length <= max ? value : null;
}

/** Read the remembered chain draft, falling back to two clocks (5 and 10 minutes). */
function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.chainDraft);
    if (!raw) return defaultDraft();
    const parsed = JSON.parse(raw) as { v?: unknown; title?: unknown; rows?: unknown };
    if (parsed.v !== 1 || !Array.isArray(parsed.rows)) return defaultDraft();
    if (parsed.rows.length < 1 || parsed.rows.length > LIMITS.chainMaxClocks) return defaultDraft();
    const title = asText(parsed.title, LIMITS.titleMax * 2);
    if (title === null) return defaultDraft();
    const rows: DraftRow[] = [];
    for (const item of parsed.rows) {
      const record = item as Record<string, unknown>;
      const label = asText(record?.label, LIMITS.titleMax * 2);
      const minutes = asText(record?.minutes, 5);
      const seconds = asText(record?.seconds, 3);
      if (label === null || minutes === null || seconds === null) return defaultDraft();
      rows.push({ id: newRowId(), label, minutes, seconds });
    }
    return { title, rows };
  } catch {
    return defaultDraft();
  }
}

function persistDraft(draft: Draft): void {
  try {
    localStorage.setItem(STORAGE_KEYS.chainDraft, JSON.stringify({
      v: 1,
      title: draft.title,
      rows: draft.rows.map((row) => ({ label: row.label, minutes: row.minutes, seconds: row.seconds })),
    }));
  } catch {
    // Remembering the draft is best effort.
  }
}

export interface ClockChainProps {
  t: Translator;
  locale: SupportedLocale;
  onStart: (title: string, clocks: ChainClock[]) => void;
}

/**
 * Clock chain builder: a short run of labelled countdown clocks (for example
 * 3 minutes, then 5, then 10) that hand over automatically with an alert sound.
 */
export function ClockChain({ t, locale, onStart }: ClockChainProps) {
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    persistDraft(draft);
  }, [draft]);

  useEffect(() => {
    setError(null);
  }, [draft]);

  const parsedDurations = draft.rows.map((row) => parseDurationFields(row.minutes, row.seconds));
  const validDurations = parsedDurations.every((ms): ms is number => ms !== null && ms >= LIMITS.stageMinMs && ms <= LIMITS.stageMaxMs);
  const totalMs = validDurations ? parsedDurations.reduce((sum, ms) => sum + (ms as number), 0) : null;

  const updateRow = (id: string, patch: Partial<DraftRow>) => {
    setDraft((current) => ({ ...current, rows: current.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) }));
  };

  const addRow = () => {
    setDraft((current) => {
      if (current.rows.length >= LIMITS.chainMaxClocks) return current;
      const last = current.rows[current.rows.length - 1];
      return {
        ...current,
        rows: [...current.rows, { id: newRowId(), label: '', minutes: last?.minutes ?? '5', seconds: last?.seconds ?? '0' }],
      };
    });
  };

  const removeRow = (id: string) => {
    setDraft((current) => (current.rows.length <= 1 ? current : { ...current, rows: current.rows.filter((row) => row.id !== id) }));
  };

  const start = () => {
    const clocks: ChainClock[] = [];
    for (const [index, row] of draft.rows.entries()) {
      const durationMs = parsedDurations[index];
      if (durationMs === null || durationMs < LIMITS.stageMinMs || durationMs > LIMITS.stageMaxMs) {
        setError(t('chainInvalid', { max: LIMITS.chainMaxClocks }));
        return;
      }
      clocks.push({ label: row.label.trim(), durationMs });
    }
    if (clocks.length < 1 || clocks.length > LIMITS.chainMaxClocks) {
      setError(t('chainInvalid', { max: LIMITS.chainMaxClocks }));
      return;
    }
    setError(null);
    onStart(draft.title.trim(), clocks);
  };

  return (
    <section className="chain-card panel" aria-labelledby="chain-title">
      <div className="panel-head">
        <div>
          <h2 id="chain-title">{t('chainTitle')}</h2>
          <p className="muted">{t('chainSubtitle')}</p>
        </div>
        {totalMs !== null ? <span className="chain-total">{t('totalLength', { time: formatClockWords(totalMs, locale) })}</span> : null}
      </div>

      <label className="field chain-name">
        <span>{t('chainNameLabel')}</span>
        <input
          type="text"
          value={draft.title}
          maxLength={LIMITS.titleMax * 2}
          placeholder={t('chainNamePlaceholder')}
          onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
        />
      </label>

      <ol className="chain-list">
        {draft.rows.map((row, index) => (
          <li key={row.id} className="chain-row">
            <span className="stage-num" aria-hidden="true">{index + 1}</span>
            <label className="field chain-label">
              <span className="sr-only">{t('chainClockLabel')} {index + 1}</span>
              <input
                type="text"
                value={row.label}
                maxLength={LIMITS.titleMax * 2}
                placeholder={t('chainClockN', { n: index + 1 })}
                onChange={(event) => updateRow(row.id, { label: event.target.value })}
              />
            </label>
            <fieldset className="duration-fields chain-time">
              <legend className="sr-only">{t('duration')}</legend>
              <label className="field inline">
                <span>{t('minutes')}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={120}
                  value={row.minutes}
                  onChange={(event) => updateRow(row.id, { minutes: event.target.value })}
                />
              </label>
              <label className="field inline">
                <span>{t('seconds')}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={59}
                  value={row.seconds}
                  onChange={(event) => updateRow(row.id, { seconds: event.target.value })}
                />
              </label>
            </fieldset>
            <button
              type="button"
              className="button ghost small chain-remove"
              onClick={() => removeRow(row.id)}
              disabled={draft.rows.length <= 1}
              aria-label={t('chainRemoveClock', { n: index + 1 })}
              title={t('chainRemoveClock', { n: index + 1 })}
            >
              <span aria-hidden="true">×</span>
            </button>
          </li>
        ))}
      </ol>

      {error ? <p className="error-text" role="alert">{error}</p> : null}

      <div className="chain-actions">
        <button type="button" className="button secondary" onClick={addRow} disabled={draft.rows.length >= LIMITS.chainMaxClocks}>
          + {t('chainAddClock')}
        </button>
        <button type="button" className="button primary" onClick={start}>
          {t('chainStart')} <span aria-hidden="true">→</span>
        </button>
      </div>
      <p className="hint">{t('chainHint')}</p>
    </section>
  );
}
