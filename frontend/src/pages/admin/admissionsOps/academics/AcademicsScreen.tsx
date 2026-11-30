import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getAcademics, type AcademicsPayload } from '../../../../services/admissionsOpsAcademicsApi';
import { useAgentSurface } from '../agent/agentSurface';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';

/**
 * Academics (AO6.2, kit demo/Academics.html): cohorts with completion, attendance, not started and at risk; students who
 * need a nudge with one suggested step; the status mix; membership anniversaries from each conversion date; curriculum
 * completion. Attendance is shown only once a cohort's sessions have started (never a 0% for a class that has not met).
 * What no connected system holds is listed as not read.
 */
const pct = (n: number | null, when: string) => (n === null ? <span className="ops-muted">{when}</span> : `${n}%`);
const STATUS: Record<string, string> = { active: 'Active', completed: 'Completed', suspended: 'Suspended', withdrawn: 'Withdrawn' };

export function AcademicsView({ data }: { data: AcademicsPayload }): React.ReactElement {
  return (
    <div className="ops-academics" data-testid="ops-academics">
      <p className="ops-source-line small mb-2" data-testid="academics-source">From {SOURCE_NAME[data.source] ?? data.source}, pulled {centralTime(data.pulled_at)}. Only paid students sit in a cohort; a complimentary seat counts as paid.</p>
      <SectionCard title="Cohorts" subtitle="In class now or starting within 30 days." icon="group-line">
        {!data.cohorts.length ? <p className="ops-muted small mb-0" data-testid="cohorts-none">No cohort is in class or starting within 30 days.</p> : (
          <div className="table-responsive">
            <table className="table table-sm mb-0" data-testid="academics-cohorts">
              <thead><tr><th scope="col">Cohort</th><th scope="col">Program</th><th scope="col">Students</th><th scope="col">Average completion</th><th scope="col">Attendance</th><th scope="col">Not started</th><th scope="col">At risk</th></tr></thead>
              <tbody>
                {data.cohorts.map((c) => (
                  <tr key={c.id} data-testid={`cohort-${c.id}`}>
                    <th scope="row">{c.name}<span className="d-block ops-muted small">{c.sessions_held ? `In class since ${c.first_session}` : `First session ${c.first_session}`}</span></th>
                    <td>{c.program ?? <span className="ops-muted">Not set</span>}</td>
                    <td>{c.students}</td>
                    <td>{pct(c.average_completion, c.students ? 'No graded cards yet' : 'No students')}</td>
                    <td>{pct(c.attendance, 'Not met yet')}</td>
                    <td>{c.not_started === null ? <span className="ops-muted">Not met yet</span> : c.not_started}</td>
                    <td>{c.at_risk}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
      <div className="ops-students-grid mt-3">
        <div className="d-grid gap-3">
          <SectionCard title="Students who need a nudge" subtitle="What changed, and one suggested step." icon="hand-heart-line">
            {!data.nudges.length ? <p className="ops-muted small mb-0" data-testid="nudges-none">No one needs a nudge right now.</p> : (
              <ul className="list-unstyled small mb-0" data-testid="academics-nudges">
                {data.nudges.map((n) => (
                  <li key={n.enrollment_id} className="ops-approval" data-testid="nudge">
                    <Link to={n.link}>{n.name}</Link> <span className="ops-muted">({n.cohort})</span>
                    <span className="d-block">{n.changed}. <strong>Suggested: {n.step}.</strong></span>
                    <span className="d-block ops-muted">{n.last_activity ? `Last activity ${centralTime(n.last_activity)}` : 'No activity recorded'}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="Completion" icon="award-line">
            <p className="small mb-1" data-testid="academics-completion">{data.completion.finished_all_cards} students in these cohorts finished every graded card (eligible for a certificate).</p>
            <p className="ops-muted small mb-0">Certificates issued: not recorded anywhere.</p>
          </SectionCard>
        </div>
        <div className="d-grid gap-3">
          <SectionCard title="Student status" subtitle="Paid enrollments." icon="pie-chart-line">
            <ul className="list-unstyled small mb-0" data-testid="academics-status">
              {data.status_mix.map((s) => <li key={s.status}>{STATUS[s.status] ?? s.status}: {s.n} ({s.share}%)</li>)}
            </ul>
          </SectionCard>
          <SectionCard title="AI membership" icon="vip-crown-line">
            <p className="small mb-1" data-testid="academics-anniversaries">{data.membership.members} paying members. {data.membership.anniversaries_this_month} billing anniversaries this month.</p>
            <p className="ops-muted small mb-2">{data.membership.note}</p>
            {data.membership.next_30_days.length > 0 && (
              <ul className="list-unstyled small mb-0" data-testid="academics-next-anniversaries">
                {data.membership.next_30_days.map((m) => <li key={m.enrollment_id}>{m.anniversary}: {m.name} ({m.plan}, converted {m.converted_on})</li>)}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="Not read" icon="eye-off-line">
            <ul className="small mb-0" data-testid="academics-not-read">{data.not_read.map((n) => <li key={n.what}><strong>{n.what}.</strong> {n.why}.</li>)}</ul>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

export default function AcademicsScreen(): React.ReactElement {
  const [data, setData] = useState<AcademicsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getAcademics().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('academics', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="academics-error">Academics did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status" data-testid="academics-loading">Loading academics.</p>;
  return <AcademicsView data={data} />;
}
