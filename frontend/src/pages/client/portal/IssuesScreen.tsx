import React, { useCallback, useEffect, useRef, useState } from 'react';
import { card, h2, muted, pillBtn, inputStyle } from '../../portal/company/companyUi';
import { getIssues, reportIssue, type ClientIssuesScreen, type IssueSeverity, type IssueStatus } from '../../../services/clientIssueApi';
import { fmtAgo } from './clientPortalFormat';

/**
 * EP2.5 Feedback and issues: report anything and see where it stands. A live-tool walkthrough used to produce a fix list
 * by email, and clients could not see status. Our notes appear here only when we mark them for the client.
 */
const STATUS: Record<IssueStatus, { label: string; bg: string; fg: string }> = {
  new: { label: 'Received', bg: 'var(--blue-50, #EAF2F6)', fg: 'var(--blue-700, #2B6A86)' },
  planned: { label: 'Planned', bg: 'var(--gray-100, #EEF1F4)', fg: 'var(--text-muted)' },
  in_progress: { label: 'In progress', bg: 'var(--blue-50, #EAF2F6)', fg: 'var(--blue-700, #2B6A86)' },
  fixed: { label: 'Fixed', bg: 'var(--green-50, #E9F6EE)', fg: 'var(--green-700, #2F8F4E)' },
  wont_fix: { label: 'Not changing', bg: 'var(--amber-50, #FFF6DF)', fg: 'var(--amber-700, #8A5A00)' },
};
const pill = (s: IssueStatus): React.CSSProperties => ({ fontSize: 'var(--fs-caption, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 'var(--radius-pill)', whiteSpace: 'nowrap', background: STATUS[s]?.bg, color: STATUS[s]?.fg });
const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-4)' };
const errorText = (e: unknown) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'That did not go through. Please try again.';
const newKey = () => `is-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function ReportForm({ onDone }: { onDone: () => void }): React.ReactElement {
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [severity, setSeverity] = useState<IssueSeverity>('medium');
  const [key, setKey] = useState(newKey);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true); setNote(null);
    // A failure keeps the text and the key, so sending again files the same report once.
    try { const r = await reportIssue(title.trim(), detail.trim() || null, severity, key); setNote({ ok: true, text: `Thanks. We logged it as #${r.number}.` }); setTitle(''); setDetail(''); setKey(newKey()); onDone(); } catch (err) { setNote({ ok: false, text: errorText(err) }); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={send} data-testid="report-form" style={{ display: 'grid', gap: 'var(--space-2)', gridTemplateColumns: 'minmax(0, 1fr)', marginBottom: 'var(--space-5)' }}>
      <input style={inputStyle} aria-label="What you saw" placeholder="What you saw, in a few words" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea style={{ ...inputStyle, minHeight: 72, width: '100%', boxSizing: 'border-box' }} aria-label="Details" placeholder="Details (optional): where, what you expected, what happened" maxLength={4000} value={detail} onChange={(e) => setDetail(e.target.value)} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', alignItems: 'center' }}>
        <select style={inputStyle} aria-label="How much it matters" value={severity} onChange={(e) => setSeverity(e.target.value as IssueSeverity)}>
          <option value="low">Minor</option><option value="medium">Gets in the way</option><option value="high">Blocks our work</option>
        </select>
        <button type="submit" style={{ ...pillBtn, minHeight: 44 }} disabled={busy || !title.trim()}>{busy ? 'Sending...' : 'Report an issue'}</button>
      </div>
      {note ? <p role={note.ok ? 'status' : 'alert'} style={muted}>{note.text}</p> : null}
    </form>
  );
}

export default function IssuesScreen(): React.ReactElement {
  const [data, setData] = useState<ClientIssuesScreen | null>(null);
  const [failed, setFailed] = useState(false);
  // Only a failed FIRST load replaces the screen with the error. A failed reload (for example right after a report)
  // keeps the list and the "We logged it as #N" confirmation on screen (EP2.5 verifier).
  const loaded = useRef(false);
  const load = useCallback(() => {
    getIssues().then((d) => { loaded.current = true; setData(d); setFailed(false); }).catch(() => { if (!loaded.current) setFailed(true); });
  }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <p role="alert" style={muted} data-testid="issues-error">We could not load your reports just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  return (
    <div data-testid="client-issues" style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <p style={muted}>Report anything you see, and see where it stands.</p>
      <section style={card}>
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Your reports</h2>
        {data.canReport ? <ReportForm onDone={load} /> : null}
        {data.issues.length === 0 ? <p style={muted} data-testid="issues-empty">Nothing reported yet.</p> : (
          <ul style={list}>{data.issues.map((i) => (
            <li key={i.id} data-testid="issue">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <span style={{ minWidth: 0 }}><span style={muted}>#{i.number}</span> <b>{i.title}</b></span>
                <span style={pill(i.status)}>{STATUS[i.status]?.label ?? i.status}</span>
              </div>
              <div style={muted}>{i.reportedBy}{i.updatedAt ? ` · updated ${fmtAgo(i.updatedAt)}` : ''}</div>
              {i.notes.map((n) => <div key={n.id} style={{ ...muted, marginTop: 'var(--space-1)', paddingLeft: 'var(--space-3)', borderLeft: 'var(--border-2, 2px) solid var(--border-subtle)' }} data-testid="issue-note">Colaberry: {n.body}</div>)}
            </li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
