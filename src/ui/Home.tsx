import { useEffect, useState } from 'react';
import { LIMITS, type ChainClock, type Run, type Template, type TimerMode } from '../domain/types';
import { formatClock } from '../domain/timing';
import { formatClockWords, type SupportedLocale, type Translator } from '../i18n';
import { ClockChain } from './ClockChain';
import { Dial } from './Dial';
import { parseDurationFields, splitDuration } from './helpers';
import type { ConfirmRequest } from './types';

const PRESETS: { seconds: number; key: 'preset30s' | 'preset1m' | 'preset2m' | 'preset3m' | 'preset5m' | 'preset10m' | 'preset15m' }[] = [
  { seconds: 30, key: 'preset30s' },
  { seconds: 60, key: 'preset1m' },
  { seconds: 120, key: 'preset2m' },
  { seconds: 180, key: 'preset3m' },
  { seconds: 300, key: 'preset5m' },
  { seconds: 600, key: 'preset10m' },
  { seconds: 900, key: 'preset15m' },
];

export interface HomeProps {
  t: Translator;
  locale: SupportedLocale;
  templates: Template[];
  editedDemoIds: ReadonlySet<string>;
  activeRun: Run | null;
  notice: string | null;
  onResumeRun: () => void;
  onStartTemplate: (template: Template) => void;
  onStartQuick: (durationMs: number, mode: TimerMode, targetCue: boolean, label: string) => void;
  onStartChain: (title: string, clocks: ChainClock[]) => void;
  onNewLesson: () => void;
  onEdit: (template: Template) => void;
  onDuplicate: (template: Template) => void;
  onDelete: (template: Template) => void;
  onResetDemo: () => void;
  onPrint: (template: Template) => void;
  confirm: (request: ConfirmRequest) => void;
}

export function Home(props: HomeProps) {
  const {
    t, locale, templates, editedDemoIds, activeRun, notice, onResumeRun, onStartTemplate, onStartQuick, onStartChain,
    onNewLesson, onEdit, onDuplicate, onDelete, onResetDemo, onPrint, confirm,
  } = props;

  const [mode, setMode] = useState<TimerMode>('countdown');
  const [name, setName] = useState('');
  const [minutesText, setMinutesText] = useState('5');
  const [secondsText, setSecondsText] = useState('0');
  const [targetCue, setTargetCue] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const noTargetCountUp = mode === 'countUp' && !targetCue;
  const parsed = parseDurationFields(minutesText, secondsText);
  const previewMs = noTargetCountUp ? LIMITS.quickMaxMs : parsed ?? 0;

  useEffect(() => {
    setError(null);
  }, [mode, minutesText, secondsText, targetCue]);

  const choosePreset = (seconds: number) => {
    const parts = splitDuration(seconds * 1000);
    setMinutesText(String(parts.minutes));
    setSecondsText(String(parts.seconds));
  };

  const activePreset = parsed !== null && PRESETS.some((preset) => preset.seconds * 1000 === parsed);

  const startQuick = () => {
    const durationMs = noTargetCountUp ? LIMITS.quickMaxMs : parsed;
    const max = mode === 'countUp' ? LIMITS.quickMaxMs : LIMITS.stageMaxMs;
    if (durationMs === null || durationMs < LIMITS.stageMinMs || durationMs > max) {
      setError(t('quickInvalid', { max: formatClockWords(max, locale) }));
      return;
    }
    setError(null);
    onStartQuick(durationMs, mode, mode === 'countUp' ? targetCue : false, name.trim());
  };

  return (
    <div className="home">
      {/* The home view has no other top-level heading; this names the page for screen readers and the desktop smoke check. */}
      <h1 className="sr-only">{t('appName')} — {t('tagline')}</h1>
      {notice ? <div className="notice notice-info" role="status"><p>{notice}</p></div> : null}

      {activeRun && activeRun.status !== 'complete' ? (
        <div className="resume-banner" role="status">
          <div>
            <p className="eyebrow">{t(activeRun.status)}</p>
            <p className="resume-title">{activeRun.quick ? (activeRun.templateSnapshot.title || t('quickLabel')) : activeRun.templateSnapshot.title}</p>
          </div>
          <button type="button" className="button primary" onClick={onResumeRun}>
            {t(activeRun.status === 'running' ? 'openRun' : 'resume')} <span aria-hidden="true">→</span>
          </button>
        </div>
      ) : null}

      <section className="hero-grid">
        <div className="quick-card panel">
          <div className="panel-head">
            <div>
              <h2>{t('quickTitle')}</h2>
              <p className="muted">{t('quickSubtitle')}</p>
            </div>
          </div>

          <label className="field quick-name">
            <span>{t('quickNameLabel')}</span>
            <input
              type="text"
              value={name}
              maxLength={LIMITS.titleMax * 2}
              placeholder={t('quickNamePlaceholder')}
              onChange={(event) => setName(event.target.value)}
            />
          </label>

          <div className="quick-presets" role="group" aria-label={t('presets')}>
            {PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                className={`chip ${activePreset && parsed === preset.seconds * 1000 ? 'chip-active' : ''}`}
                onClick={() => choosePreset(preset.seconds)}
                aria-pressed={activePreset && parsed === preset.seconds * 1000}
              >
                {t(preset.key)}
              </button>
            ))}
          </div>

          <div className="segmented" role="group" aria-label={t('mode')}>
            <button type="button" className={mode === 'countdown' ? 'active' : ''} aria-pressed={mode === 'countdown'} onClick={() => setMode('countdown')}>{t('modeCountdown')}</button>
            <button type="button" className={mode === 'countUp' ? 'active' : ''} aria-pressed={mode === 'countUp'} onClick={() => setMode('countUp')}>{t('modeCountUp')}</button>
          </div>

          <div className="quick-body">
            <div className="quick-preview" aria-hidden="true">
              <Dial progress={mode === 'countdown' ? (parsed ? Math.min(1, parsed / LIMITS.stageMaxMs) : 0.02) : 0.35} size={132} compact />
              <span className="quick-preview-clock">{formatClock(previewMs, mode)}</span>
            </div>
            <div className="quick-fields">
              <fieldset className="duration-fields" disabled={noTargetCountUp}>
                <legend>{mode === 'countUp' && targetCue ? t('targetLimit') : t('custom')}</legend>
                <label className="field inline">
                  <span>{t('minutes')}</span>
                  <input type="number" inputMode="numeric" min={0} max={mode === 'countUp' ? 1440 : 120} value={minutesText} onChange={(event) => setMinutesText(event.target.value)} />
                </label>
                <label className="field inline">
                  <span>{t('seconds')}</span>
                  <input type="number" inputMode="numeric" min={0} max={59} value={secondsText} onChange={(event) => setSecondsText(event.target.value)} />
                </label>
              </fieldset>
              {mode === 'countUp' ? (
                <div className="target-row">
                  <label className="toggle-row">
                    <input type="checkbox" checked={targetCue} onChange={(event) => setTargetCue(event.target.checked)} />
                    <span>{t('targetCue')}</span>
                  </label>
                  <p className="hint">{targetCue ? t('targetCueHint') : t('countUpNoTarget')}</p>
                </div>
              ) : null}
            </div>
          </div>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <button type="button" className="button primary xl wide" onClick={startQuick}>
            {t('startQuick')} <span aria-hidden="true">→</span>
          </button>
        </div>

        <aside className="pledge-card">
          <p className="pledge-line">{t('tagline')}</p>
          <ul className="pledge-list">
            <li>{t('privateExcluded')}</li>
            <li>{t('keepSummariesHint')}</li>
            <li>{t('soundHint')}</li>
          </ul>
        </aside>
      </section>

      <ClockChain t={t} locale={locale} onStart={onStartChain} />

      <section className="lessons" aria-label={t('lessonsTitle')}>
        <div className="section-head">
          <div>
            <h2>{t('lessonsTitle')}</h2>
            <p className="muted">{t('lessonsSubtitle')}</p>
          </div>
          <button type="button" className="button secondary" onClick={onNewLesson}>+ {t('newLesson')}</button>
        </div>

        <div className="template-grid">
          {templates.map((template) => {
            const total = template.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
            const isDemo = template.demoKey !== undefined;
            const edited = isDemo && editedDemoIds.has(template.id);
            return (
              <article key={template.id} className={`template-card ${isDemo ? 'demo' : ''}`}>
                <header className="template-head">
                  <div className="template-badges">
                    {isDemo ? <span className="badge">{edited ? t('edited') : t('demo')}</span> : null}
                    {template.settings.autoAdvance ? <span className="badge badge-amber">{t('autoAdvance')}</span> : null}
                  </div>
                  <h3>{template.title}</h3>
                  <p className="template-meta">{t('stagesCount', { count: template.stages.length })} · {t('totalLength', { time: formatClockWords(total, locale) })}</p>
                </header>
                <ol className="template-stages">
                  {template.stages.slice(0, 6).map((stage, index) => (
                    <li key={stage.id}>
                      <span className="stage-num">{index + 1}</span>
                      <span className="template-stage-title">{stage.title}</span>
                      <span className="template-stage-time">{formatClock(stage.durationMs, 'countdown')}</span>
                    </li>
                  ))}
                  {template.stages.length > 6 ? <li className="more">+{template.stages.length - 6}</li> : null}
                </ol>
                <footer className="template-actions">
                  <button type="button" className="button primary" onClick={() => onStartTemplate(template)}>{t('start')} <span aria-hidden="true">→</span></button>
                  <button type="button" className="button secondary" onClick={() => onEdit(template)}>{t('edit')}</button>
                  <button type="button" className="button ghost" onClick={() => onDuplicate(template)}>{t('duplicate')}</button>
                  <button type="button" className="button ghost" onClick={() => onPrint(template)}>{t('printSchedule')}</button>
                  {isDemo ? (
                    edited ? <button type="button" className="button ghost" onClick={() => confirm({ title: `${t('resetDemo')} — ${template.title}`, message: t('confirmResetDemo'), confirmLabel: t('resetDemo'), cancelLabel: t('cancel'), onConfirm: onResetDemo })}>{t('resetDemo')}</button> : null
                  ) : (
                    <button type="button" className="button ghost danger-text" onClick={() => onDelete(template)}>{t('delete')}</button>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
