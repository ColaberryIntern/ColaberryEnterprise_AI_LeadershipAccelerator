import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP2.2 staff side of the Proposal room: add a version (sections the client can ask about, documents picked from the
 * files shared with this client), publish it (its documents are shared too), answer the client's questions, and keep
 * INTERNAL notes (pricing, negotiation) that are stored apart from everything the client can read.
 */
interface Thread { id: string; section: string; body: string; author: string; replies: Array<{ id: string; body: string; author: string }> }
interface Proposal {
  id: string; version: number; title: string; sections: string[]; documents: Array<{ fileId: string; label: string }>; clientVisible: boolean;
  comments: Thread[]; acceptance: { signerName: string; signerTitle: string; version: number; acceptedAt: string } | null; notes: Array<{ id: string; body: string; author: string }>;
}
interface Overview { proposals: Proposal[]; files: Array<{ id: string; name: string }> }
/** Run a write, then reload; `onOk` runs only after the write succeeded (so typed text is never lost on a failure). */
type Run = (fn: () => Promise<unknown>, onOk?: () => void) => void;
const newKey = () => `pv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function NewVersion({ o, base, run }: { o: Overview; base: string; run: Run }): React.ReactElement {
  const [title, setTitle] = useState(o.proposals[0]?.title ?? '');
  const [sections, setSections] = useState((o.proposals[0]?.sections ?? ['Scope', 'Timeline', 'Price and payment']).join('\n'));
  const [docs, setDocs] = useState<string[]>([]);
  const [key] = useState(newKey);
  const list = sections.split('\n').map((s) => s.trim()).filter(Boolean);
  const add = () => run(() => api.post(base, { title: title.trim(), sections: list, documents: docs.map((id) => ({ fileId: id, label: o.files.find((f) => f.id === id)?.name || 'Document' })), clientKey: key }));
  return (
    <div className="border rounded p-2 mb-3" data-testid="staff-new-version">
      <div className="small fw-bold mb-1">New version (starts internal)</div>
      <input className="form-control form-control-sm mb-1" aria-label="Proposal title" placeholder="Title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <textarea className="form-control form-control-sm mb-1" aria-label="Sections, one per line" rows={3} value={sections} onChange={(e) => setSections(e.target.value)} />
      <div className="small text-muted mb-1">Documents (files already shared with this client):</div>
      {o.files.length === 0 ? <div className="small text-muted mb-1">Share a file under Files first.</div> : o.files.map((f) => (
        <div key={f.id} className="form-check small">
          <input id={`pdoc-${f.id}`} className="form-check-input" type="checkbox" checked={docs.includes(f.id)} onChange={(e) => setDocs(e.target.checked ? [...docs, f.id] : docs.filter((d) => d !== f.id))} />
          <label className="form-check-label" htmlFor={`pdoc-${f.id}`}>{f.name}</label>
        </div>
      ))}
      <button type="button" className="btn btn-primary btn-sm mt-1" disabled={!title.trim() || list.length === 0} onClick={add}>Add version</button>
    </div>
  );
}

function Reply({ t, base, pid, run }: { t: Thread; base: string; pid: string; run: Run }): React.ReactElement {
  const [body, setBody] = useState('');
  // One key per reply: a double click or a retry is one reply on the client's screen; a fresh key only after success.
  const [key, setKey] = useState(newKey);
  return (
    <li className="mb-2" data-testid="staff-proposal-thread">
      <div className="small"><b>{t.author}</b> on <i>{t.section}</i>: {t.body}</div>
      {t.replies.map((r) => <div key={r.id} className="small text-muted ms-3">{r.author}: {r.body}</div>)}
      <div className="d-flex gap-2 ms-3 mt-1">
        <input className="form-control form-control-sm" aria-label={`Reply to ${t.author}`} placeholder="Reply (the client sees it)" value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
        <button type="button" className="btn btn-outline-primary btn-sm" disabled={!body.trim()} onClick={() => run(() => api.post(`${base}/${pid}/replies`, { parentId: t.id, body: body.trim(), clientKey: key }), () => { setBody(''); setKey(newKey()); })}>Reply</button>
      </div>
    </li>
  );
}

function Version({ p, base, run }: { p: Proposal; base: string; run: Run }): React.ReactElement {
  const [note, setNote] = useState('');
  const [noteKey, setNoteKey] = useState(newKey);
  return (
    <div className="mb-3" data-testid="staff-proposal">
      <div className="d-flex flex-wrap gap-2 align-items-center mb-1">
        <span className="fw-semibold">v{p.version} · {p.title}</span>
        <StatusBadge label={p.clientVisible ? 'Client sees it' : 'Internal'} tone={p.clientVisible ? 'success' : 'neutral'} />
        {p.acceptance ? <StatusBadge label={`Accepted by ${p.acceptance.signerName}, ${p.acceptance.signerTitle}`} tone="success" /> : null}
        <div className="form-check mb-0">
          <input id={`pv-${p.id}`} className="form-check-input" type="checkbox" checked={p.clientVisible} disabled={Boolean(p.acceptance)} onChange={(e) => run(() => api.patch(`${base}/${p.id}`, { clientVisible: e.target.checked }))} />
          <label className="form-check-label small" htmlFor={`pv-${p.id}`}>Client sees it</label>
        </div>
      </div>
      <div className="small text-muted mb-1">Sections: {p.sections.join(', ')}{p.documents.length ? ` · Documents: ${p.documents.map((d) => d.label).join(', ')}` : ''}</div>
      <ul className="list-unstyled mb-1">{p.comments.map((t) => <Reply key={t.id} t={t} base={base} pid={p.id} run={run} />)}</ul>
      <div className="bg-light border rounded p-2" data-testid="staff-proposal-notes">
        <div className="small fw-bold">Internal notes (never shown to the client)</div>
        {p.notes.map((n) => <div key={n.id} className="small">{n.author}: {n.body}</div>)}
        <div className="d-flex gap-2 mt-1">
          <input className="form-control form-control-sm" aria-label="Internal note" placeholder="Pricing, negotiation, anything internal" value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!note.trim()} onClick={() => run(() => api.post(`${base}/${p.id}/notes`, { body: note.trim(), clientKey: noteKey }), () => { setNote(''); setNoteKey(newKey()); })}>Add note</button>
        </div>
      </div>
    </div>
  );
}

export default function StaffProposalsPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/proposals`;
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as Partial<Overview> | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (!Array.isArray(d?.proposals) || !Array.isArray(d?.files)) { setError('The proposal could not be loaded.'); return; }
      setO(d as Overview);
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const run: Run = (fn, onOk) => { setError(''); fn().then(() => { onOk?.(); return load(); }).catch((e) => setError(errorOf(e))); };
  return (
    <SectionCard title="Proposal room" icon="file-paper-2-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {o ? <NewVersion key={o.proposals.length} o={o} base={base} run={run} /> : null}
      {o?.proposals.map((p) => <Version key={p.id} p={p} base={base} run={run} />)}
    </SectionCard>
  );
}
