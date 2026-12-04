import React, { useCallback, useEffect, useState } from 'react';
import { EmptyState, SectionCard, StatusBadge } from '../shell';
import {
  listOutboundUpcoming, mayaErrorMessage,
  type MayaOutboundUpcoming, type MayaUpcomingRow,
} from '../../../services/mayaConsoleApi';

/**
 * What is coming: everything the brain has prepared that has NOT reached the approval queue.
 *
 * Ali, 2026-12-04: *"Can we have an upcoming category too"*.
 *
 * ## THE HEADER SENTENCE IS THE PANEL, NOT A FOOTNOTE
 *
 * The honest version of this screen leads with whether anything moves these along on its own,
 * because measured against production on 2026-12-04, nothing does. Of the 78 Explorer drafts
 * that exist, not one was written in the hour the nightly render's cron fires: every one was
 * produced by somebody running a render by hand. A draft reaches the queue only inside the run
 * that creates it, and a later run never looks back at an earlier day.
 *
 * So "upcoming" here means PREPARED, not SCHEDULED. If this panel printed 54 rows under the word
 * upcoming and said nothing else, it would be asserting a pipeline that does not run, and the
 * oldest rows on it are backfills of decisions from August.
 *
 * ## AGE IS A COLUMN FOR THE SAME REASON
 *
 * A reviewer should be able to see at a glance that a row is five weeks old rather than infer it
 * from a date. Anything a fortnight old is called out, because at that age the draft describes a
 * person's situation as it was, not as it is.
 *
 * ## NO ROW CONTROL, DELIBERATELY
 *
 * There is nothing to click on a row, and that is two decisions rather than an omission.
 *
 * First, there is no detail read to open: `GET /api/admin/maya/outbound/:id` serves rows from the
 * approval queue, and by definition nothing here is in it, so a button would 404 on every row.
 *
 * Second, this is the surface most likely to grow a "queue this" button, because a list of ready
 * drafts sitting beside an empty approval queue is an obvious invitation. Promotion belongs to
 * the render path, which has a gate on it. A button here would route around that gate, which is
 * the whole thing the approval queue exists to prevent. The refused rows carry the gate's own
 * sentences inline instead, which is the information a reviewer actually needs: those need the
 * copy fixed or the rule changed, not an approval.
 */

function when(iso: string | null): string {
  if (!iso) return '-';
  return `${new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT`;
}

/** A fortnight: past that, the draft describes a situation that has moved on. */
const STALE_DAYS = 14;

function ageLabel(days: number): React.ReactNode {
  const text = days === 0 ? 'today' : days === 1 ? '1 day old' : `${days} days old`;
  return days >= STALE_DAYS
    ? <span className="text-warning fw-semibold">{text}</span>
    : <span className="text-muted">{text}</span>;
}

interface RowsProps {
  rows: MayaUpcomingRow[];
  testId: string;
  showReasons: boolean;
}

function UpcomingRows({ rows, testId, showReasons }: RowsProps) {
  return (
    <div className="table-responsive">
      <table className="table table-hover align-middle mb-0" data-testid={testId}>
        <thead className="table-light">
          <tr>
            <th scope="col">To</th>
            <th scope="col">Subject</th>
            <th scope="col">Age</th>
            <th scope="col">Decided on</th>
            {showReasons && <th scope="col">Why it is held</th>}
            {!showReasons && <th scope="col">Brain snapshot</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="fw-semibold">{row.recipient_masked}</td>
              <td>
                <div>{row.subject}</div>
                <div className="small text-muted">written {when(row.drafted_at)}</div>
              </td>
              <td className="small">{ageLabel(row.age_days)}</td>
              <td className="small text-muted">
                {row.decision_date || 'not recorded'}
                {/* A decision far older than the draft means the draft is a backfill. Stating the
                    two dates side by side is the only way to see that from the screen. */}
              </td>
              {showReasons && (
                <td className="small">
                  {row.refusal_reasons.length === 0 ? (
                    <span className="text-muted">no reason recorded</span>
                  ) : (
                    <ul className="mb-0 ps-3">
                      {row.refusal_reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul>
                  )}
                </td>
              )}
              {!showReasons && (
                <td className="small">
                  {row.brain_snapshot_present
                    ? <span className="text-muted">kept</span>
                    : <span className="text-warning">not kept</span>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function OutboundUpcomingPanel() {
  const [data, setData] = useState<MayaOutboundUpcoming | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await listOutboundUpcoming());
    } catch (err) {
      setError(mayaErrorMessage(err, 'Could not read what is prepared.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const ready = data?.ready_to_queue ?? [];
  const refused = data?.copy_refused ?? [];

  return (
    <SectionCard
      title="What is coming"
      subtitle="Prepared by the brain, not yet in your queue"
      icon="stack-line"
      actions={(
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <i className="ri-refresh-line" aria-hidden="true" /> Refresh
        </button>
      )}
    >
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {loading && <p className="text-muted mb-0">Reading what is prepared...</p>}

      {!loading && data && (
        <>
          {/* The first thing on the panel, always, whichever way it reads. */}
          <div
            className={`alert ${data.promotion.automatic ? 'alert-info' : 'alert-warning'} py-2 small`}
            role="status"
          >
            <strong>{data.promotion.automatic ? 'Running nightly.' : 'Nothing here moves on its own.'}</strong>{' '}
            {data.promotion.explanation}
          </div>

          <div className="d-flex flex-wrap gap-3 small mb-3">
            <span><strong>{data.totals.ready_to_queue}</strong> drafted and waiting</span>
            <span><strong>{data.totals.copy_refused}</strong> held by the copy gate</span>
            <span className="text-muted">|</span>
            <span>
              <strong>{data.not_drafted.count}</strong> decided with no message written
              <span className="text-muted"> (last {data.not_drafted.window_days} days)</span>
            </span>
            {data.totals.oldest_age_days !== null && (
              <span className={data.totals.oldest_age_days >= STALE_DAYS ? 'text-warning fw-semibold' : 'text-muted'}>
                oldest is {data.totals.oldest_age_days} days old
              </span>
            )}
          </div>

          {ready.length === 0 && refused.length === 0 && (
            <EmptyState
              icon="stack-line"
              title="Nothing is prepared and waiting"
              description="When a draft render writes a message that does not go straight into your queue, it appears here."
            />
          )}

          {ready.length > 0 && (
            <>
              <h3 className="h6 mb-2">
                Drafted and waiting <StatusBadge label="passed the copy gate" tone="success" />
              </h3>
              <UpcomingRows rows={ready} testId="outbound-upcoming-table" showReasons={false} />
            </>
          )}

          {refused.length > 0 && (
            <>
              <h3 className="h6 mb-2 mt-4">
                Held by the copy gate <StatusBadge label="needs the copy fixed" tone="warning" />
              </h3>
              <p className="small text-muted mb-2">
                The brain chose these and wrote them, and the gate refused the wording. They are not
                waiting on your approval; they are waiting on the copy or the rule.
              </p>
              <UpcomingRows rows={refused} testId="outbound-refused-table" showReasons />
            </>
          )}

          {data.not_drafted.by_date.length > 0 && (
            <>
              <h3 className="h6 mb-2 mt-4">Decided, with no message written</h3>
              <p className="small text-muted mb-2">
                The brain reached a decision for these people and no message was ever composed, so
                there is nothing to approve and nothing to read.
              </p>
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0" data-testid="outbound-notdrafted-table">
                  <thead className="table-light">
                    <tr>
                      <th scope="col">Day</th>
                      <th scope="col" className="text-end">Decided</th>
                      <th scope="col" className="text-end">Written</th>
                      <th scope="col" className="text-end">No message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.not_drafted.by_date.map((day) => (
                      <tr key={day.decision_date}>
                        <td className="small">{day.decision_date}</td>
                        <td className="small text-end">{day.decided}</td>
                        <td className="small text-end">{day.drafted}</td>
                        <td className="small text-end fw-semibold">
                          {Math.max(0, day.decided - day.drafted)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </SectionCard>
  );
}
