import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, SectionCard, StatusBadge } from '../shell';
import {
  listOutboundHistory, mayaErrorMessage,
  type MayaOutboundHistoryRow, type MayaOutboundHistoryTotals,
} from '../../../services/mayaConsoleApi';
import { recipientPersonPath } from './recipientRef';
// One Central-time formatter for every outbound surface; see outboundTime.ts.
import { when } from './outboundTime';

/**
 * What already happened: every decided message, clickable, with the gap between sends.
 *
 * Ali, 2026-12-04: *"I should be able to click and see also past emails that have been sent and
 * all the reasoning and explanation etc... for everyone just as I see when I open now."*
 *
 * ## CLICKING ONE OPENS THE SAME PANEL A PENDING MESSAGE OPENS
 *
 * Deliberately the same, not a second read-only variant. `GET /api/admin/maya/outbound/:id` is a
 * lookup by id with no status filter, so it already serves a sent row with the full body, the
 * brain snapshot, the Governor decision and now the confidence breakdown. Reusing it means the
 * explanation of a sent message cannot drift away from the explanation of a pending one, which it
 * certainly would if there were two projections to keep in step.
 *
 * The decision controls are not rendered for a decided message: the server refuses any row that
 * is not `pending_approval`, and showing buttons that are guaranteed to 409 would be a worse
 * answer than not showing them.
 *
 * ## THE GAP COLUMN IS THE EVIDENCE, NOT DECORATION
 *
 * It exists because the pacing rule came from four real timestamps whose gaps were 4m24s, 32s and
 * 44s. A reviewer checking whether pacing is actually working should be able to read that off the
 * screen rather than subtracting timestamps by eye.
 */

function statusTone(status: string): 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'sent') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'rejected' || status === 'expired' || status === 'withdrawn') return 'warning';
  return 'neutral';
}

/** A gap under the floor is called out, because that is the thing the rule was added to stop. */
function gapLabel(minutes: number | null): React.ReactElement {
  if (minutes === null) {
    // NOT "0 minutes" and not a dash with no explanation: null means it was not measured here.
    return <span className="text-muted" title="Not measured on this page">not measured</span>;
  }
  const text = minutes < 1 ? `${Math.round(minutes * 60)}s` : `${minutes}m`;
  return minutes < 5
    ? <span className="text-warning-emphasis fw-medium" title="Closer together than the 5-minute floor">{text}</span>
    : <span className="text-muted">{text}</span>;
}

export default function OutboundHistoryPanel({
  onOpen, openId, renderOpen,
}: {
  /** Toggles the one message, through the same detail read the pending queue uses. */
  onOpen: (id: string) => void;
  /**
   * The id of the message the parent currently holds open, or null. This panel does not own that
   * state: one value is shared with the pending queue above, which is what makes "only one open
   * at a time" true across both tables rather than true within each one.
   */
  openId: string | null;
  /** The parent's rendered detail panel, drawn in an expanded row under the matching row. */
  renderOpen: () => React.ReactNode;
}): React.ReactElement {
  const [rows, setRows] = useState<MayaOutboundHistoryRow[]>([]);
  const [totals, setTotals] = useState<MayaOutboundHistoryTotals | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onlyStatus, setOnlyStatus] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listOutboundHistory(onlyStatus ? { status: onlyStatus } : {});
      setRows(res.history);
      setTotals(res.totals);
      setError(null);
    } catch (e) {
      setError(mayaErrorMessage(e, 'Could not read what was already decided.'));
    } finally {
      setLoading(false);
    }
  }, [onlyStatus]);

  useEffect(() => { void load(); }, [load]);

  return (
    <SectionCard
      title="What already happened"
      icon="history-line"
      className="mt-4"
      subtitle="Every message that was decided. Click one to see the same reasoning you get before you approve."
      actions={(
        <div className="d-flex gap-2">
          <select
            className="form-select form-select-sm"
            style={{ maxWidth: 160 }}
            value={onlyStatus}
            onChange={(e) => setOnlyStatus(e.target.value)}
            aria-label="Filter by what was decided"
          >
            <option value="">Everything decided</option>
            <option value="sent">Sent</option>
            <option value="rejected">Rejected</option>
            <option value="failed">Failed</option>
            <option value="expired">Expired</option>
          </select>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void load()} disabled={loading}>
            <i className="ri-refresh-line" aria-hidden="true" /> Refresh
          </button>
        </div>
      )}
    >
      {error && <div className="alert alert-danger" role="alert">{error}</div>}

      {totals && (
        <div className="d-flex flex-wrap gap-3 small mb-3">
          <span><strong>{totals.sent}</strong> sent</span>
          <span><strong>{totals.rejected}</strong> rejected</span>
          <span><strong>{totals.failed}</strong> failed</span>
          <span><strong>{totals.expired}</strong> expired</span>
          <span className="text-muted">|</span>
          <span><strong>{totals.decided_by_human}</strong> decided by a person</span>
          {/* Printed even when it is zero, and that is the point: "nothing has gone out without a
              person" is the single most important fact on this screen, and a number that only
              appears once it is non-zero cannot state it. */}
          <span className={totals.decided_by_automation > 0 ? 'text-danger fw-semibold' : 'text-muted'}>
            <strong>{totals.decided_by_automation}</strong> sent without a person
          </span>
        </div>
      )}

      {loading && <p className="text-muted mb-0">Reading the history...</p>}
      {!loading && rows.length === 0 && (
        <EmptyState
          icon="inbox-line"
          title="Nothing has been decided yet"
          description="Once a message is approved or rejected it appears here, with its full reasoning."
        />
      )}

      {!loading && rows.length > 0 && (
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0" data-testid="outbound-history-table">
            <thead className="table-light">
              <tr>
                <th scope="col">To</th>
                <th scope="col">Subject</th>
                <th scope="col">What happened</th>
                <th scope="col">Who decided</th>
                <th scope="col">Sent at</th>
                <th scope="col">Gap</th>
                <th scope="col" className="text-end">Open</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <React.Fragment key={row.id}>
                <tr className={openId === row.id ? 'table-active' : undefined}>
                  <td>
                    {recipientPersonPath(row.recipient_ref) ? (
                      <Link className="fw-semibold" to={recipientPersonPath(row.recipient_ref) as string}>
                        {row.recipient_display || row.recipient_masked}
                      </Link>
                    ) : (
                      <div className="fw-semibold">{row.recipient_display || row.recipient_masked}</div>
                    )}
                    <div className="small text-muted font-monospace">{row.recipient_ref}</div>
                  </td>
                  <td>
                    <div>{row.subject || <span className="text-muted">no subject</span>}</div>
                    <div className="small text-muted font-monospace">{row.capability}</div>
                  </td>
                  <td>
                    <StatusBadge label={row.status.replace(/_/g, ' ')} tone={statusTone(row.status)} />
                    {row.failure_reason && (
                      <div className="small text-danger">{row.failure_reason}</div>
                    )}
                    {row.decision_note && (
                      <div className="small text-muted">{row.decision_note}</div>
                    )}
                  </td>
                  <td className="small">
                    {row.decided_by_kind === 'human' && <span>{row.decided_by}</span>}
                    {row.decided_by_kind === 'automation' && (
                      <span className="text-danger fw-semibold">the automation, not a person</span>
                    )}
                    {row.decided_by_kind === 'nobody' && <span className="text-muted">nobody</span>}
                    <div className="text-muted">{when(row.decided_at)}</div>
                  </td>
                  <td className="small text-muted">{when(row.delivered_at)}</td>
                  <td className="small">{gapLabel(row.gap_minutes_since_previous_send)}</td>
                  <td className="text-end">
                    {/* The only control on a history row, and it decides nothing: it opens the
                        same detail read the pending queue uses. A toggle, so it stays one
                        control once the row is expanded. */}
                    <button
                      type="button"
                      className="btn btn-outline-secondary btn-sm"
                      onClick={() => onOpen(row.id)}
                      aria-expanded={openId === row.id}
                    >
                      {openId === row.id ? 'Close' : 'Open'}
                    </button>
                  </td>
                </tr>
                {openId === row.id && (
                  <tr className="table-active" data-testid="outbound-open-row">
                    <td colSpan={7} className="p-0">
                      {renderOpen()}
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}
