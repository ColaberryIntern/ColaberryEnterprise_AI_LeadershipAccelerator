import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getPrepareState, prepareContact, type PrepareState } from '../../services/connectCaptureApi';
import { approveAndSend, errorClassOf, getReview, saveDraft, type Review } from '../../services/connectReviewApi';
import RecipientCardView from '../../components/ali/RecipientCardView';
import { FitSection, IncludesSection, KnownSection } from './ReviewSections';
import './connectReview.css';

/**
 * Synapse Connect (SC6.3): after "Prepare their experience". Five progress lines while the background job runs (polled;
 * the job has no per-step progress, so the lines tick together when it is ready), then "Ready to connect": what is
 * known with its tags, where Ali can help, what their card includes, the follow-up he can edit, Preview their card,
 * Approve and send, Save for later. A failed run shows its reason and Retry. Approve and send (SC6.4) sends the revision
 * on screen right away, once: the server refuses a second tap, and a send that does not go out says why and keeps the
 * button for a retry. Once sent, the draft is read-only and the screen says when it went out (Central time).
 */
export const PROGRESS = ['Read your note', 'Read their company website', 'Matched workflows for their industry', 'Rated where you can help', 'Drafted their card and your follow-up'];
export const POLL_MS = 5000;
export const MAX_POLLS = 120;
const FAILURE: Record<string, string> = {
  TimeoutError: 'it took too long', UpstreamUnavailable: 'a service it needs was unavailable', StaleClaim: 'it stopped partway',
  ContractViolation: 'a private detail almost reached their card, so it stopped',
};
const REFUSED: Record<string, string> = {
  Stale: 'This draft changed on another screen. Reload it before you continue.',
  RecipientChanged: 'Their email address was changed since this screen loaded. Nothing was sent. Reload it and check the To line.', Expired: 'This card has expired. Prepare it again.',
  Sent: 'This follow-up was already sent.', NotReady: 'This contact is not ready for review yet.', DraftProblems: 'Fix the draft before approving.',
  Sending: 'This follow-up is being sent now.', Interrupted: 'An earlier send was interrupted. Try sending again before you edit; it will not send twice.', NoEmail: 'There is no email address for this contact, so nothing can be sent.',
};
/** Why a send did not go out (review.send_error), said in full. */
export const SEND_FAILED: Record<string, string> = {
  SendStopped: 'Sending is paused right now. Nothing was sent.', NotConfigured: 'Email is not set up on this server. Nothing was sent.',
  InFlight: 'An earlier try is still marked as sending, so nothing new went out. Ask for the send record to be checked before you try again.',
  StyleViolationError: 'The email did not pass the style check. Nothing was sent. Edit the draft and try again.',
  Interrupted: 'An earlier send was interrupted before it finished. Try sending again; it will not send twice.',
};
export const SEND_FAILED_DEFAULT = 'The email did not go out. Nothing was sent. Try again.';
const sendFailedText = (r: Review): string => SEND_FAILED[r.send_error ?? ''] ?? SEND_FAILED_DEFAULT;
export const sentAt = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
type Phase = 'waiting' | 'failed' | 'stalled' | 'ready';
type Note = { kind: 'ok' | 'warn' | 'error'; text: string } | null;

export default function ConnectReview({ contactId }: { contactId: string }): React.ReactElement {
  const [phase, setPhase] = useState<Phase>('waiting');
  const [prep, setPrep] = useState<PrepareState | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [stale, setStale] = useState(false);
  const polls = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const show = (r: Review) => { setReview(r); setSubject(r.draft.subject); setBody(r.draft.body); setStale(false); };
  const load = useCallback(async () => { const { review: r } = await getReview(contactId); show(r); setPhase('ready'); }, [contactId]);

  const poll = useCallback(async (): Promise<void> => {
    try {
      const { prepare } = await getPrepareState(contactId);
      if (!alive.current) return;
      setPrep(prepare); setNote(null);
      if (prepare.status === 'prepare_failed') { setPhase('failed'); return; }
      if (prepare.status !== 'preparing') { await load(); return; }
    } catch (e) {
      if (!alive.current) return;
      // Said on screen, then retried on the next tick; the cap below still ends it.
      setNote({ kind: 'warn', text: 'The connection dropped. Still checking.' });
    }
    polls.current += 1;
    if (polls.current >= MAX_POLLS) { setPhase('stalled'); return; }
    timer.current = setTimeout(() => { void poll(); }, POLL_MS);
  }, [contactId, load]);

  // Closing the screen stops the checks: the timer is cleared, and a check already in flight schedules no other.
  useEffect(() => {
    alive.current = true;
    void poll();
    return () => { alive.current = false; if (timer.current) clearTimeout(timer.current); };
  }, [poll]);

  const restart = async (): Promise<void> => {
    setBusy(true); setNote(null);
    try { await prepareContact(contactId); polls.current = 0; setPhase('waiting'); void poll(); } catch (e) { setNote({ kind: 'error', text: 'Retry could not start. Try again.' }); }
    finally { setBusy(false); }
  };

  const refused = (e: unknown, fallback: string) => {
    const ec = errorClassOf(e);
    if (ec === 'Stale' || ec === 'RecipientChanged') setStale(true);
    if (ec === 'Sent' || ec === 'Sending') void load().catch(() => undefined);
    setNote({ kind: ec === 'DraftProblems' ? 'warn' : 'error', text: (ec && REFUSED[ec]) || fallback });
  };
  const dirty = !!review && (subject !== review.draft.subject || body !== review.draft.body);
  const persist = async (): Promise<Review | null> => {
    if (!review) return null;
    if (!dirty) return review;
    const r = (await saveDraft(contactId, review.revision, { subject, body })).review;
    show(r);
    return r;
  };

  const saveForLater = async (): Promise<void> => {
    setBusy(true); setNote(null);
    try {
      const r = await persist();
      setNote(r && r.problems.length ? { kind: 'warn', text: 'Saved. Fix the draft before approving. Nothing was sent.' } : { kind: 'ok', text: 'Saved for later. Nothing was sent.' });
    } catch (e) { refused(e, 'That did not save. Try again; nothing was sent.'); } finally { setBusy(false); }
  };

  const approve = async (): Promise<void> => {
    setBusy(true); setNote(null);
    try {
      const r = await persist();
      if (!r) return;
      if (r.problems.length) { setNote({ kind: 'warn', text: REFUSED.DraftProblems }); return; }
      const out = await approveAndSend(contactId, r.revision, review?.contact.email ?? null);
      show(out.review);
      setNote(out.outcome === 'sent'
        ? { kind: 'ok', text: `Sent to ${out.review.contact.email ?? 'them'}. A copy is in your inbox.` }
        : { kind: 'error', text: sendFailedText(out.review) });
    } catch (e) { refused(e, 'That did not go through. Try again; nothing was sent.'); } finally { setBusy(false); }
  };

  if (phase !== 'ready' || !review) {
    return (
      <section className="sc-panel" aria-labelledby="scr-prog">
        <h2 id="scr-prog">Preparing their experience</h2>
        <ul className="scr-progress" aria-busy={phase === 'waiting'}>
          {PROGRESS.map((p) => <li key={p}><i className={phase === 'waiting' ? 'ri-loader-4-line' : 'ri-subtract-line'} aria-hidden="true" />{p}</li>)}
        </ul>
        {phase === 'waiting' && <p className="sc-hint" role="status">{prep && prep.attempts > 1 ? `Working on it, try ${prep.attempts} of ${prep.max_attempts}.` : 'Working on it. You review it before anything is sent.'}</p>}
        {phase === 'failed' && (
          <>
            <p className="sc-error" role="alert">This did not finish: {FAILURE[prep?.error_class ?? ''] ?? 'something went wrong'}. Nothing was sent.</p>
            <button type="button" className="sc-primary" disabled={busy} onClick={() => { void restart(); }}><i className="ri-refresh-line" aria-hidden="true" /> Retry</button>
          </>
        )}
        {phase === 'stalled' && (
          <>
            <p className="sc-warn" role="status">This is taking longer than usual. Nothing was sent.</p>
            <button type="button" className="sc-ghost" onClick={() => { polls.current = 0; setPhase('waiting'); void poll(); }}>Check again</button>
          </>
        )}
        {note && <p className={`sc-${note.kind}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
      </section>
    );
  }

  const first = review.contact.first_name ?? 'them';
  const sent = review.sent_at != null;
  const locked = busy || sent || review.sending;
  return (
    <div className="scr-review">
      <ul className="scr-progress scr-done" aria-label="Prepared">
        {PROGRESS.map((p) => <li key={p}><i className="ri-check-line" aria-hidden="true" />{p}</li>)}
      </ul>
      <div className="scr-ready"><h2>Ready to connect</h2><p>{[review.contact.name, review.contact.company].filter(Boolean).join(', ')}</p></div>
      <KnownSection statements={review.statements} website={review.website} reason={review.research_reason} />
      <FitSection fit={review.fit} />
      <IncludesSection includes={review.includes} />
      <section className="sc-panel" aria-labelledby="scr-mail">
        <h2 id="scr-mail">Your follow-up</h2>
        <p className="scr-to">To: {review.contact.email ?? 'No email on file'}</p>
        <label className="sc-field">Subject<input value={subject} maxLength={200} readOnly={sent} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="sc-field">Message<textarea className="scr-body" aria-label="Follow-up email" value={body} rows={12} maxLength={5000} readOnly={sent} onChange={(e) => setBody(e.target.value)} /></label>
        <p className="sc-hint">Your signature is added once when it is sent.</p>
        {review.problems.length > 0 && (
          <div className="sc-warn" role="status"><b>Before you approve:</b><ul>{review.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
        )}
        {review.approved && !dirty && !sent && <p className="sc-ok" role="status"><i className="ri-shield-check-line" aria-hidden="true" /> Approved</p>}
        {review.expired && <p className="sc-warn" role="status">{REFUSED.Expired}</p>}
      </section>
      <button type="button" className="sc-ghost" aria-expanded={preview} onClick={() => setPreview((v) => !v)}>
        <i className="ri-eye-line" aria-hidden="true" /> {preview ? 'Hide their card' : 'Preview their card'}</button>
      {preview && <RecipientCardView card={review.card} preview />}
      {sent ? (
        <p className="sc-ok scr-sent" role="status"><i className="ri-mail-check-line" aria-hidden="true" /> Sent to {review.contact.email} on {sentAt(review.sent_at!)}. A copy went to your inbox.</p>
      ) : (
        <>
          <div className="sc-row">
            <button type="button" className="sc-primary" disabled={locked || review.expired} onClick={() => { void approve(); }}>{review.send_error ? 'Try sending again' : 'Approve and send'}</button>
            <button type="button" className="sc-ghost" disabled={locked} onClick={() => { void saveForLater(); }}>Save for later</button>
          </div>
          <p className="sc-hint">Approve and send emails {first} right away, from your address, with a copy to you. It goes out once.</p>
          {review.sending && (
            <p className="sc-warn" role="status">{REFUSED.Sending} <button type="button" className="sc-ghost" onClick={() => { void load(); }}>Check again</button></p>
          )}
          {!note && review.send_error && <p className="sc-error" role="alert">{sendFailedText(review)}</p>}
        </>
      )}
      {note && <p className={`sc-${note.kind}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
      {stale && <button type="button" className="sc-ghost" onClick={() => { void load(); }}>Reload the draft</button>}
      {!sent && <p className="scr-safety"><i className="ri-lock-line" aria-hidden="true" /> Nothing reaches {first} until you approve it.</p>}
    </div>
  );
}
