import type { Run } from '../domain/types';
import {
  createProjectorSnapshot,
  parseProjectorMessage,
  PROJECTOR_CHANNEL,
  randomProjectorToken,
  type HostMessage,
} from './protocol';

export type ProjectorMode = 'off' | 'connecting' | 'connected' | 'disconnected' | 'unavailable';

export interface ProjectorStatus {
  mode: ProjectorMode;
  detail?: string;
}

type StatusListener = (status: ProjectorStatus) => void;

const ACK_TIMEOUT_MS = 2_500;
const HEARTBEAT_MS = 500;
const CHECK_MS = 250;

/**
 * Teacher-side projector transport. The popup URL carries only a random
 * session token. BroadcastChannel messages carry validated, minimal display
 * snapshots that omit teacher notes entirely.
 */
export class ProjectorHost {
  private channel: BroadcastChannel | null = null;
  private token = '';
  private seq = 0;
  private latest: ReturnType<typeof createProjectorSnapshot> | null = null;
  private popup: Window | null = null;
  private lastAckMono = 0;
  private heartbeatTimer: number | null = null;
  private checkTimer: number | null = null;
  private status: ProjectorStatus = { mode: 'off' };
  private readonly clientId = crypto.randomUUID();
  private readonly listener: StatusListener;

  constructor(listener: StatusListener) {
    this.listener = listener;
  }

  get currentStatus(): ProjectorStatus {
    return this.status;
  }

  get activeToken(): string {
    return this.token;
  }

  private setStatus(mode: ProjectorMode, detail?: string): void {
    if (this.status.mode === mode && this.status.detail === detail) return;
    this.status = detail ? { mode, detail } : { mode };
    this.listener(this.status);
  }

  private projectorUrl(baseHref: string): string {
    const url = new URL(baseHref);
    url.searchParams.set('projector', '1');
    url.hash = `token=${this.token}`;
    return url.toString();
  }

  open(baseHref: string): boolean {
    this.close();
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
      this.setStatus('unavailable', 'broadcast-channel');
      return false;
    }
    this.token = randomProjectorToken();
    this.seq = 0;
    this.latest = null;
    this.lastAckMono = 0;
    this.channel = new BroadcastChannel(PROJECTOR_CHANNEL);
    this.channel.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
    let popup: Window | null = null;
    try {
      popup = window.open(this.projectorUrl(baseHref), 'tempo-projector', 'popup=yes,width=1280,height=720');
    } catch {
      popup = null;
    }
    if (!popup) {
      this.channel.close();
      this.channel = null;
      this.setStatus('unavailable', 'popup-blocked');
      return false;
    }
    this.popup = popup;
    this.setStatus('connecting');
    this.heartbeatTimer = window.setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    this.checkTimer = window.setInterval(() => this.check(), CHECK_MS);
    try {
      popup.focus();
    } catch {
      // Focus is best effort; a blocked focus does not affect synchronisation.
    }
    return true;
  }

  private post(message: HostMessage): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      // A closed channel is handled by the connection check.
    }
  }

  private handleMessage(raw: unknown): void {
    const message = parseProjectorMessage(raw, this.token);
    if (!message) return;
    if (message.kind === 'closed') {
      if (this.status.mode === 'connected' || this.status.mode === 'connecting') {
        this.setStatus('disconnected', 'projector-closed');
      }
      return;
    }
    if (!this.popup || this.popup.closed) return;
    this.lastAckMono = performance.now();
    if (this.status.mode !== 'connected') this.setStatus('connected');
  }

  /** Publish one sequence-numbered display snapshot for the current run. */
  publish(run: Run, monoNow: number): void {
    if (!this.channel || !this.popup || this.popup.closed) return;
    this.seq += 1;
    this.latest = createProjectorSnapshot(run, this.seq, monoNow);
    this.post({ channel: PROJECTOR_CHANNEL, kind: 'snapshot', token: this.token, snapshot: this.latest });
  }

  private heartbeat(): void {
    if (!this.channel || !this.latest) return;
    this.post({ channel: PROJECTOR_CHANNEL, kind: 'heartbeat', token: this.token, seq: this.latest.seq });
  }

  private check(): void {
    if (!this.popup || this.popup.closed) {
      if (this.status.mode !== 'off' && this.status.mode !== 'unavailable' && this.status.mode !== 'disconnected') {
        this.setStatus('disconnected', 'projector-closed');
      }
      return;
    }
    if (this.status.mode === 'connected' && performance.now() - this.lastAckMono > ACK_TIMEOUT_MS) {
      this.setStatus('disconnected', 'ack-timeout');
    }
  }

  /** Explicit teacher acknowledgement of a disconnect: continue single-screen. */
  dismissDisconnect(): void {
    if (this.status.mode === 'disconnected' || this.status.mode === 'unavailable') {
      this.close();
    }
  }

  close(): void {
    if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
    if (this.checkTimer !== null) window.clearInterval(this.checkTimer);
    this.heartbeatTimer = null;
    this.checkTimer = null;
    if (this.channel) {
      if (this.token) this.post({ channel: PROJECTOR_CHANNEL, kind: 'bye', token: this.token });
      this.channel.close();
      this.channel = null;
    }
    if (this.popup && !this.popup.closed) {
      try {
        this.popup.close();
      } catch {
        // Popup may belong to another browsing context; ignore.
      }
    }
    this.popup = null;
    this.latest = null;
    this.token = '';
    this.setStatus('off');
  }

  get hostClientId(): string {
    return this.clientId;
  }
}
