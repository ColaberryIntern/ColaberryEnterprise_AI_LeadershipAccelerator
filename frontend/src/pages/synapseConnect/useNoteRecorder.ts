import { useEffect, useRef, useState } from 'react';

/**
 * Synapse Connect (SC5.5): a microphone-only recorder for voice notes. The microphone is asked for only when Record is
 * pressed. stop() resolves with the recording (or null when nothing was recorded). A browser without MediaRecorder, or
 * a blocked microphone, sets `problem`; the screen always offers typing instead, so a recorder failure never blocks a
 * capture. Tracks are stopped on stop and on unmount.
 */
export interface NoteRecorder {
  recording: boolean; problem: string | null; supported: boolean;
  start: () => Promise<void>; stop: () => Promise<Blob | null>;
}

const PICK = ['audio/webm', 'audio/ogg', 'audio/mp4'];
export const extensionFor = (type: string): string => (type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm');

export function micProblem(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The microphone is blocked. Allow it in the browser settings, or type instead.';
  if (name === 'NotFoundError') return 'No microphone was found. Type instead.';
  return 'The microphone could not start. Type instead.';
}

export function useNoteRecorder(): NoteRecorder {
  const supported = typeof window !== 'undefined' && typeof (window as { MediaRecorder?: unknown }).MediaRecorder === 'function' && !!navigator.mediaDevices?.getUserMedia;
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const release = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  useEffect(() => () => { release(); }, []);

  const start = async (): Promise<void> => {
    if (rec.current) return;
    setProblem(null);
    if (!supported) { setProblem('This browser cannot record here. Type instead.'); return; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = s;
      const type = PICK.find((t) => typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(s, type ? { mimeType: type } : undefined);
      chunks.current = [];
      r.ondataavailable = (ev: BlobEvent) => { if (ev.data && ev.data.size) chunks.current.push(ev.data); };
      rec.current = r;
      r.start();
      setRecording(true);
    } catch (e) {
      release();
      setProblem(micProblem(e));
    }
  };

  const stop = (): Promise<Blob | null> => new Promise((resolve) => {
    const r = rec.current;
    if (!r) { resolve(null); return; }
    r.onstop = () => {
      const blob = chunks.current.length ? new Blob(chunks.current, { type: r.mimeType || 'audio/webm' }) : null;
      rec.current = null; release(); setRecording(false);
      resolve(blob);
    };
    r.stop();
  });

  return { recording, problem, supported, start, stop };
}
