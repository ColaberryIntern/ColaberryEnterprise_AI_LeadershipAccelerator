import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getWeekly, sendWeeklyForApproval, type WeeklyPayload } from '../../../../services/admissionsOpsWeeklyReportApi';
import { useAgentSurface } from '../agent/agentSurface';
import { screenHref } from '../screens';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';

/**
 * The Weekly Opportunity Report (AO8.2, kit demo/WeeklyReport.html), as leadership receives it. When the Payments
 * reconciliation finds a mismatch, the check-before-sending notice is the first thing on the page. Sending to
 * leadership is an Approvals item (one per week); delivery is in-app, and nothing is emailed.
 */
const money = (v: number | null, unit: string) => (v === null ? 'not read' : unit === 'usd' ? `$${v.toLocaleString('en-US')}` : v.toLocaleString('en-US'));
const WHERE: Record<string, string> = { Approvals: 'approvals', 'TFC audit': 'tfcAudit', Today: 'today' };

export function WeeklyView({ w, onSend, sendMsg }: { w: WeeklyPayload; onSend: () => void; sendMsg: string | null }): React.ReactElement {
  return (
    <div className="ops-weekly" data-testid="ops-weekly">
      {w.notice && (
        <div className="alert alert-warning" role="alert" data-testid="weekly-notice">
          <strong>{w.notice.text}</strong>
          <ul className="mb-1 small">{w.notice.mismatches.map((m) => <li key={m.label}>{m.label}: {m.detail}</li>)}</ul>
          <Link to={screenHref('payments')}>Reconcile in Payments</Link>
        </div>
      )}
      <p className="small mb-2">{w.week.label} ({w.week.start} to {w.week.end}), compared with {w.compared_with}. <Link to={screenHref('reports')}>Back to Reports</Link></p>
      <ul className="list-inline small" data-testid="weekly-counts">
        {w.counts.map((c) => <li key={c.key} className="list-inline-item me-3"><strong>{money(c.value, c.unit)}</strong> {c.label.toLowerCase()} <span className="ops-muted">({money(c.last_week, c.unit)} last week)</span></li>)}
      </ul>
      <div className="ops-students-grid">
        <SectionCard title="What happened" icon="history-line">
          <ul className="small mb-0" data-testid="weekly-happened">{w.happened.length ? w.happened.map((h) => <li key={h}>{h}</li>) : <li>No change from last week in these counts.</li>}</ul>
        </SectionCard>
        <SectionCard title="Decisions needed from leadership" icon="question-answer-line">
          {!w.decisions.length ? <p className="small ops-muted mb-0">None this week.</p> : (
            <ul className="small mb-0" data-testid="weekly-decisions">{w.decisions.map((d, i) => <li key={`${i}-${d.what}`}>{d.what} <Link to={screenHref((WHERE[d.where] ?? 'today') as Parameters<typeof screenHref>[0])}>{d.where}</Link></li>)}</ul>
          )}
        </SectionCard>
      </div>
      <div className="ops-students-grid mt-3">
        <SectionCard title="Against target" icon="focus-3-line">
          {w.target ? <p className="small mb-0" data-testid="weekly-target">{w.target.paid} of {w.target.target} paid. {w.target.remaining} remaining, {w.target.days_left} days left, {w.target.daily_required} a day needed. A planning scenario at an assumed {Math.round(w.target.assumed_rate * 1000) / 10}% conversion, not a forecast.</p>
            : <p className="small ops-muted mb-0" data-testid="weekly-no-target">Leadership has not set a target. Set one in Setup.</p>}
        </SectionCard>
        <SectionCard title="Sources and upcoming" icon="links-line">
          <ul className="small mb-1" data-testid="weekly-sources">{w.sources.map((s) => <li key={s.source}>{SOURCE_NAME[s.source] ?? s.source}, pulled {centralTime(s.pulled_at)}</li>)}</ul>
          {w.upcoming.length > 0 && <ul className="small mb-0" data-testid="weekly-upcoming">{w.upcoming.map((u) => <li key={u.due_on + u.what}>{u.due_on}: {u.what}</li>)}</ul>}
        </SectionCard>
      </div>
      <div className="mt-3 small" data-testid="weekly-send">
        {w.approval ? <p className="mb-1">Sent for approval: {w.approval.status === 'open' ? 'waiting in Approvals' : `${w.approval.status}${w.approval.decided_by ? ` by ${w.approval.decided_by}` : ''}`}.</p>
          : <button type="button" className="btn btn-primary btn-sm" onClick={onSend}>Send to leadership for approval</button>}
        <p className="ops-muted mb-0">{w.delivery}</p>
        {sendMsg && <p className="mb-0" aria-live="polite" data-testid="weekly-send-msg">{sendMsg}</p>}
      </div>
    </div>
  );
}

export default function WeeklyReportScreen(): React.ReactElement {
  const [w, setW] = useState<WeeklyPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => { setFailed(false); getWeekly().then(setW).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('weeklyReport', () => ({ sources: [] }));
  const send = async () => {
    try { const r = await sendWeeklyForApproval(); setMsg(r.created ? 'Waiting in Approvals. Nothing was sent.' : 'This week is already waiting in Approvals. Nothing new was created.'); load(); }
    catch { setMsg('It was not sent for approval. Try again.'); }
  };
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="weekly-error">The weekly report did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!w) return <p className="ops-muted" role="status" data-testid="weekly-loading">Loading the weekly report.</p>;
  return <WeeklyView w={w} onSend={send} sendMsg={msg} />;
}
