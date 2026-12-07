import { useEffect, useRef, useState } from 'react';
import { fetchAttemptApi, uploadAttemptApi, type AttemptView } from './careerPrepApi';
import { failedText } from './logic/tryFeedback';
import { cameraErrorText } from './logic/cameraError';

/**
 * Career Prep v27 (CP4.4): the recording logic behind TryRecorder. The camera is asked for only when the
 * student presses Record. Each recording gets one client key; "Send again" after a dropped connection
 * re-sends the SAME recording with the SAME key, so the server treats it as one attempt (never scored
 * twice). The score is polled every 3 s, at most 40 times. Only the audio's words and timing are scored.
 *
 * While recording, the camera stream is exposed (`stream`) so the frame can show a live self-view; its tracks
 * are stopped when the recording stops (and on unmount), and `stream` goes back to null. `recordingSince` is
 * when recording began (for the elapsed clock); `scoredIn` is the seconds from the upload starting to the
 * score arriving, measured here in the browser. A failed attempt says why (`failedText`), e.g. UnclearAudio.
 *
 * IC2.3 (2026-12-07 internship call: "my camera's not coming on"): "Turn on camera" starts a preview BEFORE Record, so
 * the student sees the camera works before answering; Record reuses that same stream (one permission prompt, one
 * camera). Record without a preview still asks then. The preview stops on "Turn off camera", when a recording stops, on
 * reset and on unmount; a camera that starts after the page is gone is stopped at once. A camera that fails says why,
 * per browser error (logic/cameraError): blocked, in use by another app (Zoom), missing, settings, unsupported.
 */
export type RecPhase = 'ready' | 'recording' | 'uploading' | 'scoring' | 'done' | 'failed' | 'unsent';
export interface TryRecorderApi {
  phase: RecPhase; attempt: AttemptView | null; problem: string | null;
  stream: MediaStream | null; recordingSince: number | null; scoredIn: number | null;
  /** IC2.3: the camera is on before recording (preview), and a start is in flight. */
  previewing: boolean; starting: boolean;
  cameraOn: () => void; cameraOff: () => void;
  record: () => void; stop: () => void; resend: () => void; reset: () => void;
}
const isLive = (s: MediaStream | null): s is MediaStream => !!s && s.getTracks().some((t) => t.readyState === 'live');
const POLL_MS = 3000;
const MAX_POLLS = 40;
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(16).slice(2, 10)}`);

export function useTryRecorder(sessionId: string, segmentIndex: number): TryRecorderApi {
  const [phase, setPhase] = useState<RecPhase>('ready');
  const [attempt, setAttempt] = useState<AttemptView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const [live, setLive] = useState<MediaStream | null>(null);
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const [scoredIn, setScoredIn] = useState<number | null>(null);
  const sentAt = useRef(0);
  const unsent = useRef<{ blob: Blob; key: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const gone = useRef(false);
  const startingRef = useRef<Promise<MediaStream | null> | null>(null);
  useEffect(() => { gone.current = false; return () => { gone.current = true; stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; }; }, []);
  const release = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setLive(null); setRecordingSince(null); };

  /** The camera, started once: a second click while it starts joins the first. null = it failed and `problem` says why. */
  const acquire = (): Promise<MediaStream | null> => {
    if (isLive(stream.current)) return Promise.resolve(stream.current);
    if (startingRef.current) return startingRef.current;
    setStarting(true); setProblem(null);
    startingRef.current = (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no mediaDevices'), { name: 'TypeError' });
        const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (gone.current) { s.getTracks().forEach((t) => t.stop()); return null; } // the page closed while it started
        stream.current = s; setLive(s);
        return s;
      } catch (e) {
        if (!gone.current) setProblem(cameraErrorText(e));
        return null;
      } finally { startingRef.current = null; if (!gone.current) setStarting(false); }
    })();
    return startingRef.current;
  };

  const settle = (a: AttemptView) => {
    setAttempt(a);
    if (a.status === 'done') { setScoredIn(Math.max(1, Math.round((Date.now() - sentAt.current) / 1000))); setPhase('done'); return; }
    setProblem(failedText(a.errorClass)); setPhase('failed');
  };
  const poll = async (id: string, n = 0): Promise<void> => {
    const a = await fetchAttemptApi(sessionId, id).catch(() => null);
    if (a && a.status !== 'pending') { settle(a); return; }
    if (n >= MAX_POLLS) { setPhase('failed'); setProblem('Scoring is taking too long. Record again in a moment.'); return; }
    await new Promise((r) => setTimeout(r, POLL_MS));
    await poll(id, n + 1);
  };
  const send = async (take: { blob: Blob; key: string }) => {
    setPhase('uploading'); setProblem(null); unsent.current = take; sentAt.current = Date.now();
    try {
      const a = await uploadAttemptApi(sessionId, segmentIndex, take.key, take.blob);
      unsent.current = null;
      if (a.status !== 'pending') { settle(a); return; }
      setPhase('scoring');
      await poll(a.id);
    } catch { setPhase('unsent'); setProblem('The recording did not upload. Check your connection, then send it again.'); }
  };
  const record = async () => {
    if (rec.current?.state === 'recording') return;
    const s = await acquire(); // the preview's stream when the camera is already on
    if (!s) return;
    try {
      const chunks: Blob[] = [];
      const r = new MediaRecorder(s);
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onstop = () => { release(); void send({ blob: new Blob(chunks, { type: 'video/webm' }), key: newKey() }); };
      rec.current = r;
      r.start();
      setRecordingSince(Date.now());
      setPhase('recording');
    } catch (e) { release(); setProblem(cameraErrorText(e)); }
  };
  return {
    phase, attempt, problem, stream: live, recordingSince, scoredIn,
    previewing: phase === 'ready' && live !== null, starting,
    cameraOn: () => { void acquire(); },
    cameraOff: () => { if (phase === 'ready') release(); },
    record: () => { void record(); },
    stop: () => rec.current?.stop(),
    resend: () => { if (unsent.current) void send(unsent.current); },
    reset: () => { release(); unsent.current = null; setAttempt(null); setProblem(null); setScoredIn(null); setPhase('ready'); },
  };
}
