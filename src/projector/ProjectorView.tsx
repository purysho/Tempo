import { useCallback, useEffect, useRef, useState } from 'react';
import { formatClock } from '../domain/timing';
import { LIMITS } from '../domain/types';
import { createTranslator, detectLocale, type SupportedLocale } from '../i18n';
import { toggleFullscreen } from '../ui/helpers';
import {
  isProjectorToken,
  PROJECTOR_CHANNEL,
  ProjectorReceiver,
  type ProjectorMessage,
  type ProjectorSnapshot,
} from './protocol';

function projectorLocale(): SupportedLocale {
  try {
    const language = navigator.language.toLowerCase();
    if (language.startsWith('zh')) return 'zh-Hans';
    if (language.startsWith('en')) return 'en-GB';
  } catch {
    // Fall through to stored/detected locale.
  }
  return detectLocale();
}

function readToken(): string | null {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const token = params.get('token');
  return isProjectorToken(token) ? token : null;
}

function projectedDisplay(snapshot: ProjectorSnapshot, sinceMs: number): number {
  if (snapshot.status !== 'running') return snapshot.displayMs;
  const delta = Math.max(0, Math.min(sinceMs, LIMITS.quickMaxMs));
  if (snapshot.mode === 'countUp') return Math.min(LIMITS.quickMaxMs, snapshot.displayMs + delta);
  return Math.max(0, snapshot.displayMs - delta);
}

interface FrameState {
  snapshot: ProjectorSnapshot;
  receivedAt: number;
}

/**
 * Read-only projector. It only listens on the BroadcastChannel and sends
 * receipts; it has no timer controls, never receives private notes, and shows
 * a stale warning after three seconds without a valid heartbeat.
 */
export function ProjectorView() {
  const localeRef = useRef<SupportedLocale>(projectorLocale());
  const t = createTranslator(localeRef.current);
  const [token] = useState<string | null>(() => readToken());
  const [frame, setFrame] = useState<FrameState | null>(null);
  const [stale, setStale] = useState(true);
  const [now, setNow] = useState(() => performance.now());
  const receiverRef = useRef<ProjectorReceiver | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const clientIdRef = useRef<string>('');
  const frameRef = useRef<FrameState | null>(null);
  const hasSnapshotRef = useRef(false);

  useEffect(() => {
    document.documentElement.lang = localeRef.current === 'zh-Hans' ? 'zh-Hans' : 'en-GB';
  }, []);

  const post = useCallback((kind: ProjectorMessage['kind']) => {
    const channel = channelRef.current;
    if (!channel || !token) return;
    const message: ProjectorMessage = { channel: PROJECTOR_CHANNEL, kind, token, clientId: clientIdRef.current };
    try {
      channel.postMessage(message);
    } catch {
      // A closed channel is harmless here.
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    if (typeof BroadcastChannel === 'undefined') return;
    clientIdRef.current = crypto.randomUUID();
    const receiver = new ProjectorReceiver(token);
    receiverRef.current = receiver;
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(PROJECTOR_CHANNEL);
    } catch {
      return;
    }
    channelRef.current = channel;
    channel.onmessage = (event: MessageEvent) => {
      const mono = performance.now();
      const result = receiver.receive(event.data, mono);
      setStale(result.stale);
      if (!result.accepted) return;
      if (!result.heartbeatOnly && result.snapshot) {
        hasSnapshotRef.current = true;
        const next: FrameState = { snapshot: result.snapshot, receivedAt: mono };
        frameRef.current = next;
        setFrame(next);
        post('ack');
      } else if (!hasSnapshotRef.current) {
        post('ready');
      } else {
        post('ack');
      }
    };
    post('ready');

    const readyTimer = window.setInterval(() => {
      if (!hasSnapshotRef.current) post('ready');
    }, 400);
    const tickTimer = window.setInterval(() => {
      const mono = performance.now();
      const check = receiver.tick(mono);
      setStale(check.stale);
      setNow(mono);
    }, 100);

    const onPageHide = () => post('closed');
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'f' || event.key === 'F') {
        void toggleFullscreen(document.documentElement);
      }
    };
    const onBeforeUnload = () => post('closed');
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearInterval(readyTimer);
      window.clearInterval(tickTimer);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('keydown', onKeyDown);
      post('closed');
      channel.close();
      channelRef.current = null;
      receiverRef.current = null;
    };
  }, [token, post]);

  const enterFullscreen = () => {
    void toggleFullscreen(document.documentElement);
  };

  if (!token) {
    return (
      <main className="projector projector-message" lang={localeRef.current}>
        <p>{t('projectorNoToken')}</p>
      </main>
    );
  }

  const snapshot = frame?.snapshot ?? null;
  const elapsedSinceFrame = frame ? now - frame.receivedAt : 0;
  const displayMs = snapshot ? projectedDisplay(snapshot, elapsedSinceFrame) : 0;
  const clock = snapshot ? formatClock(displayMs, snapshot.mode) : '00:00';
  const isExpired = Boolean(snapshot && (snapshot.expiry || (snapshot.status === 'running' && snapshot.mode === 'countdown' && displayMs <= 0)));
  const scale = snapshot ? 1 + snapshot.textScale * 0.12 : 1;
  const title = snapshot ? snapshot.title : '';
  const modeLabel = snapshot?.quick ? (snapshot.mode === 'countUp' ? t('modeCountUp') : t('quickLabel')) : '';

  return (
    <main
      className={`projector ${snapshot?.highContrast ? 'projector-contrast' : ''} ${stale ? 'projector-stale' : ''} ${isExpired ? 'projector-expired' : ''}`}
      lang={localeRef.current}
      onClick={enterFullscreen}
      style={{ ['--p-scale' as string]: String(scale) }}
    >
      <div className="projector-frame">
        <header className="projector-top">
          <p className="projector-title">{snapshot ? (title || modeLabel || t('appName')) : t('appName')}</p>
          {snapshot && !snapshot.quick ? (
            <p className="projector-stage">{t(snapshot.chain ? 'clockOf' : 'stageOf', { n: snapshot.stageIndex + 1, total: snapshot.stageCount })}</p>
          ) : null}
        </header>

        {!snapshot ? (
          <div className="projector-idle">
            <p className="projector-idle-title">{t('projectorIdle')}</p>
            <p className="projector-idle-hint">{t('projectorWaiting')}</p>
          </div>
        ) : (
          <>
            <div className="projector-center">
              {snapshot.showTimer ? (
                <p className="projector-clock" role="timer" aria-label={clock}>{clock}</p>
              ) : null}
              {isExpired ? <p className="projector-expiry">{snapshot.mode === 'countdown' ? t('projectorExpired') : t('projectorTarget')}</p> : null}
            </div>

            <div className="projector-instructions-slot">
              {snapshot.showInstructions && snapshot.instructions ? (
                <p className="projector-instructions">{snapshot.instructions}</p>
              ) : null}
            </div>

            <footer className="projector-bottom">
              <div className="projector-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(snapshot.progress * 100)} aria-label={t('progressLabel')}>
                <div className="projector-progress-fill" style={{ width: `${Math.round(Math.max(0, Math.min(1, snapshot.progress)) * 100)}%` }} />
              </div>
              <div className="projector-next">
                {snapshot.showNextTitle && snapshot.nextTitle ? (
                  <p>{t('projectorNext')}: <strong>{snapshot.nextTitle}</strong></p>
                ) : null}
                {snapshot.showNextTitle && !snapshot.nextTitle && !snapshot.quick ? <p>{t(snapshot.chain ? 'finalClock' : 'finalStage')}</p> : null}
              </div>
            </footer>
          </>
        )}

        {stale && snapshot ? (
          <div className="projector-stale-overlay" role="alert">
            <p>{t('projectorStale')}</p>
          </div>
        ) : null}
        <p className="projector-hint" aria-hidden="true">{t('projectorReadOnly')} · {t('projectorFullscreenHint')}</p>
      </div>
    </main>
  );
}
