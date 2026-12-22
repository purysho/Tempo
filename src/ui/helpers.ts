import { LIMITS, type Run, type Stage } from '../domain/types';
import { formatClock } from '../domain/timing';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function splitDuration(ms: number): { minutes: number; seconds: number } {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  return { minutes: Math.floor(totalSeconds / 60), seconds: totalSeconds % 60 };
}

/** Parse minutes/seconds fields into whole milliseconds, or null if invalid. */
export function parseDurationFields(minutesText: string, secondsText: string): number | null {
  const minutes = minutesText.trim() === '' ? 0 : Number(minutesText);
  const seconds = secondsText.trim() === '' ? 0 : Number(secondsText);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  if (!Number.isInteger(minutes) || !Number.isInteger(seconds)) return null;
  if (minutes < 0 || seconds < 0 || seconds > 59) return null;
  const ms = (minutes * 60 + seconds) * 1000;
  return Number.isInteger(ms) ? ms : null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function safeFileName(title: string): string {
  const forbidden = '\\/:*?"<>|';
  const cleaned = Array.from(title.normalize('NFKC'))
    .map((ch) => (ch.charCodeAt(0) < 32 || forbidden.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned.length > 0 ? cleaned : 'tempo';
}

export function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

type WebkitDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type WebkitElement = Element & { webkitRequestFullscreen?: () => Promise<void> | void };

/** True when the document (or an element in it) is currently full screen, standard or WebKit-prefixed. */
export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

export async function toggleFullscreen(target: Element = document.documentElement): Promise<boolean> {
  const doc = document as WebkitDocument;
  const element = target as WebkitElement;
  try {
    if (isFullscreenActive()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else await doc.webkitExitFullscreen?.();
      return false;
    }
    if (element.requestFullscreen) await element.requestFullscreen();
    else await element.webkitRequestFullscreen?.();
    return true;
  } catch {
    return false;
  }
}

/** Leave full screen if it is active; safe to call when it is not. */
export async function exitFullscreenIfActive(): Promise<void> {
  if (!isFullscreenActive()) return;
  const doc = document as WebkitDocument;
  try {
    if (doc.exitFullscreen) await doc.exitFullscreen();
    else await doc.webkitExitFullscreen?.();
  } catch {
    // Already left full screen (for example via Esc).
  }
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.closest('[role="textbox"]') !== null;
}

export function stageClock(stage: Pick<Stage, 'durationMs'>, mode: 'countdown' | 'countUp' = 'countdown'): string {
  return formatClock(stage.durationMs, mode);
}

/** Stages whose text is long enough to warn about projector legibility. */
export function stageLayoutWarnings(stage: Pick<Stage, 'title' | 'instructions'>): { title: boolean; instructions: boolean } {
  return {
    title: Array.from(stage.title).length > 60,
    instructions: Array.from(stage.instructions).length > 240,
  };
}

export function runSourceTitle(run: Run): string {
  return run.quick ? '' : run.templateSnapshot.title;
}

export const MAX_QUICK_COUNTDOWN_MS = LIMITS.stageMaxMs;
export const MAX_QUICK_COUNTUP_MS = LIMITS.quickMaxMs;

/** Total for a run in the summary display; exported for tests. */
export function runPlannedTotalMs(run: Run): number {
  return run.templateSnapshot.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
}
