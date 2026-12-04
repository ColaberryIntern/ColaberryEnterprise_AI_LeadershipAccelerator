import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, SectionCard, StatusBadge } from '../shell';
import {
  approveOutboundMessage, getOutboundMessage, listOutboundQueue, mayaErrorMessage,
  rejectOutboundMessage, type MayaOutboundDetail, type MayaOutboundSummary,
} from '../../../services/mayaConsoleApi';
import { SnapshotDetails } from '../../explorerGrowth/BrainTab';
import OutboundBodyView from './OutboundBodyView';
import ExplorerDecisionPanel from './ExplorerDecisionPanel';
import RecipientLinks from './RecipientLinks';
import ConfidencePanel from './ConfidencePanel';
import PacingNotice from './PacingNotice';
import OutboundHistoryPanel from './OutboundHistoryPanel';
import OutboundUpcomingPanel from './OutboundUpcomingPanel';
import AutomationControlsPanel from './AutomationControlsPanel';
import { recipientPersonPath } from './recipientRef';

/**
 * "Outbound approvals". Every message the agent composed for a real person, waiting on a
 * decision. One message at a time.
 *
 * Ali's choice, 13 Nov 2026, from four options: *on, outbound held for your approval.* She is
 * switched on and her in-product surfaces are live, and every message she writes for a real
 * person stops here until he reads that exact message and says yes.
 *
 * ── RELOCATED, NOT REWRITTEN (2026-11-15) ───────────────────────────────────
 *
 * This shipped on 2026-11-15 as a standalone page at `/admin/outbound-approvals`. Ali, the same
 * day: "I'm curious as to why you didn't integrate into the current agent system". He was right -
 * the agent workspace already had an Email tab, a Tools & access tab and an enable control, and
 * this page was a second place to look. The body below is the page's own render, moved verbatim:
 * same markup, same handlers, same copy. What was dropped is the `PageHeader` and its breadcrumb,
 * because the workspace supplies that chrome. `AdminOutboundApprovalsPage.tsx` no longer exists;
 * its route is a redirect into this tab.
 *
 * ── THE GATE DID NOT MOVE WITH THE SCREEN ───────────────────────────────────
 *
 * This tab sits beside the Email tab, whose routes are `requireAgentManagerOrAdmin()`. These
 * calls still go to `/api/admin/maya/outbound/*`, where approve is `requireCoryAuthorized` and
 * reject is `requireAdmin`. Folding the surface in must not fold in the weaker gate: an agent
 * manager who may approve an email DRAFT (which, on that tab, deliberately does not send) must
 * not thereby gain the ability to approve a message that goes out on the click. Widening is
 * Ali's; narrowing is any admin's.
 *
 * ## THERE IS NO BULK APPROVE ON THIS SCREEN, AND THAT IS THE FEATURE
 *
 * Not a checkbox column, not an "approve all", not an approve button on a list row. The queue
 * rows carry an OPEN button and nothing else, so a decision cannot be made from a subject line.
 * `AgentOutboundTab.test.tsx` asserts it by counting controls, because this is exactly the
 * property that would be lost to a well-meaning tidy-up - and the tidy-up most likely to happen
 * now is "make this look like the Email tab next door", which renders its whole queue with an
 * Approve and a Discard on every row.
 *
 * The reason is a measured one rather than a principle. `approvalRequestTimeoutJob.ts` approved
 * every expired pending row on a fifteen-minute cron, and `reeseOutreachHolds.ts` records what
 * that cost: 851 replayed DMs to 52 students between 7 Oct and 12 Nov 2026, one student 37 times.
 * A bulk button is the same decision made by a human in one click instead of by a timer.
 *
 * ## HOW THE BODY IS SHOWN  (amended 2026-12-04)
 *
 * This section used to say the body is shown as source and never rendered, on two grounds: the
 * review has to be of the bytes that will actually leave, and content the agent composed should
 * not become live markup inside the admin app.
 *
 * The second ground still holds and is still enforced. The first did not survive contact with a
 * real review: Ali, reading five queued Explorer emails, "I need a format that shows me what it
 * will actually look like." Approving HTML nobody has seen rendered is not a stricter review than
 * approving a rendered one, it is a less informed one, and the reviewer is the last gate before a
 * real learner receives this.
 *
 * So `OutboundBodyView` now offers both, defaulting to the render for email. The render goes into
 * an iframe with `sandbox=""` and `srcDoc` - never `dangerouslySetInnerHTML` - so agent-composed
 * markup cannot run scripts, reach this document, read the admin session, submit a form or
 * navigate. The bytes view and the body hash stay one click away, so the source review that was
 * always possible is still possible.
 *
 * ## WHAT THE SERVER STILL REFUSES AFTER A CLICK HERE
 *
 * Four things, each with its own sentence shown verbatim: the body changed since it was composed,
 * the message is no longer awaiting a decision, the decider is not a person we hold a record of,
 * and the provider would not take it. The last one is NOT retried, here or anywhere.
 */

function when(iso: string | null): string {
  if (!iso) return '-';
  return `${new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT`;
}

/** Days from now, floored. Negative means it already expired and is no longer sendable. */
function daysLeft(iso: string): number {
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86400000);
}

export default function AgentOutboundTab(): React.ReactElement {
  const [queue, setQueue] = useState<MayaOutboundSummary[]>([]);
  const [open, setOpen] = useState<MayaOutboundDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listOutboundQueue();
      setQueue(res.pending);
      setError(null);
    } catch (e) {
      setError(mayaErrorMessage(e, 'Could not read the outbound queue.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openOne = useCallback(async (id: string) => {
    setOpening(true);
    setOutcome(null);
    setNote('');
    try {
      setOpen(await getOutboundMessage(id));
      setError(null);
    } catch (e) {
      setError(mayaErrorMessage(e, 'Could not read that message.'));
    } finally {
      setOpening(false);
    }
  }, []);

  /**
   * One decision, on the one message on screen. The id comes from the opened message rather than
   * from a row, so there is no path on this tab that decides something the reader did not read.
   */
  const decide = useCallback(async (verb: 'approve' | 'reject') => {
    if (!open) return;
    setBusy(true);
    try {
      const res = verb === 'approve'
        ? await approveOutboundMessage(open.id, note.trim() || undefined)
        : await rejectOutboundMessage(open.id, note.trim());
      setOutcome({
        ok: true,
        text: verb === 'approve'
          ? `Sent. The message is ${res.status}.`
          : `Rejected. Nothing was sent.`,
      });
      setOpen(null);
      await load();
    } catch (e) {
      // The server's own sentence, not a generic failure: "this message changed after it was
      // composed", "this message is sent, not awaiting approval", "delivery failed, nothing was
      // sent" each tell the reader a different thing to do next.
      setOutcome({ ok: false, text: mayaErrorMessage(e, 'The decision was refused. Nothing was sent.') });
    } finally {
      setBusy(false);
    }
  }, [open, note, load]);

  /**
   * Only a message still awaiting a decision gets decision controls.
   *
   * The history panel below opens decided messages through the SAME detail read, which is the
   * point of reusing it, and the server refuses any decision on a row that is not
   * `pending_approval`. Rendering Approve and Reject on a sent message would offer two buttons
   * guaranteed to answer 409, which is a worse answer than not offering them.
   */
  const awaitingDecision = open?.status === 'pending_approval';

  return (
    <div>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {outcome && (
        <div className={`alert ${outcome.ok ? 'alert-success' : 'alert-warning'}`} role="status">
          {outcome.text}
        </div>
      )}

      <SectionCard
        title={`Waiting for you${queue.length ? ` (${queue.length})` : ''}`}
        icon="time-line"
        subtitle="Open a message to read it. There is no way to decide one from this list, on purpose."
        actions={(
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void load()} disabled={loading}>
            <i className="ri-refresh-line" aria-hidden="true" /> Refresh
          </button>
        )}
      >
        {/* Said on the surface because this tab sits directly below "Email", where approving a
            draft deliberately does NOT send it. Two adjacent queues whose Approve buttons mean
            opposite things is a trap, so each one says which it is. */}
        <p className="small text-muted">
          Approving here <strong>sends the message</strong>. That is the difference between this
          tab and Email, where approving a draft records a decision and sends nothing.
        </p>

        {loading && <p className="text-muted mb-0">Loading the queue...</p>}
        {!loading && queue.length === 0 && (
          <EmptyState
            icon="checkbox-circle-line"
            title="Nothing is waiting"
            description="No messages for a real person need a decision."
          />
        )}
        {!loading && queue.length > 0 && (
          <div className="table-responsive">
            {/* The test id exists so `AgentOutboundTab.test.tsx` can count the controls on a
                QUEUE row specifically. There are two tables on this screen now - this one and the
                history below - and a `tbody button` count across both would pass while an approve
                button sat on a queue row, which is the exact property that test defends. */}
            <table className="table table-hover align-middle mb-0" data-testid="outbound-queue-table">
              <thead className="table-light">
                <tr>
                  <th scope="col">To</th>
                  <th scope="col">Subject</th>
                  <th scope="col">What composed it</th>
                  <th scope="col">Composed</th>
                  <th scope="col">Expires</th>
                  <th scope="col" className="text-end">Review</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((row) => {
                  const left = daysLeft(row.expires_at);
                  return (
                    <tr key={row.id}>
                      <td>
                        {/* Ali's standing rule (2026-09-09): a person's name in the admin app
                            links to their 360. recipientPersonPath returns null for the ref
                            shapes that have no profile, and then this stays plain text rather
                            than becoming a link that 404s. */}
                        {recipientPersonPath(row.recipient_ref) ? (
                          <Link
                            className="fw-semibold"
                            to={recipientPersonPath(row.recipient_ref) as string}
                          >
                            {row.recipient_display || row.recipient_masked}
                          </Link>
                        ) : (
                          <div className="fw-semibold">{row.recipient_display || row.recipient_masked}</div>
                        )}
                        <div className="small text-muted font-monospace">{row.recipient_ref}</div>
                      </td>
                      <td>
                        <div>{row.subject || <span className="text-muted">no subject</span>}</div>
                        <div className="small text-muted">{row.body_preview}</div>
                      </td>
                      <td>
                        <div className="small font-monospace">{row.composed_by}</div>
                        <div className="small text-muted">{row.capability}</div>
                      </td>
                      <td className="small text-muted">{when(row.created_at)}</td>
                      <td className="small">
                        {left <= 0
                          ? <StatusBadge label="expiring" tone="danger" />
                          : <span className="text-muted">{left} day{left === 1 ? '' : 's'}</span>}
                      </td>
                      <td className="text-end">
                        {/* The ONLY control on a queue row. No checkbox, no approve, no reject:
                            a decision requires opening the message and reading it. */}
                        <button
                          type="button"
                          className="btn btn-outline-primary btn-sm"
                          onClick={() => void openOne(row.id)}
                          disabled={opening}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {open && (
        <SectionCard
          // A message opened from the history below is already decided, so the heading must not
          // call it a decision. Same panel, same reasoning, different question being answered.
          title={awaitingDecision ? 'One message, for your decision' : 'One message, already decided'}
          icon="draft-line"
          className="mt-4"
          actions={<StatusBadge label={open.status.replace(/_/g, ' ')} tone={awaitingDecision ? 'warning' : undefined} />}
        >
          <dl className="row small mb-3">
            <dt className="col-sm-3">To</dt>
            <dd className="col-sm-9">
              {open.recipient_display ? `${open.recipient_display} ` : ''}
              <span className="font-monospace">{open.recipient_masked}</span>
              <span className="text-muted ms-2">({open.recipient_ref})</span>
              {/* Their 360, and their own portal account read-only, without leaving the
                  decision. Both can be absent, and say so rather than offering a dead control. */}
              <RecipientLinks
                recipientRef={open.recipient_ref}
                enrollmentId={open.enrollment_id ?? null}
              />
            </dd>
            <dt className="col-sm-3">Channel</dt>
            <dd className="col-sm-9">{open.channel}</dd>
            <dt className="col-sm-3">Subject</dt>
            <dd className="col-sm-9">{open.subject || <span className="text-muted">no subject</span>}</dd>
            <dt className="col-sm-3">Composed by</dt>
            <dd className="col-sm-9">
              <span className="font-monospace">{open.composed_by}</span>
              <span className="text-muted ms-2">capability {open.capability}</span>
            </dd>
            <dt className="col-sm-3">Composed at</dt>
            <dd className="col-sm-9">{when(open.created_at)}</dd>
            <dt className="col-sm-3">Trace</dt>
            <dd className="col-sm-9 font-monospace text-muted">{open.correlation_id}</dd>
          </dl>

          <OutboundBodyView body={open.body} bodyHash={open.body_hash} channel={open.channel} />

          {/* Whether this click will work right now, and the whole schedule behind that answer.
              Shown only while a decision is still possible: on a sent message the pacing verdict
              is a measurement of the present, which says nothing about a send that already
              happened. Advisory here; re-measured at the click, and that one decides. */}
          {awaitingDecision && open.pacing && <PacingNotice pacing={open.pacing} />}

          {/* The composed confidence, with its inputs. Shown for a decided message too, because
              "what did the system think when it sent this" is the question the history exists to
              answer. */}
          {open.confidence && <ConfidencePanel confidence={open.confidence} />}

          {/* The Governor decision that chose this person and this action: state, scores, overlays,
              what it weighed and what it passed over. Shown ABOVE the brain snapshot because "why
              this person" is the question a reviewer has first, and the snapshot answers "what did
              it write with" second. */}
          {open.explorer_decision && <ExplorerDecisionPanel decision={open.explorer_decision} />}

          {/* OH1o: an Explorer Growth email shows what the brain passed (profile, content piece, memory,
              screen result, overlap), recorded on its draft when it was written. */}
          {open.explorer_snapshot && (
            <div className="border rounded p-3 mt-2">
              <div className="small fw-semibold mb-1">What the brain passed (Explorer Growth)</div>
              <SnapshotDetails s={open.explorer_snapshot} />
            </div>
          )}

          {awaitingDecision ? (
            <>
              <label className="form-label small fw-medium mt-3" htmlFor="maya-decision-note">
                Note (required to reject)
              </label>
              <textarea
                id="maya-decision-note"
                className="form-control form-control-sm"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />

              <div className="d-flex gap-2 mt-3">
                {/* NOT disabled by the pacing verdict above, deliberately. The verdict can be
                    seconds stale, and a disabled button reads as "this message is broken" rather
                    than "this message is early". The server refuses and says when it will work. */}
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void decide('approve')} disabled={busy}>
                  {busy ? 'Working...' : 'Approve and send this message'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline-danger btn-sm"
                  onClick={() => void decide('reject')}
                  disabled={busy || note.trim().length < 3}
                >
                  Reject
                </button>
                <button type="button" className="btn btn-link btn-sm ms-auto" onClick={() => setOpen(null)} disabled={busy}>
                  Close without deciding
                </button>
              </div>
            </>
          ) : (
            <div className="d-flex gap-2 mt-3 align-items-center">
              <span className="small text-muted">
                This message is {open.status.replace(/_/g, ' ')}
                {open.decided_by ? ` — decided by ${open.decided_by}` : ''}
                . There is nothing left to decide.
              </span>
              <button type="button" className="btn btn-link btn-sm ms-auto" onClick={() => setOpen(null)}>
                Close
              </button>
            </div>
          )}
        </SectionCard>
      )}

      {/* What already happened, and what the rules are. Both read-only, both below the queue,
          because the question "what is waiting for me" comes before "what did she already do". */}
      {/* Order is the reading order Ali asked for: what is waiting on him (the queue above), then
          what is coming, then what already happened, then the controls. "What is coming" sits
          above the history because it is the only one of the three that is about the future. */}
      <OutboundUpcomingPanel />
      <OutboundHistoryPanel onOpen={(id) => void openOne(id)} />
      <AutomationControlsPanel />
    </div>
  );
}
