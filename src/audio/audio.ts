export type CueKind = 'expired' | 'target' | 'stage' | 'complete';

interface ToneStep {
  frequency: number;
  startMs: number;
  durationMs: number;
  gain: number;
}

// Short, distinct, fully synthesised cues. No audio files or network requests.
const CUES: Record<CueKind, ToneStep[]> = {
  expired: [
    { frequency: 880, startMs: 0, durationMs: 160, gain: 0.9 },
    { frequency: 880, startMs: 240, durationMs: 160, gain: 0.9 },
    { frequency: 1174.66, startMs: 480, durationMs: 300, gain: 1 },
  ],
  target: [
    { frequency: 659.25, startMs: 0, durationMs: 140, gain: 0.8 },
    { frequency: 987.77, startMs: 160, durationMs: 260, gain: 0.9 },
  ],
  stage: [
    { frequency: 523.25, startMs: 0, durationMs: 120, gain: 0.7 },
    { frequency: 783.99, startMs: 140, durationMs: 200, gain: 0.8 },
  ],
  complete: [
    { frequency: 523.25, startMs: 0, durationMs: 140, gain: 0.8 },
    { frequency: 659.25, startMs: 160, durationMs: 140, gain: 0.8 },
    { frequency: 783.99, startMs: 320, durationMs: 140, gain: 0.8 },
    { frequency: 1046.5, startMs: 480, durationMs: 360, gain: 0.9 },
  ],
};

/**
 * Synthesised Web Audio cue player. The AudioContext is only created or
 * resumed from a user gesture (unlock / test / play triggered by a click), and
 * nothing is requested from the network.
 */
export class AudioEngine {
  private context: AudioContext | null = null;
  private volume = 0.7;
  private muted = false;
  private unlocked = false;

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Call from a click/keydown handler so later automatic cues are allowed. */
  unlock(): void {
    try {
      const context = this.ensureContext();
      if (context && context.state === 'suspended') void context.resume();
      this.unlocked = Boolean(context);
    } catch {
      this.unlocked = false;
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.context) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.context = new Ctor();
    }
    return this.context;
  }

  private schedule(cue: CueKind, startAt: number, masterGain: number): void {
    const context = this.context;
    if (!context) return;
    const now = startAt;
    for (const step of CUES[cue]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = cue === 'expired' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(step.frequency, now + step.startMs / 1000);
      const attack = now + step.startMs / 1000;
      const release = attack + step.durationMs / 1000;
      gain.gain.setValueAtTime(0.0001, attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, step.gain * masterGain), attack + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, release);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(attack);
      oscillator.stop(release + 0.03);
    }
  }

  play(cue: CueKind): boolean {
    if (this.muted || this.volume <= 0) return false;
    try {
      const context = this.ensureContext();
      if (!context) return false;
      if (context.state === 'suspended') void context.resume();
      this.schedule(cue, context.currentTime + 0.02, this.volume);
      return true;
    } catch {
      return false;
    }
  }

  test(): boolean {
    this.unlock();
    return this.play('expired');
  }

  get wasUnlocked(): boolean {
    return this.unlocked;
  }
}

export const audioEngine = new AudioEngine();
