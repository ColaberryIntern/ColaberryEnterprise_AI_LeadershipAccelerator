import React, { useCallback, useEffect, useState } from 'react';
import { card, h2, muted, pillBtn, inputStyle } from '../../portal/company/companyUi';
import { getClientTeam, inviteColleague, requestAccess, type ClientTeamScreen, type PortalRole } from '../../../services/clientPortalApi';
import { TEAM_ROLE_LABEL, inviteNote } from './clientPortalFormat';

/**
 * EP1.7 Team and access: who is on each side and what each of their people can do, invite a colleague (portal
 * admins), and ask for access to a system (contributors and admins), tracked instead of an email thread.
 * Invites send a sign-in link, never a password.
 */
const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' };
const ROLE_WORD: Record<PortalRole, string> = { admin: 'Admin: everything, and can invite', contributor: 'Contributor: uploads, books, asks for access', viewer: 'Viewer: reads and downloads' };
const ACCESS_WORD: Record<string, string> = { open: 'Asked', in_progress: 'In progress', granted: 'Granted', declined: 'Declined' };
const errorText = (e: unknown) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'That did not go through. Please try again.';
const newKey = () => `ar-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function InviteForm({ onDone }: { onDone: () => void }): React.ReactElement {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'contributor' | 'viewer'>('viewer');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/\S+@\S+\.\S+/.test(email.trim())) { setNote({ ok: false, text: 'Enter a valid work email.' }); return; }
    setBusy(true); setNote(null);
    try { const r = await inviteColleague(email.trim(), role); setNote({ ok: true, text: inviteNote(email.trim(), r) }); setEmail(''); onDone(); } catch (err) { setNote({ ok: false, text: errorText(err) }); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={send} data-testid="invite-form" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', marginTop: 'var(--space-4)' }}>
      <input style={{ ...inputStyle, flex: '1 1 220px', minWidth: 0 }} type="email" aria-label="Colleague's work email" placeholder="colleague@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      <select style={inputStyle} aria-label="Their role" value={role} onChange={(e) => setRole(e.target.value as 'contributor' | 'viewer')}>
        <option value="viewer">Viewer</option><option value="contributor">Contributor</option>
      </select>
      <button type="submit" style={{ ...pillBtn, minHeight: 44 }} disabled={busy}>{busy ? 'Sending...' : 'Invite'}</button>
      {note ? <p role={note.ok ? 'status' : 'alert'} style={{ ...muted, flexBasis: '100%' }}>{note.text}</p> : null}
    </form>
  );
}

function AccessForm({ onDone }: { onDone: () => void }): React.ReactElement {
  const [system, setSystem] = useState('');
  const [detail, setDetail] = useState('');
  const [key, setKey] = useState(newKey);
  const [note, setNote] = useState('');
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!system.trim()) return;
    try { await requestAccess(system.trim(), detail.trim() || null, key); setSystem(''); setDetail(''); setKey(newKey()); setNote(''); onDone(); } catch (err) { setNote(errorText(err)); }
  };
  return (
    <form onSubmit={send} data-testid="access-form" style={{ display: 'grid', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
      <input style={inputStyle} aria-label="System you need access to" placeholder="System (for example Procore)" value={system} maxLength={120} onChange={(e) => setSystem(e.target.value)} />
      <input style={inputStyle} aria-label="What you need" placeholder="What you need (optional)" value={detail} maxLength={2000} onChange={(e) => setDetail(e.target.value)} />
      <div><button type="submit" style={{ ...pillBtn, minHeight: 44 }} disabled={!system.trim()}>Ask for access</button></div>
      {note ? <p role="alert" style={muted}>{note}</p> : null}
    </form>
  );
}

export default function TeamScreen({ role }: { role?: PortalRole }): React.ReactElement {
  const [data, setData] = useState<ClientTeamScreen | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { getClientTeam().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <p role="alert" style={muted} data-testid="team-error">We could not load your team just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  return (
    <div data-testid="client-team" style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <section style={card} data-testid="card-their-team">
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Your people</h2>
        <ul style={list}>{data.theirs.map((p) => (
          <li key={p.enrollmentId} data-testid="person"><b>{p.name}</b>{p.joined ? '' : <span style={muted}> (invited)</span>}<div style={muted}>{ROLE_WORD[p.role]}</div></li>
        ))}</ul>
        {role === 'admin' ? <InviteForm onDone={load} /> : null}
      </section>
      <section style={card} data-testid="card-our-team">
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Your Colaberry team</h2>
        {data.ours.length === 0 ? <p style={muted}>Your team will appear here.</p> : <ul style={list}>{data.ours.map((o) => <li key={`${o.name}-${o.role}`}><b>{o.name}</b><div style={muted}>{TEAM_ROLE_LABEL[o.role] || 'Colaberry team'}</div></li>)}</ul>}
      </section>
      <section style={card} data-testid="card-access">
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Access requests</h2>
        {data.accessRequests.length === 0 ? <p style={muted}>No access requests yet.</p> : <ul style={list}>{data.accessRequests.map((a) => <li key={a.id} data-testid="access-item"><b>{a.system}</b> <span style={muted}>{ACCESS_WORD[a.status] || a.status}</span>{a.detail ? <div style={muted}>{a.detail}</div> : null}</li>)}</ul>}
        {role === 'admin' || role === 'contributor' ? <AccessForm onDone={load} /> : null}
      </section>
    </div>
  );
}
