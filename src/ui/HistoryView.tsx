import { useRef } from 'react';
import type { RunSummary } from '../domain/types';
import { formatClockWords, formatDateTime, type SupportedLocale, type Translator } from '../i18n';
import type { ConfirmRequest } from './types';

export interface HistoryViewProps {
  t: Translator;
  locale: SupportedLocale;
  summaries: RunSummary[];
  keepSummaries: boolean;
  onKeepSummariesChange: (value: boolean) => void;
  onDeleteSummary: (id: string) => void;
  onExportCsv: () => void;
  onExportBackup: (includeSummaries: boolean) => void;
  onImportFile: (file: File) => void;
  onClearAll: () => void;
  confirm: (request: ConfirmRequest) => void;
  storageAvailable: boolean;
}

const MAX_BACKUP_FILE_BYTES = 5 * 1024 * 1024 + 64 * 1024;

export function HistoryView(props: HistoryViewProps) {
  const { t, locale, summaries, keepSummaries, onKeepSummariesChange, onDeleteSummary, onExportCsv, onExportBackup, onImportFile, onClearAll, confirm, storageAvailable } = props;
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div className="history-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">{t('navHistory')}</p>
          <h1>{t('historyTitle')}</h1>
        </div>
      </header>

      <div className="panel">
        <div className="panel-head">
          <h2>{t('summaryAttempts')}</h2>
          <div className="button-row">
            <button type="button" className="button secondary" onClick={onExportCsv} disabled={summaries.length === 0}>{t('exportCsv')}</button>
          </div>
        </div>
        {summaries.length === 0 ? (
          <p className="muted">{t('historyEmpty')}</p>
        ) : (
          <div className="table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  <th>{t('lessonTitle')}</th>
                  <th>{t('summaryPlanned')}</th>
                  <th>{t('summaryActual')}</th>
                  <th>{t('summarySkipped')}</th>
                  <th>{t('summaryExtended')}</th>
                  <th><span className="sr-only">{t('delete')}</span></th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((summary) => (
                  <tr key={summary.id}>
                    <td>
                      <strong>{summary.title || t('quickLabel')}</strong>
                      <span className="cell-sub">{formatDateTime(summary.completedAtWallMs, locale)} · {t('summaryStages')}: {summary.stagesTouched}/{summary.stagesPlanned}</span>
                    </td>
                    <td>{formatClockWords(summary.plannedMs, locale)}</td>
                    <td>{formatClockWords(summary.actualMs, locale)}</td>
                    <td>{summary.skipped}</td>
                    <td>{formatClockWords(summary.extendedMs, locale)}</td>
                    <td>
                      <button type="button" className="button ghost small danger-text" onClick={() => onDeleteSummary(summary.id)}>{t('deleteSummary')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <label className="toggle-row">
          <input type="checkbox" checked={keepSummaries} onChange={(event) => onKeepSummariesChange(event.target.checked)} />
          <span>{t('keepSummaries')}</span>
        </label>
        <p className="hint">{t('keepSummariesHint')}</p>
      </div>

      <div className="panel">
        <h2>{t('dataSection')}</h2>
        <p className="hint">{t('privateExcluded')}</p>
        <div className="button-row wrap">
          <button type="button" className="button secondary" onClick={() => onExportBackup(true)} disabled={!storageAvailable}>{t('exportBackup')}</button>
          <button type="button" className="button secondary" onClick={() => fileRef.current?.click()} disabled={!storageAvailable}>{t('importBackup')}</button>
          <input
            ref={fileRef}
            className="sr-only"
            type="file"
            accept="application/json,.json"
            aria-label={t('importBackup')}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (file.size > MAX_BACKUP_FILE_BYTES) {
                onImportFile(file);
                return;
              }
              onImportFile(file);
            }}
          />
          <button
            type="button"
            className="button ghost danger-text"
            disabled={!storageAvailable}
            onClick={() => confirm({ title: t('clearAll'), message: t('confirmClearAll'), confirmLabel: t('clearAll'), cancelLabel: t('cancel'), danger: true, onConfirm: onClearAll })}
          >
            {t('clearAll')}
          </button>
        </div>
        <p className="hint">{t('clearAllHint')}</p>
      </div>
    </div>
  );
}
