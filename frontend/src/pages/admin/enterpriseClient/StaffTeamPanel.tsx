import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP1.7 staff side of Team and access: set each client colleague's portal role (owner and managers are always
 * admin), choose who on our side the client sees (account lead, delivery lead, sponsor), and move access
 * requests along. Our-team rows are internal until "Client sees it" is ticked.
 */
interface Overview {
  people: Array<{ enrollmentId: string; name: string; email: string; role: string; locked: boolean; inviteStatus: string }>;
  ours: Array<{ id: string; adminUserId: string; name: string; role: string; clientVisible: boolean }>;
  accessRequests: Array<{ id: string; system: string; detail: string | null; status: string; clientVisible: boolean }>;
  staff: Array<{ id: string; name: string }>;
}
const TEAM_ROLES = [['account_lead', 'Account lead'], ['delivery_lead', 'Delivery lead'], ['sponsor', 'Executive sponsor']] as const;
const ACCESS = [['open', 'Asked'], ['in_progress', 'In progress'], ['granted', 'Granted'], ['declined', 'Declined']] as const;

function People({ o, base, run }: { o: Overview; base: string; run: (fn: () => Promise<unknown>) => void }): React.ReactElement {
  return (
    <table className="table table-sm align-middle mb-3"><tbody>
      {o.people.map((p) => (
        <tr key={p.enrollmentId} data-testid="staff-person">
          <td><div className="fw-semibold">{p.name}</div><div className="small text-muted">{p.email}{p.inviteStatus !== 'active' ? ' · invited' : ''}</div></td>
          <td>{p.locked ? <StatusBadge label="Admin (owner or manager)" tone="neutral" /> : (
            <select className="form-select form-select-sm" style={{ width: 'auto' }} value={p.role} aria-label={`Portal role of ${p.name}`}
              onChange={(e) => run(() => api.put(`${base}/members/${p.enrollmentId}/role`, { portalRole: e.target.value }))}>
              <option value="admin">Admin</option><option value="contributor">Contributor</option><option value="viewer">Viewer</option>
            </select>)}
          </td>
        </tr>
      ))}
    </tbody></table>
  );
}

function OurTeam({ o, base, run }: { o: Overview; base: string; run: (fn: () => Promise<unknown>) => void }): React.ReactElement {
  const [adminUserId, setAdminUserId] = useState('');
  const [role, setRole] = useState<string>('account_lead');
  const [visible, setVisible] = useState(false);
  return (
    <div className="mb-3" data-testid="staff-our-team">
      {o.ours.map((t) => (
        <div key={t.id} className="d-flex flex-wrap gap-2 align-items-center mb-1">
          <span className="fw-semibold">{t.name}</span><span className="small text-muted">{TEAM_ROLES.find(([k]) => k === t.role)?.[1]}</span>
          <StatusBadge label={t.clientVisible ? 'Client sees it' : 'Internal'} tone={t.clientVisible ? 'success' : 'neutral'} />
          <button type="button" className="btn btn-link btn-sm p-0" onClick={() => run(() => api.delete(`${base}/ours/${t.id}`))}>Remove</button>
        </div>
      ))}
      <div className="d-flex flex-wrap gap-2 align-items-center mt-2">
        <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Staff member" value={adminUserId} onChange={(e) => setAdminUserId(e.target.value)}>
          <option value="">Choose a person</option>{o.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Their role for this client" value={role} onChange={(e) => setRole(e.target.value)}>
          {TEAM_ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <div className="form-check mb-0"><input id="ours-visible" className="form-check-input" type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /><label className="form-check-label small" htmlFor="ours-visible">Client sees it</label></div>
        <button type="button" className="btn btn-primary btn-sm" disabled={!adminUserId} onClick={() => run(() => api.post(`${base}/ours`, { adminUserId, role, clientVisible: visible }))}>Add to the team</button>
      </div>
    </div>
  );
}

function AccessRequests({ o, base, run }: { o: Overview; base: string; run: (fn: () => Promise<unknown>) => void }): React.ReactElement {
  if (o.accessRequests.length === 0) return <p className="small text-muted mb-0">No access requests.</p>;
  return (
    <ul className="list-unstyled mb-0">{o.accessRequests.map((a) => (
      <li key={a.id} className="d-flex flex-wrap gap-2 align-items-center mb-1" data-testid="staff-access">
        <span className="fw-semibold">{a.system}</span>{a.detail ? <span className="small text-muted">{a.detail}</span> : null}
        <select className="form-select form-select-sm" style={{ width: 'auto' }} value={a.status} aria-label={`Status of ${a.system}`} onChange={(e) => run(() => api.patch(`${base}/access-requests/${a.id}`, { status: e.target.value }))}>
          {ACCESS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </li>
    ))}</ul>
  );
}

export default function StaffTeamPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/team`;
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as Partial<Overview> | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (!Array.isArray(d?.people) || !Array.isArray(d?.ours) || !Array.isArray(d?.accessRequests) || !Array.isArray(d?.staff)) { setError('The team could not be loaded.'); return; }
      setO(d as Overview);
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const run = (fn: () => Promise<unknown>) => { setError(''); fn().then(load).catch((e) => setError(errorOf(e))); };
  return (
    <SectionCard title="Client team and access" icon="team-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {o ? (<><h6 className="small fw-bold">Their people</h6><People o={o} base={base} run={run} /><h6 className="small fw-bold">Our team for this client</h6><OurTeam o={o} base={base} run={run} /><h6 className="small fw-bold">Access requests</h6><AccessRequests o={o} base={base} run={run} /></>) : null}
    </SectionCard>
  );
}
