import type { InterruptionReason, TimeSample } from '../domain/types';

export interface ClockAdapter {
  readonly monotonic: 'performance.now' | 'injected';
  sample(): TimeSample;
}

/** Browser clock: performance.now() never follows wall-clock jumps. */
export function createBrowserClock(): ClockAdapter {
  return {
    monotonic: 'performance.now',
    sample: () => ({ mono: performance.now(), wall: Date.now() }),
  };
}

export interface ClockAnomaly {
  reason: Extract<InterruptionReason, 'suspension' | 'clock-jump'>;
  gapMonoMs: number;
  gapWallMs: number;
}

/**
 * Detects a callback gap or a wall/monotonic discrepancy larger than five
 * seconds. The UI responds with INTERRUPT, which rolls back to the last
 * trustworthy >=1 Hz snapshot and never counts the uncertain gap.
 */
export class DiscontinuityDetector {
  private previous: TimeSample | null = null;

  constructor(private readonly thresholdMs: number = 5_000) {}

  reset(): void {
    this.previous = null;
  }

  observe(sample: TimeSample): ClockAnomaly | null {
    const previous = this.previous;
    this.previous = sample;
    if (!previous) return null;
    const gapMonoMs = sample.mono - previous.mono;
    const gapWallMs = sample.wall - previous.wall;
    const wallMinusMono = gapWallMs - gapMonoMs;

    if (gapMonoMs < 0) {
      return { reason: 'suspension', gapMonoMs, gapWallMs };
    }
    if (Math.abs(wallMinusMono) > this.thresholdMs) {
      return { reason: 'clock-jump', gapMonoMs, gapWallMs };
    }
    if (gapMonoMs > this.thresholdMs || gapWallMs > this.thresholdMs) {
      return { reason: 'suspension', gapMonoMs, gapWallMs };
    }
    return null;
  }
}

/** True when a browser reports that timers are unlikely to run normally. */
export function isHidden(documentLike: Pick<Document, 'visibilityState' | 'hidden'> | undefined): boolean {
  return Boolean(documentLike && (documentLike.hidden || documentLike.visibilityState === 'hidden'));
}
