import React, { useState } from 'react';
import { uploadCapture } from '../../services/connectCaptureApi';
import { noteText } from './captureLogic';
import { extensionFor, useNoteRecorder } from './useNoteRecorder';

/**
 * Synapse Connect (SC5.5): "What did you discuss?". Typing is always offered; the mic records a private note, the
 * capture route writes it out, and the words are added to the box for Ali to correct. Nothing here reaches the contact.
 */
interface Props { value: string; onChange: (v: string) => void }

export default function NoteStep({ value, onChange }: Props): React.ReactElement {
  const mic = useNoteRecorder();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const toggle = async (): Promise<void> => {
    if (busy) return;
    if (!mic.recording) { setProblem(null); await mic.start(); return; }
    const blob = await mic.stop();
    if (!blob) return;
    setBusy(true);
    try {
      const reply = await uploadCapture(blob, 'note', `note.${extensionFor(blob.type)}`);
      if (reply.mode === 'note') {
        const { text, problem: why } = noteText(reply.note);
        if (text) onChange(value.trim() ? `${value.trim()}\n${text}` : text);
        setProblem(why);
      }
    } catch {
      setProblem('That recording did not upload. Type what you remember instead.');
    } finally { setBusy(false); }
  };

  return (
    <section className="sc-panel" aria-label="What did you discuss?">
      <h2>What did you discuss?</h2>
      <div className="sc-note">
        <textarea aria-label="Private note" maxLength={4000} value={value} onChange={(e) => onChange(e.target.value)}
          placeholder="Tap the mic and say what you remember. Only you see this." />
        <button type="button" className={mic.recording ? 'sc-mic sc-on' : 'sc-mic'} disabled={busy} onClick={() => { void toggle(); }}
          aria-label={mic.recording ? 'Stop recording' : 'Record a private voice note'} aria-pressed={mic.recording}>
          <i className={mic.recording ? 'ri-stop-circle-line' : 'ri-mic-line'} aria-hidden="true" />
        </button>
      </div>
      {busy && <p className="sc-hint" role="status">Writing out your note…</p>}
      {(problem || mic.problem) && <p className="sc-error" role="alert">{problem || mic.problem}</p>}
    </section>
  );
}
