import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP2.5 staff side of Feedback and issues: every report from the client with its notes, the status (the client sees a
 * change at once), and a note that is INTERNAL unless "Client sees it" is ticked. Notes are keyed: a double click adds
 * one; a failed send keeps the text and its key, and success clears both.
 */
interface Issue {
  id: string; number: number; title: string; detail: string | null; severity: string; status: string; reportedBy: string | null;
  notes: Array<{ id: string; body: string; clientVisible: boolean; author: string }>;
}
const STATUSES = [['new', 'Received'], ['planned', 'Planned'], ['in_progress', 'In progress'], ['fixed', 'Fixed'], ['wont_fix', 'Not changing']] as const;
const newKey = () => `in-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function IssueRow({ i, base, reload, fail }: { i: Issue; base: string; reload: () => Promise<void>; fail: (e: unknown) => void }): React.ReactElement {
  const [body, setBody] = useState('');
  const [visible, setVisible] = useState(false);
  const [key, setKey] = useState(newKey);
  const add = async () => {
    try { await api.post(`${base}/${i.id}/notes`, { body: body.trim(), clientVisible: visible, clientKey: key }); setBody(''); setVisible(false); setKey(newKey()); await reload(); } catch (e) { fail(e); }
  };
  return (
    <li className="mb-3" data-testid="staff-issue">
      <div className="d-flex flex-wrap gap-2 align-items-center">
        <span className="text-muted small">#{i.number}</span><span className="fw-semibold">{i.title}</span>
        <StatusBadge label={i.severity} tone={i.severity === 'high' ? 'danger' : i.severity === 'medium' ? 'warning' : 'neutral'} />
        <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label={`Status of #${i.number}`} value={i.status}
          onChange={(e) => api.patch(`${base}/${i.id}`, { status: e.target.value }).then(reload).catch(fail)}>
          {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {i.detail ? <div className="small text-muted">{i.detail}</div> : null}
      {i.notes.map((n) => <div key={n.id} className="small ms-3">{n.author}: {n.body} <StatusBadge label={n.clientVisible ? 'Client sees it' : 'Internal'} tone={n.clientVisible ? 'success' : 'neutral'} /></div>)}
      <div className="d-flex flex-wrap gap-2 align-items-center ms-3 mt-1">
        <input className="form-control form-control-sm" style={{ maxWidth: 420 }} aria-label={`Note on #${i.number}`} placeholder="Note" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
        <div className="form-check mb-0"><input id={`iv-${i.id}`} className="form-check-input" type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /><label className="form-check-label small" htmlFor={`iv-${i.id}`}>Client sees it</label></div>
        <button type="button" className="btn btn-outline-primary btn-sm" disabled={!body.trim()} onClick={add}>Add note</button>
      </div>
    </li>
  );
}

export default function StaffIssuesPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/issues`;
  const [rows, setRows] = useState<Issue[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as { issues?: unknown } | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (!Array.isArray(d?.issues)) { setError('The issues could not be loaded.'); return; }
      setError('');
      setRows(d!.issues as Issue[]);
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  return (
    <SectionCard title="Feedback and issues" icon="inbox-archive-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {rows && rows.length === 0 ? <p className="small text-muted mb-0">No reports from this client yet.</p> : null}
      <ul className="list-unstyled mb-0">{(rows || []).map((i) => <IssueRow key={i.id} i={i} base={base} reload={load} fail={(e) => setError(errorOf(e))} />)}</ul>
    </SectionCard>
  );
}
