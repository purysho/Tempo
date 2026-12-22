import { SOUND_IDS, type SoundId } from '../audio/audio';
import { LOCALES, LOCALE_NAMES, SOUND_LABELS, type SupportedLocale, type Translator } from '../i18n';
import type { ThemeName } from './types';

export interface SettingsViewProps {
  t: Translator;
  locale: SupportedLocale;
  onLocaleChange: (locale: SupportedLocale) => void;
  theme: ThemeName;
  onThemeChange: (theme: ThemeName) => void;
  volume: number;
  muted: boolean;
  sound: SoundId;
  soundStatus: string | null;
  onVolumeChange: (volume: number) => void;
  onMutedChange: (muted: boolean) => void;
  onSoundChange: (sound: SoundId) => void;
  onTestSound: () => void;
  keepSummaries: boolean;
  onKeepSummariesChange: (value: boolean) => void;
  canInstall: boolean;
  onInstall: () => void;
  onExportBackup: () => void;
}

export function SettingsView(props: SettingsViewProps) {
  const {
    t, locale, onLocaleChange, theme, onThemeChange, volume, muted, sound, soundStatus, onVolumeChange, onMutedChange,
    onSoundChange, onTestSound, keepSummaries, onKeepSummariesChange, canInstall, onInstall, onExportBackup,
  } = props;
  const isDesktop = typeof __DESKTOP__ !== 'undefined' && __DESKTOP__;

  return (
    <div className="settings-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">{t('navSettings')}</p>
          <h1>{t('settingsTitle')}</h1>
        </div>
      </header>

      <div className="settings-grid">
        <section className="panel">
          <h2>{t('language')}</h2>
          <div className="segmented" role="group" aria-label={t('language')}>
            {LOCALES.map((item) => (
              <button key={item} type="button" lang={item} className={locale === item ? 'active' : ''} aria-pressed={locale === item} onClick={() => onLocaleChange(item)}>
                {LOCALE_NAMES[item]}
              </button>
            ))}
          </div>

          <h2>{t('theme')}</h2>
          <div className="segmented" role="group" aria-label={t('theme')}>
            {(['light', 'dark', 'contrast'] as const).map((item) => (
              <button key={item} type="button" className={theme === item ? 'active' : ''} aria-pressed={theme === item} onClick={() => onThemeChange(item)}>
                {t(item === 'light' ? 'themeLight' : item === 'dark' ? 'themeDark' : 'themeContrast')}
              </button>
            ))}
          </div>
        </section>

        <section className="panel">
          <h2>{t('soundSection')}</h2>
          <p className="hint">{t('soundHint')}</p>
          <label className="field">
            <span>{t('soundChoice')}</span>
            <select value={sound} onChange={(event) => onSoundChange(event.target.value as SoundId)}>
              {SOUND_IDS.map((id) => <option key={id} value={id}>{SOUND_LABELS[locale][id]}</option>)}
            </select>
          </label>
          <p className="hint">{t('soundChoiceHint')}</p>
          <label className="field">
            <span>{t('volume')}: {Math.round(volume * 100)}%</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(volume * 100)} onChange={(event) => onVolumeChange(Number(event.target.value) / 100)} />
          </label>
          <label className="toggle-row">
            <input type="checkbox" checked={muted} onChange={(event) => onMutedChange(event.target.checked)} />
            <span>{t('mute')}</span>
          </label>
          <div className="button-row">
            <button type="button" className="button secondary" onClick={onTestSound}>{t('testSound')}</button>
          </div>
          {soundStatus ? <p className="hint" role="status">{soundStatus}</p> : null}
        </section>

        <section className="panel">
          <h2>{t('dataSection')}</h2>
          <label className="toggle-row">
            <input type="checkbox" checked={keepSummaries} onChange={(event) => onKeepSummariesChange(event.target.checked)} />
            <span>{t('keepSummaries')}</span>
          </label>
          <p className="hint">{t('keepSummariesHint')}</p>
          <div className="button-row wrap">
            <button type="button" className="button secondary" onClick={onExportBackup}>{t('exportBackup')}</button>
          </div>
        </section>

        <section className="panel">
          <h2>{t('shortcuts')}</h2>
          <ul className="shortcut-list">
            <li><kbd>Space</kbd><span>{t('shortcutSpace')}</span></li>
            <li><kbd>N</kbd><span>{t('shortcutN')}</span></li>
            <li><kbd>F</kbd><span>{t('shortcutF')}</span></li>
            <li><kbd>Esc</kbd><span>{t('shortcutEsc')}</span></li>
          </ul>
          {canInstall ? (
            <>
              <h2>{t('install')}</h2>
              <p className="hint">{t('installHint')}</p>
              <button type="button" className="button secondary" onClick={onInstall}>{t('install')}</button>
            </>
          ) : null}
        </section>

        <section className="panel about-panel">
          <h2>{t('aboutSection')}</h2>
          <p>{t('aboutText')}</p>
          <p className="hint">{t('version', { version: __APP_VERSION__ })}</p>
          {isDesktop ? <p className="hint">{t('desktopNote')}</p> : null}
        </section>
      </div>
    </div>
  );
}
