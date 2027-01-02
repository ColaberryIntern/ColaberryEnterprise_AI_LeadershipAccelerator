import React, { useRef, useState } from 'react';
import {
  errorText, fetchSummary, MAX_MESSAGE_CHARS, sendMessage, shareLead,
  type DemoSummary, type HistoryItem, type SiteStatus,
} from '../../services/solutionPackApi';

/**
 * The live demo (SP1.2): a chat with the pack's front desk, capped at turns_max turns, then the ready-to-quote summary
 * on screen and an optional "send me this" form (email only, consent required). Nothing is emailed in Release 1.
 */
const SITE_NOTE: Record<SiteStatus, string | null> = {
  read: 'The demo read your website and will use it for facts about your agency.',
  cached: 'The demo is using your website, read earlier today.',
  failed: 'We could not read that website, so the demo uses only what you typed above.',
  skipped: 'Website reading is paused for today, so the demo uses only what you typed above.',
  none: null,
};

export interface DemoChatProps { slug: string; sessionId: string; turnsMax: number; siteStatus: SiteStatus; agency: string }

export default function DemoChat({ slug, sessionId, turnsMax, siteStatus, agency }: DemoChatProps) {
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnsLeft, setTurnsLeft] = useState(turnsMax);
  const [ended, setEnded] = useState(false);
  const [summary, setSummary] = useState<DemoSummary | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const message = draft.trim();
    if (!message || sending || ended) return;
    setSending(true);
    setError(null);
    try {
      const r = await sendMessage(slug, sessionId, history, message);
      setHistory((h) => [...h, { role: 'visitor', text: message }, { role: 'desk', text: r.reply }]);
      setDraft('');
      setTurnsLeft(r.turns_left);
      setEnded(r.ended);
    } catch (err) {
      setError(errorText(err, 'The demo did not answer. Try again in a moment.'));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const showSummary = async () => {
    setSummaryBusy(true);
    setError(null);
    try { setSummary(await fetchSummary(slug, sessionId, history)); } catch (err) { setError(errorText(err, 'The summary did not come through. Try again.')); }
    finally { setSummaryBusy(false); }
  };

  const note = SITE_NOTE[siteStatus];
  return (
    <section className="sp-chat" aria-label="Live demo">
      {note && <p className="sp-site-note">{note}</p>}
      <ol className="sp-log" aria-live="polite">
        {history.length === 0 && <li className="sp-hint">Type what a caller would say, for example: "Hi, I need a quote on my car."</li>}
        {history.map((h, i) => (
          <li key={i} className={`sp-msg ${h.role}`}><span className="sp-who">{h.role === 'visitor' ? 'Caller' : 'Front desk'}</span>{h.text}</li>
        ))}
      </ol>
      {!ended ? (
        <form className="sp-send" onSubmit={send}>
          <label htmlFor="sp-message" className="visually-hidden">Your message</label>
          <textarea id="sp-message" ref={inputRef} className="form-control" rows={2} maxLength={MAX_MESSAGE_CHARS} value={draft}
            onChange={(e) => setDraft(e.target.value)} placeholder="Type as the caller" disabled={sending} />
          <button type="submit" className="btn btn-primary" disabled={sending || !draft.trim()}>{sending ? 'Sending...' : 'Send'}</button>
          <small className="sp-note">{turnsLeft} of {turnsMax} messages left</small>
        </form>
      ) : <p className="sp-note">That is the end of this demo.</p>}
      {error && <p className="sp-problem" role="alert">{error}</p>}
      {history.length > 0 && !summary && (
        <button type="button" className="btn btn-outline-primary sp-summary-btn" onClick={showSummary} disabled={summaryBusy}>
          {summaryBusy ? 'Writing the summary...' : 'Show my summary'}
        </button>
      )}
      {summary && <SummaryPanel summary={summary} />}
      {history.length > 0 && <ShareForm slug={slug} sessionId={sessionId} agency={agency} />}
    </section>
  );
}

export function SummaryPanel({ summary }: { summary: DemoSummary }) {
  return (
    <div className="sp-summary" aria-label="Ready-to-quote summary">
      <h3>{summary.subject}</h3>
      {summary.urgent && <p className="sp-urgent">Flagged urgent</p>}
      <dl>
        {summary.rows.map((r) => (
          <React.Fragment key={`${r.group}-${r.key}`}><dt>{r.label}</dt><dd>{r.value ?? <span className="sp-missing">not collected</span>}</dd></React.Fragment>
        ))}
        <dt>Callback</dt><dd>{summary.callback ?? <span className="sp-missing">not booked</span>}</dd>
        {summary.notes && <><dt>Notes</dt><dd>{summary.notes}</dd></>}
      </dl>
      <p className="sp-note">{summary.complete ? 'Everything needed for a quote was collected.' : `Still needed: ${summary.missing_required.join(', ')}.`}</p>
    </div>
  );
}

function ShareForm({ slug, sessionId, agency }: { slug: string; sessionId: string; agency: string }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (state === 'done') return <p className="sp-done" role="status">Thanks. We will be in touch about setting this up for {agency || 'your agency'}.</p>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !consent) { setError('Add your name and email, and tick the line below.'); return; }
    setState('busy');
    setError(null);
    try { await shareLead(slug, sessionId, { name: name.trim(), email: email.trim(), consent: true, business_name: agency || undefined }); setState('done'); }
    catch (err) { setError(errorText(err)); setState('idle'); }
  };
  return (
    <form className="sp-share" onSubmit={submit} noValidate>
      <h3>Want this on your own line?</h3>
      <div className="sp-field"><label className="sp-label" htmlFor="sp-share-name">Your name</label>
        <input id="sp-share-name" className="form-control" maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="sp-field"><label className="sp-label" htmlFor="sp-share-email">Email</label>
        <input id="sp-share-email" className="form-control" type="email" maxLength={255} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <label className="sp-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> It is fine to contact me about this.</label>
      {error && <p className="sp-problem" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={state === 'busy'}>{state === 'busy' ? 'Sending...' : 'Send me the details'}</button>
    </form>
  );
}
