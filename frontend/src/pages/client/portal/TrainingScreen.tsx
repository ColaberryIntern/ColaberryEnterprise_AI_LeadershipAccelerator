import React, { useCallback, useEffect, useState } from 'react';
import { card, h2, muted, pillBtn, inputStyle } from '../../portal/company/companyUi';
import { getTraining, inviteToTraining, type ClientTrainingScreen } from '../../../services/clientTrainingApi';

/**
 * EP3.2 AI training for your team: seats in use, who is learning and how far, colleagues waiting for a seat, and the way
 * into the training. A portal admin invites; past the seat count an invite waits for Colaberry's approval (no email yet).
 */
const grid: React.CSSProperties = { display: 'grid', gap: 'var(--space-4)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))' };
const kpi: React.CSSProperties = { fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 'var(--fs-h3)', color: 'var(--text-strong)', margin: 'var(--space-1) 0' };
const bar: React.CSSProperties = { height: 6, borderRadius: 'var(--radius-pill)', background: 'var(--border-subtle)', overflow: 'hidden', marginTop: 'var(--space-2)' };
// overflowWrap: a long email or name must wrap, never push a phone screen sideways (390 px check).
const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)', overflowWrap: 'anywhere', minWidth: 0 };
const errorText = (e: unknown) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'That did not go through. Please try again.';
const newKey = () => `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function InviteForm({ onDone }: { onDone: () => void }): React.ReactElement {
  const [email, setEmail] = useState('');
  const [key, setKey] = useState(newKey);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/\S+@\S+\.\S+/.test(email.trim())) { setNote({ ok: false, text: 'Enter a valid work email.' }); return; }
    setBusy(true); setNote(null);
    try {
      const r = await inviteToTraining(email.trim(), key);
      setNote({ ok: true, text: r.status === 'sent' ? `Invite sent to ${email.trim()}.` : `All seats are in use, so ${email.trim()} is waiting for Colaberry to approve a seat.` });
      setEmail(''); setKey(newKey()); onDone();
    } catch (err) { setNote({ ok: false, text: errorText(err) }); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={send} data-testid="training-invite" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
      <input style={{ ...inputStyle, flex: '1 1 220px', minWidth: 0 }} type="email" aria-label="Colleague's work email" placeholder="colleague@company.com" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
      <button type="submit" style={{ ...pillBtn, minHeight: 44 }} disabled={busy}>{busy ? 'Sending...' : 'Invite to training'}</button>
      {note ? <p role={note.ok ? 'status' : 'alert'} style={{ ...muted, flexBasis: '100%' }}>{note.text}</p> : null}
    </form>
  );
}

export default function TrainingScreen(): React.ReactElement {
  const [data, setData] = useState<ClientTrainingScreen | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { getTraining().then((d) => { setData(d); setFailed(false); }).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (failed && !data) return <p role="alert" style={muted} data-testid="training-error">We could not load your training just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  const pct = data.seats ? Math.min(100, Math.round((data.seatsUsed / data.seats) * 100)) : 0;
  return (
    <div data-testid="client-training" style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <p style={muted}>Your pilot includes Colaberry's AI training. Invite your colleagues and see who is learning and how far they are.</p>
      <div style={grid}>
        <section style={card} data-testid="training-seats"><div style={muted}>Seats in use</div>
          <div style={kpi}>{data.seats ? `${data.seatsUsed} / ${data.seats}` : `${data.seatsUsed}`}</div>
          {data.seats ? <div style={bar} aria-hidden="true"><i style={{ display: 'block', height: '100%', width: `${pct}%`, background: 'var(--brand-accent)' }} /></div> : <div style={muted}>Your Colaberry team sets your seats.</div>}
        </section>
        <section style={card} data-testid="training-go"><h2 style={h2}>Go to the training</h2>
          <p style={{ ...muted, margin: 'var(--space-2) 0 var(--space-3)' }}>Lessons, live classes and projects. Your sign-in works there too.</p>
          <a href={data.trainingUrl} style={{ ...pillBtn, display: 'inline-flex', alignItems: 'center', minHeight: 44, textDecoration: 'none' }}>Open AI training</a>
        </section>
      </div>
      <section style={card} data-testid="training-people">
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Your people</h2>
        {data.learners.length === 0 ? <p style={muted}>Nobody is learning yet.</p> : (
          <ul style={list}>{data.learners.map((l, i) => (
            <li key={`${l.name}-${i}`} data-testid="learner"><b>{l.name}</b><div style={muted}>{l.rung} · readiness {l.readiness}%{l.streak ? ` · ${l.streak} day streak` : ''}</div></li>
          ))}</ul>
        )}
        {data.waiting.length ? (
          <div style={{ marginTop: 'var(--space-4)' }} data-testid="training-waiting">
            <div style={{ ...muted, fontWeight: 700 }}>Waiting for a seat</div>
            <ul style={{ ...list, gap: 'var(--space-1)', marginTop: 'var(--space-1)' }}>{data.waiting.map((w) => <li key={w.id} style={muted}>{w.email}</li>)}</ul>
          </div>
        ) : null}
        {data.canInvite ? <InviteForm onDone={load} /> : null}
      </section>
    </div>
  );
}
