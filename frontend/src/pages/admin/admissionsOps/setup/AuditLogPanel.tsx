import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { getAgentLog, type LogFilters, type LogRow } from '../../../../services/admissionsOpsAgentLogApi';
import { AGENT_NAME } from '../agentConfig';
import { centralTime } from '../today/todayFormat';

/**
 * The audit log on Setup (AO4.3): every request through the agent's door, newest first, with who it acted for, what it
 * did, how it ended, and every record it read. Filterable by who sent it and how it ended. Read only; the log itself
 * cannot be changed (the database refuses UPDATE and DELETE).
 */
const OUTCOME: Record<string, string> = { done: 'Done', drafted: 'Drafted', sent_to_approval: 'Sent to Approvals', refused: 'Refused', failed: 'Failed' };

export function AuditLogTable({ rows }: { rows: LogRow[] }): React.ReactElement {
  if (!rows.length) return <p className="ops-muted mb-0" data-testid="audit-empty">Nothing matches these filters yet.</p>;
  return (
    <div className="table-responsive">
      <table className="table table-sm align-top mb-0" data-testid="audit-table">
        <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Outcome</th><th scope="col">Records read</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-testid="audit-row" data-outcome={r.outcome}>
              <td className="text-nowrap">{centralTime(r.created_at)}</td>
              <td>{r.actor_kind === 'agent' ? `${AGENT_NAME}${r.agent_id ? ` (${r.agent_id})` : ''} for ${r.on_behalf_of}` : r.on_behalf_of}</td>
              <td>{r.action ?? r.intent_type}{r.level ? <span className="ops-muted small"> level {r.level}</span> : null}</td>
              <td>{OUTCOME[r.outcome] ?? r.outcome}{r.reason && <span className="ops-muted small d-block">{r.reason}</span>}</td>
              <td data-testid="audit-sources">
                {r.sources_read.length ? r.sources_read.map((s) => `${s.system}: ${s.ref}`).join(', ') : <span className="ops-muted">None</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AuditLogPanel(): React.ReactElement {
  const [filters, setFilters] = useState<LogFilters>({});
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    getAgentLog({ ...filters, limit: 50 }).then(setRows).catch(() => { setRows(null); setFailed(true); });
  }, [filters]);
  useEffect(() => { load(); }, [load]);
  const set = (k: 'actor' | 'outcome', v: string) => setFilters((f) => ({ ...f, [k]: v || undefined }));
  return (
    <SectionCard title="Audit log" subtitle={`Every request ${AGENT_NAME} or a person sent through the agent's door, and every record it read.`} icon="file-list-3-line">
      <div className="d-flex flex-wrap gap-2 mb-3">
        <label className="ops-filter small">Sent by
          <select className="form-select form-select-sm" value={filters.actor ?? ''} onChange={(e) => set('actor', e.target.value)} data-testid="audit-filter-actor">
            <option value="">Anyone</option><option value="agent">{AGENT_NAME}</option><option value="person">A person</option>
          </select>
        </label>
        <label className="ops-filter small">Outcome
          <select className="form-select form-select-sm" value={filters.outcome ?? ''} onChange={(e) => set('outcome', e.target.value)} data-testid="audit-filter-outcome">
            <option value="">Any</option>
            {Object.entries(OUTCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {failed ? (
        <div className="alert alert-warning d-flex align-items-center justify-content-between mb-0" role="alert" data-testid="audit-error">
          <span>The audit log did not load.</span>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={load}>Try again</button>
        </div>
      ) : rows ? <AuditLogTable rows={rows} /> : <p className="ops-muted mb-0" role="status">Loading the audit log.</p>}
    </SectionCard>
  );
}
