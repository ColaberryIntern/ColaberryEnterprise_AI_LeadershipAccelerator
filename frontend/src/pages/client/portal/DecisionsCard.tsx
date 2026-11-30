import React, { useCallback, useEffect, useState } from 'react';
import { card, h2, muted, pillBtn } from '../../portal/company/companyUi';
import { getDecisions, answerDecision, type ClientDecisionScreen } from '../../../services/clientDecisionApi';
import { fmtAgo } from './clientPortalFormat';

/**
 * EP2.4 Decisions waiting on you, and the decision log: rule changes used to be agreed by "yes or no" email. One click
 * records the answer, who gave it and when. The first answer stands: if a colleague answered a moment earlier, the card
 * says so (the message stays even when nothing is left waiting) and the log shows their answer.
 */
const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-4)' };
const outline: React.CSSProperties = { ...pillBtn, background: 'transparent', color: 'var(--brand-accent)', border: 'var(--border-1) solid var(--brand-accent)' };
const errorText = (e: unknown) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'That did not go through. Please try again.';

export default function DecisionsCard(): React.ReactElement | null {
  const [data, setData] = useState<ClientDecisionScreen | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const load = useCallback(() => { getDecisions().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <p role="alert" style={muted} data-testid="decisions-error">We could not load your decisions just now. Please refresh in a minute.</p>;
  // Nothing to show renders nothing, unless there is a message: a refused answer must always be explained.
  if (!data || (data.waiting.length === 0 && data.log.length === 0 && !note)) return null;
  const answer = async (id: string, a: 'yes' | 'no') => {
    setBusy(id); setNote('');
    // Success or a 409 (someone answered first): either way, reload so the record on screen is the one that stands.
    try { await answerDecision(id, a); } catch (err) { setNote(errorText(err)); } finally { setBusy(null); load(); }
  };
  return (
    <section style={card} data-testid="client-decisions">
      {data.waiting.length ? (
        <>
          <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Decisions waiting on you</h2>
          <ul style={list}>{data.waiting.map((d) => (
            <li key={d.id} data-testid="decision-waiting" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ minWidth: 0, flex: '1 1 240px' }}><b>{d.question}</b>{d.context ? <span style={{ ...muted, display: 'block' }}>{d.context}</span> : null}</span>
              {data.canAnswer ? (
                <span style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <button type="button" style={{ ...pillBtn, minHeight: 44 }} disabled={busy === d.id} onClick={() => answer(d.id, 'yes')} aria-label={`Yes: ${d.question}`}>Yes</button>
                  <button type="button" style={{ ...outline, minHeight: 44 }} disabled={busy === d.id} onClick={() => answer(d.id, 'no')} aria-label={`No: ${d.question}`}>No</button>
                </span>
              ) : null}
            </li>
          ))}</ul>
          {!data.canAnswer ? <p style={{ ...muted, marginTop: 'var(--space-3)' }}>A contributor or admin on your team answers these.</p> : null}
        </>
      ) : null}
      {/* At card level (EP2.4 verifier): after a 409 the reload often empties "waiting", and the message must survive it,
          so the person who clicked learns a colleague answered first and sees that answer in the log below. */}
      {note ? <p role="alert" data-testid="decision-note" style={{ ...muted, fontWeight: 600, margin: data.waiting.length ? 'var(--space-3) 0 0' : '0 0 var(--space-3)' }}>{note}</p> : null}
      {data.log.length ? (
        <>
          <h2 style={{ ...h2, margin: data.waiting.length ? 'var(--space-5) 0 var(--space-3)' : '0 0 var(--space-3)' }}>Decision log</h2>
          <ul style={{ ...list, gap: 'var(--space-2)' }}>{data.log.map((d) => (
            <li key={d.id} data-testid="decision-logged" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', justifyContent: 'space-between' }}>
              <span style={{ minWidth: 0 }}>{d.question} <b>{d.answer === 'yes' ? 'Yes' : 'No'}</b></span>
              <span style={muted}>{d.answeredBy}{d.answeredAt ? ` · ${fmtAgo(d.answeredAt)}` : ''}</span>
            </li>
          ))}</ul>
        </>
      ) : null}
    </section>
  );
}
