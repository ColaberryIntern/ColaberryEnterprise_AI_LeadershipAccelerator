import React, { useCallback, useEffect, useState } from 'react';
import { card, h2, muted, pillBtn } from '../../portal/company/companyUi';
import { getClientMeetings, type ClientMeeting, type PortalRole } from '../../../services/clientPortalApi';
import { fmtDay, fmtInstant } from './clientPortalFormat';
import SlotPicker from './SlotPicker';

/**
 * EP1.6 Meetings: book or move a meeting without the email back-and-forth, and one recap per meeting
 * (recording, decisions, actions with owners). Viewers see meetings and recaps; contributors and admins book.
 */
const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-4)' };
const linkBtn: React.CSSProperties = { ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 };
const lineBtn: React.CSSProperties = { ...linkBtn, background: 'transparent', color: 'var(--text-link)', border: 'var(--border-1) solid var(--border-default)', cursor: 'pointer' };

function Recap({ m }: { m: ClientMeeting }): React.ReactElement {
  if (!m.recap) return <p style={muted}>The recap will appear here once your Colaberry team publishes it.</p>;
  const r = m.recap;
  return (
    <div data-testid="recap" style={{ display: 'grid', gap: 'var(--space-2)' }}>
      {r.summary ? <p style={{ margin: 0 }}>{r.summary}</p> : null}
      {r.decisions.length ? <div><b>Decisions</b><ul style={{ margin: 'var(--space-1) 0 0' }}>{r.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul></div> : null}
      {r.actions.length ? <div><b>Actions</b><ul style={{ margin: 'var(--space-1) 0 0' }}>{r.actions.map((a, i) => {
        const who = [a.owner, a.dueOn ? `by ${fmtDay(a.dueOn)}` : null].filter(Boolean).join(', ');
        return <li key={i}>{a.text}{who ? ` (${who})` : ''}</li>;
      })}</ul></div> : null}
      {r.recordingUrl ? <a href={r.recordingUrl} target="_blank" rel="noopener noreferrer">Watch the recording</a> : null}
    </div>
  );
}

function Upcoming({ items, canBook, reload }: { items: ClientMeeting[]; canBook: boolean; reload: () => void }): React.ReactElement {
  const [moving, setMoving] = useState<string | null>(null);
  const done = () => { setMoving(null); reload(); };
  return (
    <section style={card} data-testid="card-upcoming" aria-labelledby="up-h">
      <h2 id="up-h" style={{ ...h2, marginBottom: 'var(--space-4)' }}>Upcoming</h2>
      {items.length === 0 ? <p style={muted}>No meeting booked.</p> : (
        <ul style={list}>
          {items.map((m) => (
            <li key={m.id} data-testid="upcoming-item">
              <div style={{ fontWeight: 700, color: 'var(--text-strong)' }}>{fmtInstant(m.startsAt)}</div>
              <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', marginTop: 'var(--space-2)' }}>
                {m.link ? <a href={m.link} target="_blank" rel="noopener noreferrer" style={linkBtn}>Join</a> : null}
                {canBook && moving !== m.id ? <button type="button" style={lineBtn} onClick={() => setMoving(m.id)}>Reschedule</button> : null}
              </div>
              {moving === m.id ? <SlotPicker moveFromId={m.id} onDone={done} onCancel={() => setMoving(null)} /> : null}
            </li>
          ))}
        </ul>
      )}
      {canBook && moving === null ? <div style={{ marginTop: 'var(--space-4)' }}><button type="button" style={{ ...pillBtn, minHeight: 44 }} onClick={() => setMoving('new')}>Book a meeting</button></div> : null}
      {moving === 'new' ? <SlotPicker onDone={done} onCancel={() => setMoving(null)} /> : null}
    </section>
  );
}

export default function MeetingsScreen({ role }: { role?: PortalRole }): React.ReactElement {
  const [data, setData] = useState<{ upcoming: ClientMeeting[]; past: ClientMeeting[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { getClientMeetings().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <p role="alert" style={muted} data-testid="meetings-error">We could not load your meetings just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  return (
    <div data-testid="client-meetings" style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <Upcoming items={data.upcoming} canBook={role === 'admin' || role === 'contributor'} reload={load} />
      <section style={card} data-testid="card-past" aria-labelledby="past-h">
        <h2 id="past-h" style={{ ...h2, marginBottom: 'var(--space-4)' }}>Past meetings and recaps</h2>
        {data.past.length === 0 ? <p style={muted}>No past meetings yet.</p> : (
          <ul style={list}>{data.past.map((m) => <li key={m.id} data-testid="past-item"><div style={{ fontWeight: 700, color: 'var(--text-strong)', marginBottom: 'var(--space-2)' }}>{fmtInstant(m.startsAt)}</div><Recap m={m} /></li>)}</ul>
        )}
      </section>
    </div>
  );
}
