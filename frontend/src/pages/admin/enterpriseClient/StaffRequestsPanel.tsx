import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP1.5 staff side of "needed from you": ask the client for an item (owner, due date), mark it received,
 * and choose whether they see it. Internal until "Client sees it" is ticked; adding sends a one-time key so
 * a double click makes one request.
 */
export interface StaffRequest { id: string; title: string; detail: string | null; ownerName: string | null; dueOn: string | null; status: string; clientVisible: boolean }

const STATUSES = [['open', 'Needed'], ['submitted', 'Sent by client'], ['accepted', 'Received']] as const;
const newKey = () => `rq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function AddRequest({ onAdd, busy }: { onAdd: (body: Record<string, unknown>) => Promise<boolean>; busy: boolean }): React.ReactElement {
  const [title, setTitle] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [visible, setVisible] = useState(false);
  const [key, setKey] = useState(newKey);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onAdd({ title: title.trim(), ownerName: ownerName.trim() || null, dueOn: dueOn || null, clientVisible: visible, clientKey: key });
    if (ok) { setTitle(''); setOwnerName(''); setDueOn(''); setVisible(false); setKey(newKey()); }
  };
  return (
    <form className="d-flex flex-wrap gap-2 align-items-end mt-3" onSubmit={submit} data-testid="request-add">
      <input className="form-control form-control-sm" style={{ maxWidth: 240 }} placeholder="What we need" aria-label="What we need" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <input className="form-control form-control-sm" style={{ maxWidth: 170 }} placeholder="Their owner (name, team)" aria-label="Their owner" value={ownerName} maxLength={120} onChange={(e) => setOwnerName(e.target.value)} />
      <input className="form-control form-control-sm" style={{ maxWidth: 160 }} type="date" aria-label="Due date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      <div className="form-check mb-1">
        <input id="rq-new-visible" className="form-check-input" type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
        <label className="form-check-label small" htmlFor="rq-new-visible">Client sees it</label>
      </div>
      <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !title.trim()}>Ask the client</button>
    </form>
  );
}

function RequestRow({ r, busy, onPatch, onDelete }: { r: StaffRequest; busy: boolean; onPatch: (b: Record<string, unknown>) => void; onDelete: () => void }): React.ReactElement {
  return (
    <tr data-testid="request-row">
      <td><div className="fw-semibold">{r.title}</div><div className="small text-muted">{[r.ownerName, r.dueOn ? `due ${r.dueOn}` : null].filter(Boolean).join(' · ')}</div></td>
      <td>
        <select className="form-select form-select-sm" style={{ width: 'auto' }} value={r.status} disabled={busy} aria-label={`Status of ${r.title}`} onChange={(e) => onPatch({ status: e.target.value })}>
          {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </td>
      <td>
        <div className="form-check mb-0">
          <input id={`rq-vis-${r.id}`} className="form-check-input" type="checkbox" checked={r.clientVisible} disabled={busy} onChange={(e) => onPatch({ clientVisible: e.target.checked })} />
          <label className="form-check-label small" htmlFor={`rq-vis-${r.id}`}>{r.clientVisible ? <StatusBadge label="Client sees it" tone="success" /> : <StatusBadge label="Internal" tone="neutral" />}</label>
        </div>
      </td>
      <td className="text-end"><button type="button" className="btn btn-outline-danger btn-sm" disabled={busy} onClick={onDelete} aria-label={`Delete ${r.title}`}>Delete</button></td>
    </tr>
  );
}

export default function StaffRequestsPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/requests`;
  const [items, setItems] = useState<StaffRequest[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setItems((await api.get(base)).data.requests); } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError('');
    try { await fn(); await load(); return true; } catch (e) { setError(errorOf(e)); return false; } finally { setBusy(false); }
  };
  return (
    <SectionCard title="Needed from the client" icon="inbox-archive-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {items && items.length ? (
        <div className="table-responsive"><table className="table table-sm align-middle mb-0"><tbody>
          {items.map((r) => <RequestRow key={r.id} r={r} busy={busy} onPatch={(b) => run(() => api.patch(`${base}/${r.id}`, b))}
            onDelete={() => { if (window.confirm(`Delete "${r.title}"?`)) run(() => api.delete(`${base}/${r.id}`)); }} />)}
        </tbody></table></div>
      ) : items ? <p className="small text-muted mb-0" data-testid="requests-empty">Nothing asked of this client yet.</p> : null}
      <AddRequest busy={busy} onAdd={(body) => run(() => api.post(base, body))} />
    </SectionCard>
  );
}
