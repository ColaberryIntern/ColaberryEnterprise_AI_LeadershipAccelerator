import React, { useEffect, useRef, useState } from 'react';
import { cancelBrowserTest, startBrowserTest, statusOf } from '../../../services/voiceStudioApi';
import { testCallRefusal, type CallableVersion } from './TestCallButton';

/**
 * AB3.4 "Talk in browser": talk to THIS version from the console with the computer's microphone, no phone.
 * The server keeps every Test Lab limit (full admin, test mode, attempts per run, one test at a time, budget,
 * kill switch) and returns a 5-minute token; the Twilio Voice SDK is loaded only when a call starts.
 * The console ends the call at the version's time limit (the server does too). If the browser never connects
 * (microphone refused, page closed) the test slot is released, so it never blocks the next test.
 */
export interface SdkCall {
  on: (event: 'accept' | 'disconnect' | 'cancel' | 'reject' | 'error', fn: (e?: unknown) => void) => void;
  mute: (muted: boolean) => void;
  disconnect: () => void;
}
export interface SdkDevice { connect: (o: { params: Record<string, string> }) => Promise<SdkCall>; destroy: () => void }
export type SdkLoader = () => Promise<{ Device: new (token: string, options: Record<string, unknown>) => SdkDevice }>;

const defaultLoader: SdkLoader = () => import('@twilio/voice-sdk') as unknown as ReturnType<SdkLoader>;

type Phase = 'idle' | 'starting' | 'connecting' | 'live' | 'ended';
const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function browserCallRefusal(err: unknown): string {
  if (statusOf(err) === 404) return 'browser calls are switched off on this server';
  const name = (err as { name?: unknown })?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'the browser was not allowed to use the microphone';
  return testCallRefusal(err);
}

interface Props { version: CallableVersion; loadSdk?: SdkLoader }

export default function BrowserCallButton({ version, loadSdk = defaultLoader }: Props): React.ReactElement | null {
  const [phase, setPhase] = useState<Phase>('idle');
  const [muted, setMuted] = useState(false);
  const [left, setLeft] = useState(0);
  const [msg, setMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const call = useRef<SdkCall | null>(null);
  const device = useRef<SdkDevice | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanup = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    device.current?.destroy();
    device.current = null; call.current = null;
  };
  useEffect(() => () => { call.current?.disconnect(); cleanup(); }, []);
  if (version.status === 'retired') return null;

  const end = (text: string, tone: 'info' | 'danger' = 'info') => { cleanup(); setPhase('ended'); setMuted(false); setMsg({ tone, text }); };

  const start = async () => {
    setPhase('starting'); setMsg(null);
    let started: Awaited<ReturnType<typeof startBrowserTest>>;
    try {
      started = await startBrowserTest(`web-v${version.version}-${Date.now().toString(36)}`, version.engine, version.id);
    } catch (e) { setPhase('idle'); setMsg({ tone: 'danger', text: `Not started: ${browserCallRefusal(e)}.` }); return; }
    setPhase('connecting');
    let connected = false;
    try {
      const { Device } = await loadSdk();
      device.current = new Device(started.token, { logLevel: 'error', closeProtection: true });
      const c = await device.current.connect({ params: { ref: started.ref } });
      call.current = c;
      c.on('accept', () => {
        connected = true;
        setPhase('live'); setLeft(started.maxSeconds);
        setMsg({ tone: 'info', text: `Talking to v${version.version}. Speak when you hear the greeting.` });
        const endsAt = Date.now() + started.maxSeconds * 1000;
        timer.current = setInterval(() => {
          const s = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
          setLeft(s);
          if (s === 0) { c.disconnect(); end(`Time limit reached (${fmt(started.maxSeconds)}). The call ended.`); }
        }, 1000);
      });
      // Any end BEFORE the call connected (the server hung up, the call was canceled or refused, or it failed)
      // releases the test slot, so it never blocks the next test. The server only closes a row still waiting.
      const release = () => { if (!connected) void cancelBrowserTest(started.callId).catch(() => undefined); };
      c.on('disconnect', () => { release(); end(connected ? 'Call ended. It is recorded as a test call.' : 'The call ended before it connected.', connected ? 'info' : 'danger'); });
      c.on('cancel', () => { release(); end('Call ended before it connected.'); });
      c.on('reject', () => { release(); end('The call was refused.', 'danger'); });
      c.on('error', (e) => { release(); end(`The call failed: ${browserCallRefusal(e)}.`, 'danger'); });
    } catch (e) {
      // Never connected: free the slot so the next test is not blocked.
      await cancelBrowserTest(started.callId).catch(() => undefined);
      end(`Not connected: ${browserCallRefusal(e)}.`, 'danger');
    }
  };

  const busy = phase === 'starting' || phase === 'connecting';
  return (
    <span className="d-inline-flex flex-wrap gap-1 align-items-center">
      {phase === 'live' ? (
        <>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => { call.current?.disconnect(); }}>Hang up</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" aria-pressed={muted}
            onClick={() => { call.current?.mute(!muted); setMuted(!muted); }}>{muted ? 'Unmute' : 'Mute'}</button>
          <span className="small text-muted" aria-label={`${left} seconds left`}>{fmt(left)} left</span>
        </>
      ) : (
        <button type="button" className="btn btn-sm btn-outline-dark" disabled={busy} onClick={() => { void start(); }}
          aria-label={`Talk to version ${version.version} in the browser`}>{phase === 'starting' ? 'Starting...' : phase === 'connecting' ? 'Connecting...' : 'Talk in browser'}</button>
      )}
      <span role="status" aria-live="polite" className={msg ? `small text-${msg.tone}` : 'visually-hidden'}>{msg?.text ?? ''}</span>
    </span>
  );
}
