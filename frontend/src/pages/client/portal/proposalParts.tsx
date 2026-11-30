import React, { useState } from 'react';
import { card, h2, muted, pillBtn, inputStyle } from '../../portal/company/companyUi';
import { askAboutSection, acceptProposal, type ClientProposalView } from '../../../services/clientProposalApi';
import { fmtInstant } from './clientPortalFormat';

/** EP2.2 pieces of the Proposal room: the questions on each section with our replies, the ask form, and acceptance. */
const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-4)' };
const reply: React.CSSProperties = { margin: 'var(--space-2) 0 0 var(--space-4)', paddingLeft: 'var(--space-3)', borderLeft: 'var(--border-2, 2px) solid var(--border-subtle)' };
const errorText = (e: unknown) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'That did not go through. Please try again.';
const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;
const newKey = () => `pq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Questions from every published version; one asked on an earlier version says which. */
export function Threads({ p }: { p: ClientProposalView }): React.ReactElement {
  if (p.comments.length === 0) return <p style={muted}>No questions yet.</p>;
  return (
    <ul style={list} data-testid="proposal-threads">{p.comments.map((t) => (
      <li key={t.id} data-testid="proposal-thread">
        <div><b>{t.author}</b> <span style={muted}>on</span> <i>{t.section}</i>{t.version !== undefined && t.version !== p.version ? <span style={muted}> (v{t.version})</span> : null}: {t.body}</div>
        {t.replies.map((r) => <div key={r.id} style={{ ...reply, ...muted }}><b>{r.author}</b>{r.byClient ? '' : ' replied'}: {r.body}</div>)}
      </li>
    ))}</ul>
  );
}

export function AskForm({ p, onDone }: { p: ClientProposalView; onDone: () => void }): React.ReactElement {
  const [section, setSection] = useState(p.sections[0] ?? '');
  const [body, setBody] = useState('');
  const [key, setKey] = useState(newKey);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() || !section) return;
    setBusy(true); setNote('');
    try { await askAboutSection(p.id, section, body.trim(), key); setBody(''); setKey(newKey()); onDone(); } catch (err) {
      setNote(errorText(err));
      // 400 / 404: the section or version is gone (staff published a new version or withdrew this one while the client
      // typed). Reload. If the version changed, this form remounts fresh for it (the message and typed text go with it);
      // if not, the message stays.
      if (statusOf(err) === 400 || statusOf(err) === 404) onDone();
    } finally { setBusy(false); }
  };
  // minmax(0, 1fr): a long section name in the select never pushes a phone screen sideways (390 px check).
  return (
    <form onSubmit={send} data-testid="ask-form" style={{ display: 'grid', gap: 'var(--space-2)', marginTop: 'var(--space-4)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <select style={{ ...inputStyle, width: '100%', minWidth: 0 }} aria-label="Section you are asking about" value={section} onChange={(e) => setSection(e.target.value)}>
        {p.sections.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <textarea style={{ ...inputStyle, minHeight: 72, width: '100%', boxSizing: 'border-box' }} aria-label="Your question" placeholder="Ask about this section" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
      <div><button type="submit" style={{ ...pillBtn, minHeight: 44 }} disabled={busy || !body.trim()}>{busy ? 'Sending...' : 'Ask about this section'}</button></div>
      {note ? <p role="alert" style={muted}>{note}</p> : null}
    </form>
  );
}

export function Acceptance({ p, canAccept, company, onDone }: { p: ClientProposalView; canAccept: boolean; company: string | null; onDone: () => void }): React.ReactElement | null {
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [agree, setAgree] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (p.acceptance) {
    return (
      <section style={{ ...card, borderLeft: '6px solid var(--green-600, #2F8F4E)' }} data-testid="proposal-accepted">
        <h2 style={h2}>Accepted</h2>
        <p style={muted}>Version {p.version} accepted by {p.acceptance.signerName}, {p.acceptance.signerTitle}, on {fmtInstant(p.acceptance.acceptedAt)}.</p>
      </section>
    );
  }
  if (!canAccept) return <p style={muted} data-testid="accept-note">An admin on your team accepts the proposal here when you are ready.</p>;
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !title.trim() || !agree) return;
    setBusy(true); setNote('');
    try { await acceptProposal(p.id, name.trim(), title.trim(), p.version); onDone(); } catch (err) {
      setNote(errorText(err));
      // 409: a newer version was published (or this one changed). Load it, and make them tick again for the new version,
      // instead of leaving the old version on screen so every retry fails the same way (EP2.2 verifier).
      if (statusOf(err) === 409) { setAgree(false); onDone(); }
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={send} style={card} data-testid="accept-form">
      <h2 style={{ ...h2, marginBottom: 'var(--space-3)' }}>Accept version {p.version}</h2>
      <div style={{ display: 'grid', gap: 'var(--space-2)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <input style={inputStyle} aria-label="Your full name" placeholder="Your full name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <input style={inputStyle} aria-label="Your title" placeholder="Your title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        <label style={{ ...muted, display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-start' }}>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 4 }} />
          <span>I accept version {p.version} of this proposal on behalf of {company || 'my company'}.</span>
        </label>
        <div><button type="submit" style={{ ...pillBtn, minHeight: 44 }} disabled={busy || !name.trim() || !title.trim() || !agree}>{busy ? 'Recording...' : 'Accept proposal'}</button></div>
        {note ? <p role="alert" style={muted}>{note}</p> : null}
      </div>
    </form>
  );
}
