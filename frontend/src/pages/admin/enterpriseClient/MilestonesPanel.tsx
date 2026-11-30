import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP1.3 staff editor for the client's milestone plan. A milestone is internal until "Client sees it" is
 * ticked; only ticked ones reach the client's Project screen. Adding sends a one-time key so a double
 * click cannot create two rows. Reorder by position; dates are calendar days (no time zone).
 */
export interface StaffMilestone { id: string; title: string; dueOn: string | null; status: string; whatYouSee: string | null; position: number; clientVisible: boolean }

const STATUSES = [['planned', 'Next'], ['in_progress', 'In progress'], ['at_risk', 'At risk'], ['done', 'Done']] as const;
const newKey = () => `ms-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function AddForm({ onAdd, busy }: { onAdd: (body: Record<string, unknown>) => Promise<boolean>; busy: boolean }): React.ReactElement {
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [whatYouSee, setWhatYouSee] = useState('');
  const [visible, setVisible] = useState(false);
  const [key, setKey] = useState(newKey);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onAdd({ title: title.trim(), dueOn: dueOn || null, whatYouSee: whatYouSee.trim() || null, clientVisible: visible, clientKey: key });
    if (ok) { setTitle(''); setDueOn(''); setWhatYouSee(''); setVisible(false); setKey(newKey()); }
  };
  return (
    <form className="d-flex flex-wrap gap-2 align-items-end mt-3" onSubmit={submit} data-testid="milestone-add">
      <input className="form-control form-control-sm" style={{ maxWidth: 220 }} placeholder="Milestone" aria-label="Milestone" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <input className="form-control form-control-sm" style={{ maxWidth: 160 }} type="date" aria-label="Due date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      <input className="form-control form-control-sm" style={{ maxWidth: 240 }} placeholder="What they will see" aria-label="What they will see" value={whatYouSee} maxLength={2000} onChange={(e) => setWhatYouSee(e.target.value)} />
      <div className="form-check mb-1">
        <input id="ms-new-visible" className="form-check-input" type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
        <label className="form-check-label small" htmlFor="ms-new-visible">Client sees it</label>
      </div>
      <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !title.trim()}>Add milestone</button>
    </form>
  );
}

function Row({ m, onPatch, onDelete, busy }: { m: StaffMilestone; onPatch: (b: Record<string, unknown>) => void; onDelete: () => void; busy: boolean }): React.ReactElement {
  return (
    <tr data-testid="milestone-row">
      <td><div className="fw-semibold">{m.title}</div>{m.whatYouSee ? <div className="small text-muted">{m.whatYouSee}</div> : null}</td>
      <td className="small text-nowrap">{m.dueOn || 'no date'}</td>
      <td>
        <select className="form-select form-select-sm" style={{ width: 'auto' }} value={m.status} disabled={busy} aria-label={`Status of ${m.title}`} onChange={(e) => onPatch({ status: e.target.value })}>
          {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </td>
      <td>
        <div className="form-check mb-0">
          <input id={`ms-vis-${m.id}`} className="form-check-input" type="checkbox" checked={m.clientVisible} disabled={busy} onChange={(e) => onPatch({ clientVisible: e.target.checked })} />
          <label className="form-check-label small" htmlFor={`ms-vis-${m.id}`}>{m.clientVisible ? <StatusBadge label="Client sees it" tone="success" /> : <StatusBadge label="Internal" tone="neutral" />}</label>
        </div>
      </td>
      <td className="text-end"><button type="button" className="btn btn-outline-danger btn-sm" disabled={busy} onClick={onDelete} aria-label={`Delete ${m.title}`}>Delete</button></td>
    </tr>
  );
}

export default function MilestonesPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/milestones`;
  const [items, setItems] = useState<StaffMilestone[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setItems((await api.get(base)).data.milestones); } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try { await fn(); await load(); return true; } catch (e) { setError(errorOf(e)); return false; } finally { setBusy(false); }
  };

  return (
    <SectionCard title="Client milestones" icon="road-map-line">
      <p className="small text-muted mb-2">The client sees only milestones marked &quot;Client sees it&quot;, on their Project screen.</p>
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {items && items.length ? (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead><tr><th>Milestone</th><th>Due</th><th>Status</th><th>Visibility</th><th /></tr></thead>
            <tbody>
              {items.map((m) => (
                <Row key={m.id} m={m} busy={busy} onPatch={(b) => run(() => api.patch(`${base}/${m.id}`, b))}
                  onDelete={() => { if (window.confirm(`Delete "${m.title}"?`)) run(() => api.delete(`${base}/${m.id}`)); }} />
              ))}
            </tbody>
          </table>
        </div>
      ) : items ? <p className="small text-muted mb-0" data-testid="milestones-empty">No milestones yet.</p> : null}
      <AddForm busy={busy} onAdd={(body) => run(() => api.post(base, body))} />
    </SectionCard>
  );
}
