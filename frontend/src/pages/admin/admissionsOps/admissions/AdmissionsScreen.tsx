import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getAdmissions, type AdmissionsPayload } from '../../../../services/admissionsOpsAdmissionsApi';
import { useAgentSurface } from '../agent/agentSurface';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';
import OpenHouseRegistrantsCard from './OpenHouseRegistrantsCard';

/**
 * Admissions (AO6.1, kit demo/Admissions.html), from what this platform holds. Every count names its source and pull
 * time; each lifecycle stage names its system, and a stage nobody reads says so. Follow-ups are last contact first.
 * The Leads and Pipeline pages belong to the sales reps: linked here, never changed. What nothing reads (GHL
 * opportunities, won value, lost reasons) is listed as not read, never estimated.
 */
const whole = (n: number) => n.toLocaleString('en-US');
const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function AdmissionsView({ data }: { data: AdmissionsPayload }): React.ReactElement {
  const src = (s: string) => SOURCE_NAME[s] ?? s;
  return (
    <div className="ops-admissions" data-testid="ops-admissions">
      <p className="ops-muted small mb-2" data-testid="admissions-period">{data.period.label}: {data.period.starts_on} to {data.period.ends_on}{data.period.from_target ? ' (the current target period)' : ''}.</p>
      <div className="ops-360-cards mb-3" data-testid="admissions-counts">
        {data.counts.map((c) => (
          <div key={c.key} className="ops-360-card" data-testid={`count-${c.key}`} data-source={c.source} data-pulled-at={c.pulled_at}>
            <h3 className="ops-360-kind mb-1">{c.label}</h3>
            <span className="ops-360-value">{c.key === 'revenue' ? money(c.value) : whole(c.value)}</span>
            <p className="ops-source-line small mb-0">{src(c.source)}, pulled {centralTime(c.pulled_at)}{c.link ? <> · <Link to={c.link}>verify in Payments</Link></> : null}</p>
          </div>
        ))}
      </div>
      <div className="ops-students-grid">
        <div className="d-grid gap-3">
          <SectionCard title="Lifecycle" subtitle="Each stage says which system it comes from." icon="route-line">
            <ol className="small mb-0" data-testid="admissions-lifecycle">
              {data.lifecycle.map((s) => (
                <li key={s.stage} data-system={s.system}><strong>{s.stage}</strong> ({src(s.system)}): {s.value === null ? <span className="ops-muted">not read</span> : <>{whole(s.value)} <span className="ops-muted">(pulled {centralTime(s.pulled_at)})</span></>}{s.note ? <span className="ops-muted">. {s.note}</span> : null}</li>
              ))}
            </ol>
          </SectionCard>
          <SectionCard title="Follow-ups due" subtitle="Scheduled follow-ups in the next 7 days, the longest-waiting first." icon="phone-line">
            {!data.follow_ups.length ? <p className="ops-muted small mb-0" data-testid="followups-none">No follow-ups are scheduled in the next 7 days.</p> : (
              <ul className="list-unstyled small mb-0" data-testid="admissions-followups">
                {data.follow_ups.map((f) => (
                  <li key={f.appointment_id} className="ops-approval" data-testid="followup">
                    <Link to={f.link}>{f.name}</Link>, due {centralTime(f.due_at)}{f.title ? `: ${f.title}` : ''}
                    <span className="d-block ops-muted">{f.last_contact ? `Last contact ${centralTime(f.last_contact.at)} by ${f.last_contact.channel}${f.last_contact.gist ? `: ${f.last_contact.gist}` : ''}` : 'No contact recorded yet'}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="Open House" subtitle="Registrations per event and how many of those people later paid." icon="calendar-event-line">
            {!data.open_house.events.length ? <p className="ops-muted small mb-0">No Open House registrations recorded.</p> : (
              <table className="table table-sm mb-2" data-testid="admissions-open-house">
                <thead><tr><th scope="col">Event</th><th scope="col">First registration</th><th scope="col">Registered</th><th scope="col">Paid after</th></tr></thead>
                <tbody>{data.open_house.events.map((o) => <tr key={o.event_id}><td>{o.event_id}</td><td>{centralTime(o.first_registered)}</td><td>{whole(o.registered)}</td><td>{whole(o.paid_after)}</td></tr>)}</tbody>
              </table>
            )}
            <p className="ops-source-line small mb-1" data-testid="admissions-open-house-source">{src(data.open_house.source)}, pulled {centralTime(data.open_house.pulled_at)}.</p>
            {/* Board request a7cc9323: this linked to /admin/marketing/open-house-attendees, which is gated to the
                campaigns section an Admissions Ops holder may lack, so it dead-ended. It now opens the list on this screen. */}
            <a className="small" href="#open-house-registrants" data-testid="admissions-open-house-registrants-link">See who is registered, with contact details</a>
          </SectionCard>
        </div>
        <div className="d-grid gap-3">
          <SectionCard title="Exceptions today" icon="error-warning-line">
            {!data.exceptions.length ? <p className="ops-muted small mb-0">No admissions exceptions today.</p> : (
              <ul className="small mb-0" data-testid="admissions-exceptions">{data.exceptions.map((e) => <li key={e.id}><strong>{e.trigger}</strong>: {e.subject}. {e.reason}</li>)}</ul>
            )}
          </SectionCard>
          <SectionCard title={`GHL ${data.ghl_pipeline.pipeline}`} subtitle="Every opportunity in GHL by its stage, open or closed. Read only." icon="git-branch-line">
            {data.ghl_pipeline.unread !== null ? <p className="ops-muted small mb-0" data-testid="admissions-ghl-unread">Not read: {data.ghl_pipeline.unread}. No number is shown rather than a guess.</p> : (
              <>
                <ul className="list-unstyled small mb-2" data-testid="admissions-ghl-pipeline">{data.ghl_pipeline.stages.map((s) => <li key={s.stage}>{s.stage}: {whole(s.n)}</li>)}</ul>
                <p className="ops-source-line small mb-0" data-testid="admissions-ghl-source">{src(data.ghl_pipeline.source)}, {whole(data.ghl_pipeline.total ?? 0)} in all, pulled {centralTime(data.ghl_pipeline.pulled_at ?? '')}.</p>
              </>
            )}
          </SectionCard>
          <SectionCard title="Sales pipeline" subtitle={data.pipeline.note} icon="filter-3-line">
            <ul className="list-unstyled small mb-2" data-testid="admissions-pipeline">{data.pipeline.stages.map((s) => <li key={s.stage}>{s.label}: {whole(s.n)}</li>)}</ul>
            <p className="ops-source-line small mb-1">{src(data.pipeline.source)}, pulled {centralTime(data.pipeline.pulled_at)}.</p>
            <Link className="small" to={data.pipeline.link}>Open the Pipeline page</Link> · <Link className="small" to="/admin/leads">Leads</Link>
          </SectionCard>
          <SectionCard title="Not read" icon="eye-off-line">
            <ul className="small mb-0" data-testid="admissions-not-read">{data.not_read.map((n) => <li key={n.what}><strong>{n.what}.</strong> {n.why}. Needs: {n.needs}.</li>)}</ul>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

export default function AdmissionsScreen(): React.ReactElement {
  const [data, setData] = useState<AdmissionsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getAdmissions().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('admissions', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="admissions-error">Admissions did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status" data-testid="admissions-loading">Loading admissions.</p>;
  return <><AdmissionsView data={data} /><OpenHouseRegistrantsCard /></>;
}
