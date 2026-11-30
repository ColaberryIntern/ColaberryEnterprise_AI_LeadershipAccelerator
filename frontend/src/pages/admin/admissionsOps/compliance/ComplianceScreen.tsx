import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getCompliance, type CompliancePayload } from '../../../../services/admissionsOpsComplianceApi';
import { useAgentSurface } from '../agent/agentSurface';
import { DocumentsPanel, LetterPanel, RequestForm, StaffPanel } from './CompliancePanels';

/**
 * Compliance (AO7.3, kit demo/Compliance.html). Agency requests with their deadlines counted in Central, invoiced
 * enrollments with their age and whether a payment was found, the documents each student's funding needs (named staff
 * only) and a verification letter built from records with the template from Knowledge. Nothing is sent to an agency.
 */
const STATUS: Record<string, string> = { open: 'Open', waiting_on_student: 'Waiting on the student', letter_drafted: 'Letter drafted', sent: 'Sent', closed: 'Closed' };

export default function ComplianceScreen(): React.ReactElement {
  const [data, setData] = useState<CompliancePayload | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getCompliance().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('compliance', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="compliance-error">Compliance did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status" data-testid="compliance-loading">Loading compliance.</p>;
  const t = data.tiles;
  const students = data.requests.filter((r) => r.student).map((r) => r.student!).filter((s, i, a) => a.findIndex((x) => x.enrollment_id === s.enrollment_id) === i);
  return (
    <div className="ops-compliance" data-testid="ops-compliance">
      <p className="small mb-2">Workforce agency requests with their deadlines, the documents behind them and the invoices still unpaid. Deadlines are counted in Central time.</p>
      <div className="alert alert-secondary small" role="note" data-testid="compliance-not-read">Not read here: {data.not_read.map((n) => `${n.what} (${n.needs})`).join('; ')}.</div>
      <ul className="list-inline small" data-testid="compliance-tiles">
        <li className="list-inline-item"><strong>{t.requests_open}</strong> requests open, {t.overdue} overdue, {t.due_within_4_days} due within 4 days</li>
        <li className="list-inline-item"><strong>{t.deadlines_next_14_days.length}</strong> deadlines in the next 14 days{t.deadlines_next_14_days.length ? ` (${t.deadlines_next_14_days.join(', ')})` : ''}</li>
        <li className="list-inline-item"><strong>{t.documents_missing}</strong> documents missing across {t.documents_students} students</li>
        <li className="list-inline-item"><strong>{t.invoices_unpaid}</strong> invoices unpaid{t.invoices_unpaid ? `, oldest ${t.oldest_unpaid_days} days` : ''}</li>
      </ul>
      <SectionCard title="Agency requests" subtitle="Logged by staff. Overdue and soonest first." icon="government-line">
        {!data.requests.length ? <p className="ops-muted small" data-testid="requests-none">No open agency request.</p> : (
          <div className="table-responsive">
            <table className="table table-sm" data-testid="requests-table">
              <thead><tr><th scope="col">Agency</th><th scope="col">Student</th><th scope="col">What they asked for</th><th scope="col">Received</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>
              <tbody>{data.requests.map((r) => (
                <tr key={r.id} data-testid={`request-${r.id}`} data-days={r.days_left}>
                  <th scope="row">{r.agency}</th><td>{r.student ? <Link to={r.student.link}>{r.student.name}</Link> : r.subject}</td><td>{r.asked}</td><td>{r.received_on}</td>
                  <td className={r.days_left < 0 ? 'text-danger' : undefined}>{r.due_on} <span className="d-block small">{r.due}</span></td><td>{STATUS[r.status] ?? r.status}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <RequestForm onLogged={load} />
      </SectionCard>
      <div className="ops-students-grid mt-3">
        <SectionCard title="Invoiced enrollments" subtitle={`From ${data.invoices.source}. Unpaid first.`} icon="file-list-3-line">
          {!data.invoices.rows.length ? <p className="ops-muted small mb-0" data-testid="invoices-none">No enrollment is paid by invoice.</p> : (
            <ul className="list-unstyled small mb-0" data-testid="invoices-list">
              {data.invoices.rows.map((i) => <li key={i.enrollment_id}><Link to={i.link}>{i.name}</Link>{i.billed_to ? ` (${i.billed_to})` : ''}: invoiced {i.invoiced_on}, {i.age_days} days, {i.payment_found ? 'payment found' : <strong>no payment found: {i.step.toLowerCase()}</strong>}</li>)}
            </ul>
          )}
        </SectionCard>
        <div className="d-grid gap-3">
          <SectionCard title="Missing documents" icon="folder-warning-line"><DocumentsPanel rule={data.documents_rule} /></SectionCard>
          <SectionCard title="Named compliance staff" icon="shield-user-line"><StaffPanel /></SectionCard>
          <SectionCard title="Verification letter" subtitle="Fields fill from attendance and enrollment records; the template comes from Knowledge." icon="mail-check-line"><LetterPanel students={students} /></SectionCard>
        </div>
      </div>
    </div>
  );
}
