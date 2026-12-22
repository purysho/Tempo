export type CueKind = 'expired' | 'target' | 'stage' | 'complete';

export const SOUND_IDS = ['chime', 'soft', 'bell', 'wood', 'beep'] as const;
export type SoundId = (typeof SOUND_IDS)[number];
export const DEFAULT_SOUND: SoundId = 'chime';

export function isSoundId(value: unknown): value is SoundId {
  return typeof value === 'string' && (SOUND_IDS as readonly string[]).includes(value);
}

interface ToneStep {
  frequency: number;
  startMs: number;
  durationMs: number;
  gain: number;
  wave?: OscillatorType;
}

type SoundBank = Record<CueKind, ToneStep[]>;

// Short, distinct, fully synthesised cues. No audio files or network requests.
// Every sound has its own voice for each cue, so a class that dislikes beeps
// or ringing can pick soft chimes, a bell, a woodblock or the classic chime.
// The default bank is the original Tempo chime, unchanged.
export const SOUND_CUES: Record<SoundId, SoundBank> = {
  chime: {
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
  },
  soft: {
    // Low, rounded sine tones with long fades — for classes that find high
    // pitched sounds startling.
    expired: [
      { frequency: 392, startMs: 0, durationMs: 320, gain: 0.55 },
      { frequency: 523.25, startMs: 300, durationMs: 520, gain: 0.55 },
    ],
    target: [
      { frequency: 349.23, startMs: 0, durationMs: 260, gain: 0.45 },
      { frequency: 440, startMs: 260, durationMs: 440, gain: 0.5 },
    ],
    stage: [
      { frequency: 329.63, startMs: 0, durationMs: 220, gain: 0.45 },
      { frequency: 392, startMs: 220, durationMs: 360, gain: 0.45 },
    ],
    complete: [
      { frequency: 392, startMs: 0, durationMs: 320, gain: 0.5 },
      { frequency: 493.88, startMs: 320, durationMs: 320, gain: 0.5 },
      { frequency: 587.33, startMs: 640, durationMs: 560, gain: 0.55 },
    ],
  },
  bell: {
    // A struck bell: triangle fundamental with a quieter octave partial so it
    // rings rather than beeps.
    expired: [
      { frequency: 659.25, startMs: 0, durationMs: 950, gain: 0.62, wave: 'triangle' },
      { frequency: 1318.51, startMs: 0, durationMs: 620, gain: 0.2, wave: 'sine' },
    ],
    target: [
      { frequency: 783.99, startMs: 0, durationMs: 560, gain: 0.5, wave: 'triangle' },
      { frequency: 1567.98, startMs: 0, durationMs: 380, gain: 0.16, wave: 'sine' },
    ],
    stage: [
      { frequency: 587.33, startMs: 0, durationMs: 460, gain: 0.46, wave: 'triangle' },
      { frequency: 1174.66, startMs: 0, durationMs: 300, gain: 0.14, wave: 'sine' },
    ],
    complete: [
      { frequency: 523.25, startMs: 0, durationMs: 800, gain: 0.55, wave: 'triangle' },
      { frequency: 1046.5, startMs: 0, durationMs: 520, gain: 0.18, wave: 'sine' },
      { frequency: 659.25, startMs: 260, durationMs: 800, gain: 0.5, wave: 'triangle' },
      { frequency: 1318.51, startMs: 260, durationMs: 520, gain: 0.18, wave: 'sine' },
    ],
  },
  wood: {
    // Dry, short woodblock taps.
    expired: [
      { frequency: 587.33, startMs: 0, durationMs: 70, gain: 0.85, wave: 'triangle' },
      { frequency: 587.33, startMs: 170, durationMs: 70, gain: 0.85, wave: 'triangle' },
      { frequency: 440, startMs: 340, durationMs: 95, gain: 0.75, wave: 'triangle' },
    ],
    target: [
      { frequency: 659.25, startMs: 0, durationMs: 80, gain: 0.75, wave: 'triangle' },
      { frequency: 783.99, startMs: 120, durationMs: 110, gain: 0.75, wave: 'triangle' },
    ],
    stage: [
      { frequency: 440, startMs: 0, durationMs: 70, gain: 0.65, wave: 'triangle' },
      { frequency: 587.33, startMs: 110, durationMs: 110, gain: 0.7, wave: 'triangle' },
    ],
    complete: [
      { frequency: 440, startMs: 0, durationMs: 70, gain: 0.75, wave: 'triangle' },
      { frequency: 587.33, startMs: 110, durationMs: 70, gain: 0.75, wave: 'triangle' },
      { frequency: 659.25, startMs: 220, durationMs: 70, gain: 0.75, wave: 'triangle' },
      { frequency: 783.99, startMs: 330, durationMs: 130, gain: 0.8, wave: 'triangle' },
    ],
  },
  beep: {
    // The plain electronic beep, kept quiet with a square wave.
    expired: [
      { frequency: 880, startMs: 0, durationMs: 140, gain: 0.32, wave: 'square' },
      { frequency: 880, startMs: 220, durationMs: 140, gain: 0.32, wave: 'square' },
      { frequency: 880, startMs: 440, durationMs: 140, gain: 0.32, wave: 'square' },
    ],
    target: [
      { frequency: 1046.5, startMs: 0, durationMs: 120, gain: 0.3, wave: 'square' },
      { frequency: 1046.5, startMs: 180, durationMs: 160, gain: 0.3, wave: 'square' },
    ],
    stage: [
      { frequency: 880, startMs: 0, durationMs: 120, gain: 0.28, wave: 'square' },
    ],
    complete: [
      { frequency: 1046.5, startMs: 0, durationMs: 120, gain: 0.3, wave: 'square' },
      { frequency: 1318.51, startMs: 150, durationMs: 120, gain: 0.3, wave: 'square' },
      { frequency: 1567.98, startMs: 300, durationMs: 220, gain: 0.3, wave: 'square' },
    ],
  },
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
  private sound: SoundId = DEFAULT_SOUND;

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  /** Choose the synthesised sound used for every cue. Unknown ids fall back to the chime. */
  setSound(sound: SoundId): void {
    this.sound = isSoundId(sound) ? sound : DEFAULT_SOUND;
  }

  get currentSound(): SoundId {
    return this.sound;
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

  private schedule(cue: CueKind, startAt: number, masterGain: number, sound: SoundId): void {
    const context = this.context;
    if (!context) return;
    const now = startAt;
    for (const step of SOUND_CUES[sound][cue]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = step.wave ?? (cue === 'expired' ? 'triangle' : 'sine');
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

  play(cue: CueKind, sound: SoundId = this.sound): boolean {
    if (this.muted || this.volume <= 0) return false;
    try {
      const context = this.ensureContext();
      if (!context) return false;
      if (context.state === 'suspended') void context.resume();
      this.schedule(cue, context.currentTime + 0.02, this.volume, isSoundId(sound) ? sound : DEFAULT_SOUND);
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
