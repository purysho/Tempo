import { useEffect, useMemo, useRef, useState } from 'react';
import { makeStage, textLength, validateStage } from '../domain/template';
import { LIMITS, STAGE_KINDS, type Run, type Stage, type StageKind, type Template, type TemplateSettings } from '../domain/types';
import { formatClock } from '../domain/timing';
import { STAGE_KIND_LABELS, formatClockWords, type SupportedLocale, type Translator } from '../i18n';
import { clamp, parseDurationFields, splitDuration, stageLayoutWarnings } from './helpers';

export interface EditorProps {
  initial: Template;
  isNew: boolean;
  isDemoOverride: boolean;
  locale: SupportedLocale;
  t: Translator;
  activeRun: Run | null;
  onSave: (draft: Template, asCopy: boolean) => Promise<string | null>;
  onCancel: () => void;
  onPrint: (draft: Template) => void;
  onApplyToCurrent: (draft: Template, stage: Stage) => void;
}

function newStage(title: string, durationMs = 300_000): Stage {
  return makeStage({ title, instructions: '', privateNote: '', durationMs, kind: 'custom' });
}

export function Editor(props: EditorProps) {
  const { initial, isNew, isDemoOverride, locale, t, activeRun, onSave, onCancel, onPrint, onApplyToCurrent } = props;
  const [draft, setDraft] = useState<Template>(() => structuredClone(initial));
  const [selectedId, setSelectedId] = useState<string>(initial.stages[0]?.id ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [minutesText, setMinutesText] = useState(() => String(splitDuration(initial.stages[0]?.durationMs ?? 300_000).minutes));
  const [secondsText, setSecondsText] = useState(() => String(splitDuration(initial.stages[0]?.durationMs ?? 300_000).seconds));
  const [durationError, setDurationError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isNew) titleRef.current?.focus();
  }, [isNew]);

  const selectedIndex = Math.max(0, draft.stages.findIndex((stage) => stage.id === selectedId));
  const selected = draft.stages[selectedIndex];
  const total = draft.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  const warnings = useMemo(() => stageLayoutWarnings(selected ?? { title: '', instructions: '' }), [selected]);

  const selectStage = (stage: Stage) => {
    setSelectedId(stage.id);
    const parts = splitDuration(stage.durationMs);
    setMinutesText(String(parts.minutes));
    setSecondsText(String(parts.seconds));
    setDurationError(null);
  };

  const updateDraft = (patch: Partial<Template>) => setDraft((current) => ({ ...current, ...patch }));
  const updateSettings = (patch: Partial<TemplateSettings>) => setDraft((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  const updateStage = (id: string, patch: Partial<Stage>) => {
    setDraft((current) => ({ ...current, stages: current.stages.map((stage) => (stage.id === id ? { ...stage, ...patch } : stage)) }));
    setNotice(null);
  };

  const onDurationChange = (nextMinutes: string, nextSeconds: string) => {
    setMinutesText(nextMinutes);
    setSecondsText(nextSeconds);
    if (!selected) return;
    const ms = parseDurationFields(nextMinutes, nextSeconds);
    if (ms === null) {
      setDurationError(t('durationInvalid'));
      return;
    }
    if (ms < LIMITS.stageMinMs || ms > LIMITS.stageMaxMs) {
      setDurationError(t('durationInvalid'));
      return;
    }
    setDurationError(null);
    updateStage(selected.id, { durationMs: ms });
  };

  const addStage = () => {
    if (draft.stages.length >= LIMITS.sequenceMaxStages) {
      setErrors([t('totalInvalid')]);
      return;
    }
    const stage = newStage(t('stageN', { n: draft.stages.length + 1 }));
    updateDraft({ stages: [...draft.stages, stage] });
    selectStage(stage);
    setSelectedId(stage.id);
    setErrors([]);
  };

  const duplicateStage = (index: number) => {
    if (draft.stages.length >= LIMITS.sequenceMaxStages) return;
    const source = draft.stages[index];
    const copy: Stage = { ...structuredClone(source), id: crypto.randomUUID(), title: `${source.title}${locale === 'zh-Hans' ? '（副本）' : ' (copy)'}`.slice(0, LIMITS.titleMax * 2) };
    const stages = draft.stages.slice();
    stages.splice(index + 1, 0, copy);
    updateDraft({ stages });
    setSelectedId(copy.id);
    const parts = splitDuration(copy.durationMs);
    setMinutesText(String(parts.minutes));
    setSecondsText(String(parts.seconds));
  };

  const deleteStage = (index: number) => {
    if (draft.stages.length <= 1) return;
    const stages = draft.stages.filter((_, item) => item !== index);
    updateDraft({ stages });
    const nextSelected = stages[Math.min(index, stages.length - 1)];
    selectStage(nextSelected);
    setSelectedId(nextSelected.id);
  };

  const moveStage = (from: number, to: number) => {
    if (to < 0 || to >= draft.stages.length || from === to) return;
    const stages = draft.stages.slice();
    const [moved] = stages.splice(from, 1);
    stages.splice(to, 0, moved);
    updateDraft({ stages });
  };

  const validate = (): string[] => {
    const issues: string[] = [];
    if (draft.title.trim().length === 0) issues.push(t('titleRequired'));
    if (textLength(draft.title) > LIMITS.titleMax) issues.push(t('maxLength', { used: textLength(draft.title), max: LIMITS.titleMax }));
    if (draft.stages.length < 1 || draft.stages.length > LIMITS.sequenceMaxStages) issues.push(t('totalInvalid'));
    const ids = new Set<string>();
    for (const stage of draft.stages) {
      if (ids.has(stage.id)) issues.push(t('totalInvalid'));
      ids.add(stage.id);
      if (stage.title.trim().length === 0) {
        issues.push(t('stageTitleRequired'));
        continue;
      }
      for (const issue of validateStage(stage)) {
        if (issue.code === 'duration') issues.push(t('durationInvalid'));
        else if (issue.code === 'maxLength') issues.push(issue.path.includes('title') ? t('stageTitle') + ': ' + t('maxLength', { used: textLength(stage.title), max: LIMITS.titleMax }) : issue.path.includes('Note') ? t('privateNote') + ': ' + t('maxLength', { used: textLength(stage.privateNote), max: LIMITS.noteMax }) : t('stageInstructions') + ': ' + t('maxLength', { used: textLength(stage.instructions), max: LIMITS.instructionsMax }));
        else issues.push(issue.message);
      }
    }
    if (draft.stages.reduce((sum, stage) => sum + stage.durationMs, 0) > LIMITS.sequenceTotalMaxMs) issues.push(t('totalInvalid'));
    return Array.from(new Set(issues));
  };

  const submit = (asCopy: boolean) => {
    const issues = validate();
    if (durationError) issues.unshift(durationError);
    if (issues.length > 0) {
      setErrors(issues);
      setNotice(null);
      return;
    }
    setErrors([]);
    setNotice(null);
    void onSave({ ...structuredClone(draft), title: draft.title.trim() }, asCopy).then((message) => {
      if (message) setErrors([message]);
    });
  };

  const canApply = Boolean(
    activeRun
    && !activeRun.quick
    && !activeRun.chain
    && (activeRun.status === 'running' || activeRun.status === 'paused' || activeRun.status === 'ready')
    && activeRun.sourceTemplateId === draft.id,
  );

  return (
    <section className="editor-view" aria-label={isNew ? t('editorNew') : t('editorEdit')}>
      <header className="page-head">
        <div>
          <p className="eyebrow">{isDemoOverride ? t('edited') : isNew ? t('editorNew') : t('editorEdit')}</p>
          <h1>{isNew ? t('editorNew') : t('editorEdit')}</h1>
        </div>
        <div className="button-row">
          <button type="button" className="button ghost" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="button secondary" onClick={() => onPrint({ ...draft, title: draft.title.trim() || t('appName') })}>{t('printSchedule')}</button>
          <button type="button" className="button primary" onClick={() => submit(false)}>{t('saveLesson')}</button>
        </div>
      </header>

      {errors.length > 0 ? (
        <div className="notice notice-danger" role="alert">
          <ul className="error-list">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
        </div>
      ) : null}
      {notice ? <div className="notice notice-info" role="status"><p>{notice}</p></div> : null}

      <div className="editor-grid">
        <div className="editor-main">
          <div className="panel">
            <label className="field">
              <span>{t('lessonTitle')}</span>
              <input
                ref={titleRef}
                value={draft.title}
                maxLength={LIMITS.titleMax * 2}
                onChange={(event) => updateDraft({ title: event.target.value })}
                placeholder={t('lessonTitle')}
              />
            </label>
            <span className={`char-count ${textLength(draft.title) > LIMITS.titleMax ? 'over' : ''}`}>{t('maxLength', { used: textLength(draft.title), max: LIMITS.titleMax })}</span>
            <p className="hint">{t('stagesCount', { count: draft.stages.length })} · {t('totalLength', { time: formatClockWords(total, locale) })}</p>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>{t('stageList')}</h2>
              <button type="button" className="button secondary small" onClick={addStage} disabled={draft.stages.length >= LIMITS.sequenceMaxStages}>{t('addStage')}</button>
            </div>
            <ol className="stage-list">
              {draft.stages.map((stage, index) => {
                const active = stage.id === selected?.id;
                return (
                  <li
                    key={stage.id}
                    className={`stage-row ${active ? 'selected' : ''} ${dragIndex === index ? 'dragging' : ''}`}
                    draggable
                    onDragStart={(event) => {
                      setDragIndex(index);
                      event.dataTransfer.effectAllowed = 'move';
                      try { event.dataTransfer.setData('text/plain', String(index)); } catch { /* ignore */ }
                    }}
                    onDragEnd={() => setDragIndex(null)}
                    onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragIndex !== null) moveStage(dragIndex, index);
                      setDragIndex(null);
                    }}
                  >
                    <span className="drag-handle" title={t('dragHandle')} aria-hidden="true">⋮⋮</span>
                    <button type="button" className="stage-select" onClick={() => selectStage(stage)} aria-pressed={active} aria-label={`${t('stageN', { n: index + 1 })}: ${stage.title}`}>
                      <span className="stage-num">{index + 1}</span>
                      <span className="stage-select-text">
                        <span className="stage-row-title">{stage.title || '—'}</span>
                        <span className="stage-row-meta">{STAGE_KIND_LABELS[locale][stage.kind]} · {formatClockWords(stage.durationMs, locale)}{stage.privateNote ? ` · ${t('privateBadge')}` : ''}</span>
                      </span>
                      <span className="stage-time">{formatClock(stage.durationMs, 'countdown')}</span>
                    </button>
                    <span className="stage-row-actions">
                      <button type="button" className="icon-button" onClick={() => moveStage(index, index - 1)} disabled={index === 0} aria-label={`${t('moveUp')}: ${stage.title}`}>↑</button>
                      <button type="button" className="icon-button" onClick={() => moveStage(index, index + 1)} disabled={index === draft.stages.length - 1} aria-label={`${t('moveDown')}: ${stage.title}`}>↓</button>
                      <button type="button" className="icon-button" onClick={() => duplicateStage(index)} aria-label={`${t('duplicate')}: ${stage.title}`} disabled={draft.stages.length >= LIMITS.sequenceMaxStages}>⧉</button>
                      <button type="button" className="icon-button danger-text" onClick={() => deleteStage(index)} aria-label={`${t('delete')}: ${stage.title}`} disabled={draft.stages.length <= 1}>×</button>
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="hint">{t('dragHandle')} · {t('moveUp')} / {t('moveDown')}</p>
          </div>
        </div>

        <div className="editor-side">
          {selected ? (
            <div className="panel">
              <h2>{t('stageN', { n: selectedIndex + 1 })}</h2>
              <label className="field">
                <span>{t('stageTitle')}</span>
                <input value={selected.title} maxLength={LIMITS.titleMax * 2} onChange={(event) => updateStage(selected.id, { title: event.target.value })} />
              </label>
              <span className={`char-count ${textLength(selected.title) > LIMITS.titleMax ? 'over' : ''}`}>{t('maxLength', { used: textLength(selected.title), max: LIMITS.titleMax })}</span>
              {warnings.title ? <p className="warning-text">{t('previewWarning', { field: t('fieldTitle') })}</p> : null}

              <label className="field">
                <span>{t('stageKind')}</span>
                <select value={selected.kind} onChange={(event) => updateStage(selected.id, { kind: event.target.value as StageKind })}>
                  {STAGE_KINDS.map((kind) => <option key={kind} value={kind}>{STAGE_KIND_LABELS[locale][kind]}</option>)}
                </select>
              </label>

              <fieldset className="duration-fields">
                <legend>{t('duration')}</legend>
                <label className="field inline">
                  <span>{t('minutes')}</span>
                  <input type="number" inputMode="numeric" min={0} max={120} value={minutesText} onChange={(event) => onDurationChange(event.target.value, secondsText)} />
                </label>
                <label className="field inline">
                  <span>{t('seconds')}</span>
                  <input type="number" inputMode="numeric" min={0} max={59} value={secondsText} onChange={(event) => onDurationChange(minutesText, event.target.value)} />
                </label>
              </fieldset>
              {durationError ? <p className="error-text" role="alert">{durationError}</p> : null}
              <p className="hint">{t('duration')}: 00:01 – 2:00:00</p>

              <label className="field">
                <span>{t('stageInstructions')}</span>
                <textarea value={selected.instructions} rows={4} maxLength={LIMITS.instructionsMax * 2} onChange={(event) => updateStage(selected.id, { instructions: event.target.value })} />
              </label>
              <span className={`char-count ${textLength(selected.instructions) > LIMITS.instructionsMax ? 'over' : ''}`}>{t('maxLength', { used: textLength(selected.instructions), max: LIMITS.instructionsMax })}</span>
              {warnings.instructions ? <p className="warning-text">{t('previewWarning', { field: t('fieldInstructions') })}</p> : null}

              <label className="field">
                <span>{t('privateNote')} <span className="badge private-badge">{t('privateBadge')}</span></span>
                <textarea value={selected.privateNote} rows={3} maxLength={LIMITS.noteMax * 2} onChange={(event) => updateStage(selected.id, { privateNote: event.target.value })} />
              </label>
              <span className={`char-count ${textLength(selected.privateNote) > LIMITS.noteMax ? 'over' : ''}`}>{t('maxLength', { used: textLength(selected.privateNote), max: LIMITS.noteMax })}</span>
              <p className="hint">{t('privateNoteHint')}</p>
            </div>
          ) : null}

          <div className="panel">
            <h2>{t('lessonSettings')}</h2>
            <label className="toggle-row">
              <input type="checkbox" checked={draft.settings.autoAdvance} onChange={(event) => updateSettings({ autoAdvance: event.target.checked })} />
              <span>{t('autoAdvance')}</span>
            </label>
            <p className="hint">{t('autoAdvanceHint')}</p>
            <label className="toggle-row">
              <input type="checkbox" checked={draft.settings.soundEnabled} onChange={(event) => updateSettings({ soundEnabled: event.target.checked })} />
              <span>{t('soundInLesson')}</span>
            </label>
            <p className="hint">{t('soundHint')}</p>
            <label className="toggle-row">
              <input type="checkbox" checked={draft.settings.showTimer} onChange={(event) => updateSettings({ showTimer: event.target.checked })} />
              <span>{t('showTimer')}</span>
            </label>
            <label className="toggle-row">
              <input type="checkbox" checked={draft.settings.showInstructions} onChange={(event) => updateSettings({ showInstructions: event.target.checked })} />
              <span>{t('showInstructions')}</span>
            </label>
            <label className="toggle-row">
              <input type="checkbox" checked={draft.settings.showNextTitle} onChange={(event) => updateSettings({ showNextTitle: event.target.checked })} />
              <span>{t('showNextTitle')}</span>
            </label>
            <label className="toggle-row">
              <input type="checkbox" checked={draft.settings.highContrast} onChange={(event) => updateSettings({ highContrast: event.target.checked })} />
              <span>{t('highContrast')}</span>
            </label>
            <label className="field">
              <span>{t('textScale')}: {t('textScaleValue', { n: draft.settings.textScale })}</span>
              <input type="range" min={0} max={4} step={1} value={draft.settings.textScale} onChange={(event) => updateSettings({ textScale: clamp(Number(event.target.value), 0, 4) })} />
            </label>
          </div>

          {canApply && selected ? (
            <div className="panel apply-panel">
              <h2>{t('applyToCurrent')}</h2>
              <p className="hint">{t('applyHint')}</p>
              <button
                type="button"
                className="button secondary wide"
                onClick={() => { onApplyToCurrent(draft, selected); setNotice(t('appliedNotice')); }}
              >
                {t('applyToCurrent')}: {t('stageN', { n: activeRun ? activeRun.stageIndex + 1 : selectedIndex + 1 })}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <footer className="editor-footer">
        <button type="button" className="button ghost" onClick={onCancel}>{t('cancel')}</button>
        {!isNew ? <button type="button" className="button secondary" onClick={() => submit(true)}>{t('saveAsCopy')}</button> : null}
        <button type="button" className="button primary" onClick={() => submit(false)}>{t('saveLesson')}</button>
      </footer>
    </section>
  );
}
