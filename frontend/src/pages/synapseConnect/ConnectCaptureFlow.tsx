import React, { useEffect, useRef, useState } from 'react';
import {
  confirmContact, editContact, newCaptureId, prepareContact, saveContact, uploadCapture,
  type CaptureMethod, type ContactFieldsInput, type ContactView, type LeadResult,
} from '../../services/connectCaptureApi';
import { draftFromCard, draftFromVoice, fieldsToSend, noteText } from './captureLogic';
import ContactReview, { type ReviewField } from './ContactReview';
import ConnectReview from './ConnectReview';
import NoteStep from './NoteStep';
import { extensionFor, useNoteRecorder } from './useNoteRecorder';

/**
 * Synapse Connect (SC5.5): one capture, start to finish. Scan a card (camera photo, read by cardExtractor), Record
 * meeting notes (who and what, from one voice note), or Add contact (by hand); then "Contact identified" with the
 * unsure fields marked, Confirm or Edit; then "What did you discuss?" and "Prepare their experience", which opens the
 * review (SC6.3, ConnectReview): progress while it is prepared, then "Ready to connect".
 *
 * One capture id is made when the flow opens and kept in a ref, so Confirm tapped twice, or retried after a dropped
 * connection, saves one contact (the server replays the same id). A second tap while the first is in flight is ignored.
 * A contact with no email is saved and says why it is not a lead yet.
 */
export type CaptureMode = 'card' | 'voice' | 'manual';
type Step = 'start' | 'reading' | 'review' | 'saved' | 'prepared';
interface Props { mode: CaptureMode; onClose: (changed: boolean) => void }

const METHOD: Record<CaptureMode, CaptureMethod> = { card: 'card_photo', voice: 'voice', manual: 'manual' };

function leadLine(contact: ContactView, lead: LeadResult): string {
  if (contact.cannot_be_lead_reason) return contact.cannot_be_lead_reason;
  if (lead?.outcome === 'attached') return 'Saved. They were already a lead, so this was added to that lead.';
  if (lead?.outcome === 'refused') return lead.reason;
  if (!lead && !contact.lead_id) return 'Saved.';
  return 'Saved as a lead under the active source.';
}

export default function ConnectCaptureFlow({ mode, onClose }: Props): React.ReactElement {
  const captureId = useRef(newCaptureId());
  const inFlight = useRef(false);
  const mic = useNoteRecorder();
  const [step, setStep] = useState<Step>(mode === 'manual' ? 'review' : 'start');
  const [editing, setEditing] = useState(mode === 'manual');
  const [values, setValues] = useState<ContactFieldsInput>({});
  const [low, setLow] = useState<Set<ReviewField>>(new Set());
  const [fileRef, setFileRef] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<Record<string, unknown> | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [savedNote, setSavedNote] = useState('');
  const [contact, setContact] = useState<ContactView | null>(null);
  const [result, setResult] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);

  const guard = async (work: () => Promise<void>, failure: string): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setProblem(null);
    try { await work(); } catch { setProblem(failure); } finally { inFlight.current = false; setBusy(false); }
  };

  const readCard = (file: File): Promise<void> => guard(async () => {
    setStep('reading');
    if (typeof URL.createObjectURL === 'function') setPhotoUrl(URL.createObjectURL(file));
    try {
      const reply = await uploadCapture(file, 'card', file.name || 'card.jpg');
      if (reply.mode !== 'card') throw new Error('unexpected reply');
      const d = draftFromCard(reply.extraction);
      setValues(d.values); setLow(d.low); setFileRef(reply.file_ref); setExtraction(reply.extraction as unknown as Record<string, unknown>);
      if (reply.extraction.reason) setProblem('The card could not be read clearly. Fill in what you can see.');
      setEditing(Object.keys(d.values).length === 0);
      setStep('review');
    } catch (e) { setStep('start'); throw e; }
  }, 'That photo did not upload. Try again.');

  const recordVoice = async (): Promise<void> => {
    if (!mic.recording) { await mic.start(); return; }
    const blob = await mic.stop();
    if (!blob) return;
    await guard(async () => {
      setStep('reading');
      try {
        const reply = await uploadCapture(blob, 'voice', `note.${extensionFor(blob.type)}`);
        if (reply.mode !== 'voice') throw new Error('unexpected reply');
        const d = draftFromVoice(reply.contact);
        const { text, problem: why } = noteText(reply.note);
        setValues(d.values); setLow(d.low); setFileRef(reply.file_ref); setNote(text); setSavedNote(text);
        setProblem(why); setEditing(true); setStep('review');
      } catch (e) { setStep('start'); throw e; }
    }, 'That recording did not upload. Try again, or add the contact by hand.');
  };

  const confirm = (): Promise<void> => guard(async () => {
    let c = contact;
    if (!c) {
      const saved = await saveContact({
        capture_id: captureId.current, method: METHOD[mode], fields: fieldsToSend(values), extraction,
        private_note: note.trim() || null, photo_path: mode === 'card' ? fileRef : null, audio_path: mode === 'voice' ? fileRef : null,
      });
      c = saved.contact; setContact(c);
    } else {
      c = (await editContact(c.id, fieldsToSend(values, true))).contact; setContact(c);
    }
    const r = await confirmContact(c.id);
    setContact(r.contact); setResult(leadLine(r.contact, r.lead)); setSavedNote(note); setEditing(false); setStep('saved');
  }, 'That did not save. Tap Confirm again; it will not be saved twice.');

  const prepare = (): Promise<void> => guard(async () => {
    if (!contact) return;
    if (note.trim() !== savedNote.trim()) {
      try { await editContact(contact.id, { private_note: note }); } catch (e) { setProblem('Your note did not save. Your contact is saved; try again.'); return; }
      setSavedNote(note);
    }
    await prepareContact(contact.id);
    setStep('prepared');
  }, 'Preparing could not start. Your contact and note are saved; try again.');

  const title = mode === 'card' ? 'Scan business card' : mode === 'voice' ? 'Record meeting notes' : 'Add contact';
  return (
    <section className="sc-flow" aria-label={title}>
      <div className="sc-flowbar"><h2>{step === 'review' || step === 'saved' ? 'Contact identified' : title}</h2>
        <button type="button" className="sc-ghost" onClick={() => onClose(!!contact)}>{contact ? 'Done' : 'Cancel'}</button></div>
      {step === 'start' && mode === 'card' && (
        <label className="sc-primary sc-pick"><i className="ri-camera-line" aria-hidden="true" />Take a photo of the card
          <input type="file" accept="image/*" capture="environment" aria-label="Photograph the business card" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readCard(f); }} /></label>
      )}
      {step === 'start' && mode === 'voice' && (
        <>
          <p className="sc-hint">Say who you met, where they work, and what you talked about.</p>
          <button type="button" className="sc-primary" onClick={() => { void recordVoice(); }} aria-pressed={mic.recording}>
            <i className={mic.recording ? 'ri-stop-circle-line' : 'ri-mic-line'} aria-hidden="true" /> {mic.recording ? 'Stop and read it' : 'Start recording'}</button>
          {mic.problem && <p className="sc-error" role="alert">{mic.problem}</p>}
        </>
      )}
      {step === 'reading' && <p className="sc-hint" role="status">Reading it…</p>}
      {(step === 'review' || step === 'saved' || step === 'prepared') && (
        <ContactReview values={values} low={low} editing={editing && step === 'review'} photoUrl={photoUrl}
          onChange={(k, v) => setValues((o) => ({ ...o, [k]: v }))} />
      )}
      {step === 'review' && (
        <div className="sc-row">
          <button type="button" className="sc-primary" disabled={busy} onClick={() => { void confirm(); }}><i className="ri-check-line" aria-hidden="true" /> Confirm</button>
          <button type="button" className="sc-ghost" disabled={busy || editing} onClick={() => setEditing(true)}><i className="ri-pencil-line" aria-hidden="true" /> Edit</button>
        </div>
      )}
      {(step === 'saved' || step === 'prepared') && <p className={contact?.cannot_be_lead_reason ? 'sc-warn' : 'sc-ok'} role="status">{result}</p>}
      {step === 'saved' && (
        <>
          <NoteStep value={note} onChange={setNote} />
          <button type="button" className="sc-primary" disabled={busy} onClick={() => { void prepare(); }}>Prepare their experience</button>
          <p className="sc-hint">That is all you do. Research, their card and your follow-up are drafted for you.</p>
        </>
      )}
      {step === 'prepared' && contact && <ConnectReview contactId={contact.id} />}
      {problem && <p className="sc-error" role="alert">{problem}</p>}
    </section>
  );
}
