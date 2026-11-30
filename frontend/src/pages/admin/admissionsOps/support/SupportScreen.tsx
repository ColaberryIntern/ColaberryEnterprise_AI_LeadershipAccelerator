import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getSupport, type AccessCheck, type SupportPayload, type ZendeskBlock } from '../../../../services/admissionsOpsSupportApi';
import { useAgentSurface } from '../agent/agentSurface';
import { screenHref } from '../screens';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';

/**
 * Support (AO7.1, kit demo/Support.html). Open tickets about a student, each with the paid-without-access check already
 * run, so the first reply is the right one. Zendesk (AO10.3) lists its unsolved tickets when connected, each tied to a
 * student only through a confirmed link; otherwise it says it is not connected (and what it needs) or down (and why),
 * and no Zendesk number is shown. The check names which step failed and the system it came from. A reply is drafted on the existing ticket and
 * waits in Approvals; nothing here grants access or sends anything.
 */
const STATE: Record<string, string> = { passed: 'passed', failed: 'failed', could_not_check: 'could not check', not_reached: 'not reached' };

export function CheckLine({ check, testId }: { check: AccessCheck; testId: string }): React.ReactElement {
  const stop = check.steps.find((s) => s.state === 'failed' || s.state === 'could_not_check');
  return (
    <div data-testid={testId} data-result={check.result}>
      {stop ? <span>{stop.label} {STATE[stop.state]} ({SOURCE_NAME[stop.source] ?? stop.source}): {stop.detail}</span> : <span>Payment, enrollment and activation all passed.</span>}
      <span className="d-block"><strong>{check.resolution}.</strong></span>
    </div>
  );
}

export function ZendeskTickets({ z }: { z: ZendeskBlock }): React.ReactElement {
  if (z.state === 'not_connected') return (
    <div className="alert alert-secondary small" role="note" data-testid="support-zendesk">
      Zendesk is not connected, so its tickets are not shown here. Needed: {z.needs}. <Link to={screenHref('setup')}>Setup</Link>
    </div>
  );
  if (z.state === 'down') return (
    <div className="alert alert-warning small" role="note" data-testid="support-zendesk-down">
      Zendesk tickets are not shown: {z.unread ?? 'Zendesk did not answer'}. <Link to={screenHref('setup')}>Setup</Link> shows its last good pull.
    </div>
  );
  const total = z.total ?? z.tickets.length;
  const more = total > z.tickets.length ? `, the ${z.tickets.length} most recently updated listed` : '';
  return (
    <SectionCard title="Zendesk tickets" subtitle={`${total} not solved${more}. From Zendesk, ${z.pulled_at ? centralTime(z.pulled_at) : 'time unknown'}.`} icon="customer-service-line">
      <p className="ops-muted small mb-2" data-testid="support-zendesk-source">Source: Zendesk. Pulled {z.pulled_at ? centralTime(z.pulled_at) : 'at an unknown time'}. A requester shows as a student only once their Zendesk record is confirmed as the same person.</p>
      {!z.tickets.length ? <p className="ops-muted small mb-0" data-testid="support-zendesk-none">No unsolved Zendesk ticket.</p> : (
        <div className="table-responsive">
          <table className="table table-sm mb-0" data-testid="support-zendesk-tickets">
            <thead><tr><th scope="col">Ticket</th><th scope="col">Requester</th><th scope="col">Status</th><th scope="col">Last update</th></tr></thead>
            <tbody>
              {z.tickets.map((t) => (
                <tr key={t.id} data-testid={`zd-ticket-${t.id}`}>
                  <th scope="row"><a href={t.url} target="_blank" rel="noopener noreferrer">#{t.id}</a> <span className="d-block fw-normal small">{t.subject}</span></th>
                  <td>{t.student ? <Link to={t.student.link}>{t.requester}</Link> : <span>{t.requester} <span className="d-block ops-muted small">Not linked to a student</span></span>}</td>
                  <td>{t.status}</td>
                  <td>{centralTime(t.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

export function SupportView({ data }: { data: SupportPayload }): React.ReactElement {
  const pwa = data.paid_without_access;
  return (
    <div className="ops-support" data-testid="ops-support">
      <p className="small mb-2">Tickets about a student, with payment, enrollment and activation already checked, so the first reply is the right one.</p>
      {data.zendesk.state !== 'connected' && <ZendeskTickets z={data.zendesk} />}
      <p className="small" data-testid="support-rule">{data.rule}</p>
      <SectionCard title="Open tickets" subtitle={`${data.tickets.length} about a student, oldest first. From app.colaberry, ${centralTime(data.generated_at)}.`} icon="customer-service-2-line">
        {!data.tickets.length ? <p className="ops-muted small mb-0" data-testid="support-no-tickets">No open ticket about a student.</p> : (
          <div className="table-responsive">
            <table className="table table-sm mb-0" data-testid="support-tickets">
              <thead><tr><th scope="col">Ticket</th><th scope="col">Student</th><th scope="col">Type</th><th scope="col">Open for</th><th scope="col">Assigned</th><th scope="col">What was checked, and the next step</th></tr></thead>
              <tbody>
                {data.tickets.map((t) => (
                  <tr key={t.id} data-testid={`ticket-${t.number}`}>
                    <th scope="row">#{t.number} <span className="d-block fw-normal small">{t.title}</span></th>
                    <td>{t.student ? <Link to={t.student.link}>{t.student.name}</Link> : <span className="ops-muted">No student on the ticket</span>}</td>
                    <td>{t.type}</td>
                    <td>{t.open_days === 1 ? '1 day' : `${t.open_days} days`}</td>
                    <td>{t.assigned}</td>
                    <td className="small">{t.check ? <CheckLine check={t.check} testId={`ticket-check-${t.number}`} /> : <span className="ops-muted">Not checked: no student on the ticket.</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
      <div className="ops-students-grid mt-3">
        <SectionCard title="Paid, no access" subtitle={`${pwa.count} paid in the last ${pwa.window_days} days without portal access${pwa.count > pwa.students.length ? `, the first ${pwa.students.length} listed` : ''}`} icon="lock-unlock-line">
          {!pwa.students.length ? <p className="ops-muted small mb-0" data-testid="pwa-none">Every paid student has access.</p> : (
            <ul className="list-unstyled small mb-0" data-testid="support-pwa">
              {pwa.students.map((s) => (
                <li key={s.enrollment_id} className="ops-approval">
                  <Link to={s.link}>{s.name}</Link>{s.open_tickets ? <span className="ops-muted"> ({s.open_tickets} open ticket{s.open_tickets === 1 ? '' : 's'}: reply there)</span> : null}
                  <CheckLine check={s.check} testId={`pwa-check-${s.enrollment_id}`} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <div className="d-grid gap-3">
          <SectionCard title="How a paid student without access gets resolved" icon="list-ordered">
            <ol className="small mb-0" data-testid="support-procedure">{data.procedure.map((p) => <li key={p.step}><strong>{p.step}.</strong> {p.does}</li>)}</ol>
          </SectionCard>
          <SectionCard title="By type" icon="pie-chart-line">
            {!data.by_type.length ? <p className="ops-muted small mb-0">No open tickets.</p> : <ul className="list-unstyled small mb-0" data-testid="support-types">{data.by_type.map((b) => <li key={b.type}>{b.type}: {b.n} ({b.share}%)</li>)}</ul>}
          </SectionCard>
        </div>
      </div>
      {data.zendesk.state === 'connected' && <div className="mt-3"><ZendeskTickets z={data.zendesk} /></div>}
    </div>
  );
}

export default function SupportScreen(): React.ReactElement {
  const [data, setData] = useState<SupportPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getSupport().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('support', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="support-error">Support did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status" data-testid="support-loading">Loading support.</p>;
  return <SupportView data={data} />;
}
