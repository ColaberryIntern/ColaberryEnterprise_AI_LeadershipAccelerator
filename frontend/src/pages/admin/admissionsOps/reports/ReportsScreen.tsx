import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { buildReport, getReports, getRun, type Cadence, type ReportListItem, type RunDetail } from '../../../../services/admissionsOpsReportsApi';
import { useAgentSurface } from '../agent/agentSurface';
import { screenHref } from '../screens';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';

/**
 * Reports (AO8.1, kit demo/Reports.html). The blueprint's 13 recurring reports. Each one connected builds from the
 * platform's records into a run per period (building again refreshes that run; an approved run stays as leadership saw
 * it). Every figure shows its source and when it was pulled, and the change from the period before. A report that
 * needs a system that is not connected says which one, and has no figures.
 */
const STATUS: Record<string, string> = { built: 'Draft ready', needs_system: 'Needs a system', approved: 'Approved', held: 'Held' };
const CADENCE: Record<Cadence, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
const fmt = (v: number | null, unit: string) => (v === null ? 'not read' : unit === 'usd' ? `$${v.toLocaleString('en-US')}` : unit === 'percent' ? `${v}%` : v.toLocaleString('en-US'));
const delta = (c: number | null, unit: string) => (c === null ? '' : c === 0 ? 'no change' : `${c > 0 ? '+' : ''}${fmt(c, unit)}`);

export function RunView({ d }: { d: RunDetail }): React.ReactElement {
  if (d.run.status === 'needs_system') return <p className="small mb-0" data-testid="run-needs">Not built: needs {d.report.needs?.what ?? 'a system that is not connected'}.</p>;
  return (
    <div data-testid="run-view">
      <p className="small ops-muted mb-2">{d.run.period_start} to {d.run.period_end} (Central). Built {centralTime(d.run.built_at)} by {d.run.built_by}. Compared with {d.previous.label}.</p>
      <div className="table-responsive">
        <table className="table table-sm mb-0" data-testid="run-figures">
          <thead><tr><th scope="col">Figure</th><th scope="col">This period</th><th scope="col">Change</th><th scope="col">Source</th></tr></thead>
          <tbody>{d.run.figures.map((f) => {
            const c = d.comparison.find((x) => x.key === f.key);
            return (
              <tr key={f.key} data-testid={`fig-${f.key}`}>
                <th scope="row" className="fw-normal">{f.label}{f.note && <span className="d-block small ops-muted">{f.note}</span>}</th>
                <td>{fmt(f.value, f.unit)}{f.kind === 'now' && <span className="d-block small ops-muted">as of when built</span>}</td>
                <td>{c ? delta(c.change, f.unit) || <span className="small ops-muted">{c.basis}</span> : ''}</td>
                <td className="small">{SOURCE_NAME[f.source] ?? f.source}<span className="d-block ops-muted">pulled {centralTime(f.pulled_at)}</span></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );
}

export default function ReportsScreen(): React.ReactElement {
  const [list, setList] = useState<ReportListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<RunDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => { setFailed(false); getReports().then(setList).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('reports', () => ({ sources: [] }));
  const build = async (r: ReportListItem, cadence: Cadence) => {
    setBusy(`${r.id}:${cadence}`); setMsg(null);
    try {
      const b = await buildReport(r.id, cadence);
      setMsg(b.frozen ? `${r.title}: this period was already approved, so it was not rebuilt.` : `${r.title}: ${b.created ? 'built' : 'rebuilt'} for ${b.run.period_key}.`);
      setOpen(await getRun(r.id, b.run.period_key)); load();
    } catch { setMsg(`${r.title} was not built. Try again.`); } finally { setBusy(null); }
  };
  const view = async (r: ReportListItem) => { if (r.latest) { try { setOpen(await getRun(r.id, r.latest.period_key)); } catch { setMsg('That run did not load.'); } } };
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="reports-error">Reports did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!list) return <p className="ops-muted" role="status" data-testid="reports-loading">Loading reports.</p>;
  return (
    <div className="ops-reports" data-testid="ops-reports">
      <p className="small mb-2">Thirteen recurring reports, built from the connected systems. Every figure carries its source and the time it was pulled. <Link to={screenHref('weeklyReport')} data-testid="reports-weekly-link">Open the Weekly Opportunity Report</Link></p>
      <SectionCard title="Scheduled reports" icon="file-chart-line">
        <div className="table-responsive">
          <table className="table table-sm mb-0" data-testid="reports-table">
            <thead><tr><th scope="col">Report</th><th scope="col">Runs</th><th scope="col">Latest</th><th scope="col">Build</th></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.id} data-testid={`report-${r.id}`}>
                <th scope="row">{r.title}{r.needs && <span className="d-block small ops-muted">Needs {r.needs.what}</span>}</th>
                <td>{r.cadences.map((c) => CADENCE[c]).join(' and ')}</td>
                <td>{r.latest ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => view(r)}>{STATUS[r.latest.status] ?? r.latest.status}, {r.latest.period_key}</button> : <span className="ops-muted">Not built yet</span>}</td>
                <td>{r.cadences.map((c) => (
                  <button key={c} type="button" className="btn btn-sm btn-outline-primary me-1" disabled={busy !== null} onClick={() => build(r, c)}>{busy === `${r.id}:${c}` ? 'Building' : CADENCE[c]}</button>
                ))}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {msg && <p className="small mt-2 mb-0" aria-live="polite" data-testid="reports-msg">{msg}</p>}
      </SectionCard>
      {open && <SectionCard title={open.report.title} subtitle={open.run.period_key} icon="bar-chart-box-line"><RunView d={open} /></SectionCard>}
    </div>
  );
}
