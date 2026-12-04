import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import OrchCard from '../../../components/orchestration/OrchCard';
import StatusBadge from '../../../components/orchestration/StatusBadge';

/**
 * The Orchestration Health agent, read-only (change request 64c609ba, Quincy Nkwain Ninying).
 *
 * Answers step 2 of orchestration_health_watch on one screen: is the latest snapshot under
 * 5 minutes old, are there gaps in the history, what is the current status and when did it
 * last change; plus the agent's registry row, last run, recent errors and activity log.
 *
 * VIEW ONLY. It calls one GET (/api/admin/orchestration/health-agent) and has one control,
 * Refresh, which re-issues that GET. No enable, disable, run-now or edit, by request.
 */

interface Gap { from: string; to: string; minutes: number }
interface History {
  window_hours: number; snapshot_count: number; expected_count: number;
  latest_at: string | null; latest_age_minutes: number | null; is_fresh: boolean;
  current_status: string | null; status_since: string | null; status_since_is_window_start: boolean;
  gaps: Gap[];
}
interface ActivityRow { id: string; action: string; result: string; reason?: string | null; duration_ms?: number | null; created_at: string; stack_trace?: string | null }
export interface HealthAgentViewData {
  agent: Record<string, unknown> | null;
  activity: ActivityRow[];
  recent_errors: ActivityRow[];
  latest_component_scores: Record<string, number>;
  history: History;
}

const CT = 'America/Chicago';
export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString('en-US', { timeZone: CT, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
}

function statusTone(s: string | null): 'healthy' | 'degraded' | 'critical' {
  return s === 'healthy' ? 'healthy' : s === 'degraded' ? 'degraded' : 'critical';
}

/** The registry columns, in reading order, with plain labels. */
const REGISTRY_ROWS: Array<[string, string]> = [
  ['agent_name', 'Agent'], ['status', 'Status'], ['enabled', 'Enabled'], ['schedule', 'Schedule'],
  ['trigger_type', 'Trigger'], ['category', 'Category'], ['module', 'Module'], ['source_file', 'Source file'],
  ['last_run_at', 'Last run'], ['run_count', 'Total runs'], ['avg_duration_ms', 'Average run (ms)'],
  ['error_count', 'Total errors'], ['last_error', 'Last error'], ['last_error_at', 'Last error at'],
  ['description', 'What it does'],
];

function cell(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'None';
  if (key.endsWith('_at')) return fmtTime(String(v));
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return v.toLocaleString('en-US');
  return String(v);
}

export function HealthAgentPanelView({ data }: { data: HealthAgentViewData }): React.ReactElement {
  const h = data.history;
  const scores = Object.entries(data.latest_component_scores || {});
  return (
    <div data-testid="health-agent-panel">
      <OrchCard title="Step 2 checks" className="mb-3">
        <div className="table-responsive">
          <table className="table mb-0" style={{ fontSize: 13 }}>
            <tbody>
              <tr>
                <th style={{ width: 300 }}>Is the latest snapshot under 5 minutes old?</th>
                <td>
                  <StatusBadge status={h.is_fresh ? 'healthy' : 'critical'} label={h.is_fresh ? 'Yes' : 'No'} size="sm" />{' '}
                  {h.latest_at ? `${h.latest_age_minutes} min old (${fmtTime(h.latest_at)})` : 'No snapshot in the last 24 hours'}
                </td>
              </tr>
              <tr>
                <th>Are there gaps in the history?</th>
                <td>
                  <StatusBadge status={h.gaps.length === 0 ? 'healthy' : 'degraded'} label={h.gaps.length === 0 ? 'No gaps' : `${h.gaps.length} gap${h.gaps.length === 1 ? '' : 's'}`} size="sm" />{' '}
                  {h.snapshot_count} of about {h.expected_count} expected snapshots in the last {h.window_hours} hours
                  {h.gaps.length > 0 && (
                    <ul className="mb-0 mt-1" data-testid="gap-list">
                      {h.gaps.map((g) => <li key={g.from}>{fmtTime(g.from)} to {fmtTime(g.to)}: {g.minutes} min with no snapshot</li>)}
                    </ul>
                  )}
                </td>
              </tr>
              <tr>
                <th>Current status, and when it last changed</th>
                <td>
                  {h.current_status
                    ? <><StatusBadge status={statusTone(h.current_status)} label={h.current_status} size="sm" />{' '}
                        {h.status_since_is_window_start
                          ? `unchanged for at least ${h.window_hours} hours (since before ${fmtTime(h.status_since)})`
                          : `since ${fmtTime(h.status_since)}`}</>
                    : 'No data'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </OrchCard>

      <OrchCard title="Component scores (latest snapshot)" className="mb-3">
        {scores.length === 0 ? <div className="text-muted" style={{ fontSize: 13 }}>No component scores recorded.</div> : (
          <div className="d-flex flex-wrap gap-3" style={{ fontSize: 13 }}>
            {scores.map(([k, v]) => <div key={k}><strong>{k}</strong>: {v}</div>)}
          </div>
        )}
      </OrchCard>

      <OrchCard title="Orchestration Health agent: registry row" noPadding className="mb-3">
        {!data.agent ? <div className="p-3 text-muted" style={{ fontSize: 13 }}>The agent is not in the registry.</div> : (
          <table className="table mb-0" style={{ fontSize: 13 }}>
            <tbody>
              {REGISTRY_ROWS.map(([k, label]) => (
                <tr key={k}><th style={{ width: 200 }}>{label}</th><td style={{ wordBreak: 'break-word' }}>{cell(k, data.agent![k])}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </OrchCard>

      <OrchCard title={`Recent errors (${data.recent_errors.length})`} noPadding className="mb-3">
        {data.recent_errors.length === 0 ? <div className="p-3 text-muted" style={{ fontSize: 13 }}>No failed runs on record.</div> : (
          <table className="table mb-0" style={{ fontSize: 13 }}>
            <thead><tr><th>When</th><th>Action</th><th>Reason</th></tr></thead>
            <tbody>
              {data.recent_errors.map((e) => <tr key={e.id}><td>{fmtTime(e.created_at)}</td><td>{e.action}</td><td>{e.reason || 'None'}</td></tr>)}
            </tbody>
          </table>
        )}
      </OrchCard>

      <OrchCard title={`Activity log (latest ${data.activity.length})`} noPadding className="mb-3">
        {data.activity.length === 0 ? <div className="p-3 text-muted" style={{ fontSize: 13 }}>No activity on record.</div> : (
          <table className="table table-hover mb-0" style={{ fontSize: 13 }}>
            <thead><tr><th>When</th><th>Action</th><th>Result</th><th>Duration</th></tr></thead>
            <tbody>
              {data.activity.map((a) => (
                <tr key={a.id}>
                  <td>{fmtTime(a.created_at)}</td><td>{a.action}</td>
                  <td><StatusBadge status={a.result === 'success' ? 'healthy' : a.result === 'failed' ? 'critical' : 'degraded'} label={a.result} size="sm" /></td>
                  <td>{a.duration_ms != null ? `${a.duration_ms} ms` : 'None'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </OrchCard>
    </div>
  );
}

export default function HealthAgentPanel(): React.ReactElement {
  const [data, setData] = useState<HealthAgentViewData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/admin/orchestration/health-agent');
      setData(res.data as HealthAgentViewData);
    } catch {
      setError('Could not load the Orchestration Health agent view.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <section aria-label="Orchestration Health agent" className="mt-4">
      <div className="d-flex align-items-center justify-content-between mb-2">
        <h2 style={{ fontSize: 18, margin: 0 }}>Orchestration Health agent</h2>
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={load} disabled={loading}>
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>
      {error && <div className="alert alert-danger" style={{ fontSize: 13 }} role="alert">{error}</div>}
      {data && <HealthAgentPanelView data={data} />}
    </section>
  );
}
