import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { getPayments, type PaymentsPayload, type PaymentsSide } from '../../../../services/admissionsOpsPaymentsApi';
import { useAgentSurface } from '../agent/agentSurface';
import { OPS_BASE, screenHref } from '../screens';
import { SOURCE_NAME } from '../students/StudentsTable';
import { centralTime } from '../today/todayFormat';

/**
 * Payments (AO6.3, kit demo/Payments.html). Each system stays the record for its own field; each check compares two and
 * shows both values and both sources. A side that could not be read says so instead of a number. Failed recurring
 * payments carry one suggested step. Refunds, recalls and extensions only ever wait in Approvals. No card or bank detail
 * is ever shown, and nothing here writes to a payment system.
 */
const RESULT: Record<string, string> = { matches: 'Matches', mismatch: 'Mismatch', needs: 'Not checked', could_not_check: 'Could not check' };
const side = (s: PaymentsSide) => `${SOURCE_NAME[s.system] ?? s.system}: ${s.state === 'ok' ? (s.value === null ? s.label : `${s.value} ${s.label.charAt(0).toLowerCase()}${s.label.slice(1)}`) : s.state === 'down' ? 'did not answer' : 'not read'}`;

export function PaymentsView({ data }: { data: PaymentsPayload }): React.ReactElement {
  return (
    <div className="ops-payments" data-testid="ops-payments">
      <p className="small mb-2">Memberships, legacy contracts and direct arrangements in one view. Transactions and statuses only: card and bank details are never shown. <Link to={screenHref('tfcAudit')}>TFC audit</Link></p>
      <SectionCard title="Reconciliation" subtitle="Each system stays the record for its own field. This compares them." icon="git-compare-line">
        <div className="table-responsive">
          <table className="table table-sm mb-0" data-testid="payments-checks">
            <thead><tr><th scope="col">Check</th><th scope="col">What the systems say</th><th scope="col">Result</th></tr></thead>
            <tbody>
              {data.checks.map((c) => (
                <tr key={c.id} data-testid={`check-${c.id}`} data-result={c.result}>
                  <th scope="row">{c.label}<span className="d-block ops-muted small">pulled {centralTime(c.pulled_at)}</span></th>
                  <td>{[c.left, c.right].map((s, k) => (
                    <span key={k} className="d-block">{side(s)}{s.state === 'ok' && s.note ? <small className="d-block text-muted" data-testid={`side-note-${c.id}-${k}`}>{s.note}</small> : null}</span>
                  ))}</td>
                  <td>
                    <strong>{RESULT[c.result]}</strong><span className="d-block small">{c.detail}</span>
                    {c.exceptions.length > 0 && (
                      <ul className="small mb-0 ps-3" data-testid={`exceptions-${c.id}`}>
                        {c.exceptions.slice(0, 10).map((e) => <li key={e.label}>{e.ref ? <Link to={`${OPS_BASE}/students/${encodeURIComponent(e.ref)}`}>{e.label}</Link> : e.label}</li>)}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
      <div className="ops-students-grid mt-3">
        <SectionCard title="Failed recurring payments" subtitle="As PaySimple reported them, with one suggested step." icon="error-warning-line">
          {!data.failures.length ? <p className="ops-muted small mb-0" data-testid="failures-none">No recurring payment is past due.</p> : (
            <ul className="list-unstyled small mb-0" data-testid="payments-failures">
              {data.failures.map((f) => (
                <li key={f.enrollment_id} className="ops-approval">
                  <Link to={f.link}>{f.name}</Link> <span className="ops-muted">({f.plan})</span>
                  <span className="d-block">{f.what_happened}, last recorded {centralTime(f.last_attempt)}. <strong>Suggested: {f.step}.</strong></span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <div className="d-grid gap-3">
          <SectionCard title="Needs a decision before anything moves" icon="shield-check-line">
            {!data.waiting_on_approval.length ? <p className="ops-muted small mb-1">Nothing waiting.</p> : (
              <ul className="small mb-1" data-testid="payments-waiting">{data.waiting_on_approval.map((w) => <li key={w.id}>{w.kind} (level {w.level}), {centralTime(w.created_at)}</li>)}</ul>
            )}
            <p className="ops-muted small mb-1">{data.rule}</p>
            <Link className="small" to={screenHref('approvals')}>Open Approvals</Link>
          </SectionCard>
          <SectionCard title="Who is on which plan" subtitle={`${data.plan_mix.total} paying accounts`} icon="pie-chart-line">
            <ul className="list-unstyled small mb-1" data-testid="payments-plans">{data.plan_mix.plans.map((p) => <li key={p.plan}>{p.label}: {p.n} ({p.share}%)</li>)}</ul>
            <p className="ops-source-line small mb-0">{SOURCE_NAME[data.plan_mix.source] ?? data.plan_mix.source}, pulled {centralTime(data.plan_mix.pulled_at)}.</p>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

export default function PaymentsScreen(): React.ReactElement {
  const [data, setData] = useState<PaymentsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); getPayments().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  useAgentSurface('payments', () => ({ sources: [] }));
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="payments-error">Payments did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div>;
  if (!data) return <p className="ops-muted" role="status" data-testid="payments-loading">Loading payments.</p>;
  return <PaymentsView data={data} />;
}
