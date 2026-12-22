import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, SectionCard, StatusBadge } from '../shell';
import {
  approveOutboundMessage, getOutboundMessage, listOutboundQueue, mayaErrorMessage,
  rejectOutboundMessage, type MayaOutboundDetail, type MayaOutboundSummary,
} from '../../../services/mayaConsoleApi';
import OutboundDecisionPanel from './OutboundDecisionPanel';
import OutboundHistoryPanel from './OutboundHistoryPanel';
import OutboundUpcomingPanel from './OutboundUpcomingPanel';
import AutomationControlsPanel from './AutomationControlsPanel';
import MayaAutoApprovePanel from './MayaAutoApprovePanel';
import { recipientPersonPath } from './recipientRef';
import { daysLeft, when } from './outboundTime';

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
 *
 * ## THE OPENED MESSAGE EXPANDS IN PLACE  (2026-12-04)
 *
 * The detail used to render after the whole table, so opening row eight scrolled row eight off
 * the screen. Ali: "when clicking open it should open right below it - I dont want to have to
 * scroll down to find it and when a message is approved, it should collapse. Only one open at a
 * time." It now renders in an expanded row directly beneath the row that was clicked, in BOTH
 * tables - the queue here and the history below - and the markup itself lives in
 * `OutboundDecisionPanel.tsx`.
 *
 * "Only one open at a time" is structural rather than enforced: `open` is a single detail, not a
 * set, and a row expands only when its own id matches, so a second row cannot be open without
 * the first one closing. Open is a toggle, so the same button closes what it opened.
 */

/**
 * One page of the queue. 50 matches the route's own default, so the first request a browser
 * makes is the one the backend was already tuned for, and the route's hard ceiling is 200.
 */
const PAGE_SIZE = 50;

export default function AgentOutboundTab(): React.ReactElement {
  const [queue, setQueue] = useState<MayaOutboundSummary[]>([]);
  const [open, setOpen] = useState<MayaOutboundDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  /**
   * The size of the whole queue, and where this page starts in it - added 2026-12-05.
   *
   * The tab previously held neither. It asked for the default page and titled itself with
   * `queue.length`, so on a queue of 802 it read "Waiting for you (50)" and there was no
   * control, and no number, that would have told the reader otherwise.
   */
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);

  const load = useCallback(async (at: number) => {
    setLoading(true);
    try {
      const res = await listOutboundQueue(PAGE_SIZE, at);
      setQueue(res.pending);
      setTotal(res.total);
      setOffset(res.offset);
      setError(null);
    } catch (e) {
      setError(mayaErrorMessage(e, 'Could not read the outbound queue.'));
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Deciding a message removes it from the queue, which shifts every row after it back by one.
   * Reloading the SAME offset would then skip a message, so after a decision the page reloads
   * from a position clamped to what is left. Skipping a message is the failure that matters
   * here: an unreviewed message is indistinguishable from a reviewed one once it scrolls past.
   */
  const reload = useCallback(() => {
    void load(Math.max(0, Math.min(offset, Math.max(0, total - 1))));
  }, [load, offset, total]);

  useEffect(() => { void load(0); }, [load]);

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
   * The row control is a toggle: clicking Open on the row that is already expanded closes it
   * without a second read of the message.
   *
   * It is also what makes "only one open at a time" cost nothing to maintain. `open` holds one
   * detail, every row tests `open?.id === row.id` before expanding, so opening a second row
   * replaces the first rather than adding to it. There is no collection of open rows to keep
   * consistent and so no way for two to be open at once.
   */
  const toggleOne = useCallback(async (id: string) => {
    if (open?.id === id) {
      setOpen(null);
      setNote('');
      return;
    }
    await openOne(id);
  }, [open, openOne]);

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
      reload();
    } catch (e) {
      // The server's own sentence, not a generic failure: "this message changed after it was
      // composed", "this message is sent, not awaiting approval", "delivery failed, nothing was
      // sent" each tell the reader a different thing to do next.
      setOutcome({ ok: false, text: mayaErrorMessage(e, 'The decision was refused. Nothing was sent.') });
    } finally {
      setBusy(false);
    }
  }, [open, note, reload]);

  /**
   * The opened message, drawn wherever its own row is. Both tables call this, and only the one
   * holding the matching row ever renders it, so the panel exists once on the screen.
   */
  const renderOpen = useCallback((): React.ReactNode => (
    open && (
      <OutboundDecisionPanel
        detail={open}
        note={note}
        busy={busy}
        onNoteChange={setNote}
        onDecide={(verb) => void decide(verb)}
        onClose={() => setOpen(null)}
      />
    )
  ), [open, note, busy, decide]);

  return (
    <div>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {outcome && (
        <div className={`alert ${outcome.ok ? 'alert-success' : 'alert-warning'}`} role="status">
          {outcome.text}
        </div>
      )}

      <SectionCard
        title={`Waiting for you${total ? ` (${total})` : ''}`}
        icon="time-line"
        subtitle="Open a message to read it. There is no way to decide one from this list, on purpose."
        actions={(
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => reload()} disabled={loading}>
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
                  const expanded = open?.id === row.id;
                  return (
                    <React.Fragment key={row.id}>
                    <tr className={expanded ? 'table-active' : undefined}>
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
                            a decision requires opening the message and reading it. It toggles,
                            so this is still one control on the row once the row is expanded
                            rather than an Open beside a Close. */}
                        <button
                          type="button"
                          className="btn btn-outline-primary btn-sm"
                          onClick={() => void toggleOne(row.id)}
                          disabled={opening}
                          aria-expanded={expanded}
                        >
                          {expanded ? 'Close' : 'Open'}
                        </button>
                      </td>
                    </tr>
                    {/* Directly beneath the row it belongs to, which is the whole point: the
                        reviewer keeps his place in the queue while reading the message. */}
                    {expanded && (
                      /* The test id carries the assertion that this row sits where it does.
                         "The panel exists somewhere on the screen" was true of the old layout
                         too, and that layout is the bug; the tests check that the expanded row
                         is the clicked row's next sibling. */
                      <tr className="table-active" data-testid="outbound-open-row">
                        <td colSpan={6} className="p-0">
                          {renderOpen()}
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {/* The pager is rendered whenever the queue is larger than one page, and it states the
            range in words rather than only drawing arrows. "Showing 1 to 50 of 802" is the
            sentence whose absence caused this: a reviewer could clear the screen and reasonably
            conclude the work was finished. */}
        {!loading && total > PAGE_SIZE && (
          <div className="d-flex align-items-center justify-content-between mt-3 flex-wrap gap-2">
            <span className="small text-muted" data-testid="outbound-queue-range">
              Showing {offset + 1} to {Math.min(offset + queue.length, total)} of {total} waiting.
              Each one is decided on its own.
            </span>
            <div className="btn-group btn-group-sm" role="group" aria-label="Queue pages">
              <button
                type="button"
                className="btn btn-outline-secondary"
                onClick={() => void load(Math.max(0, offset - PAGE_SIZE))}
                disabled={loading || offset === 0}
              >
                <i className="ri-arrow-left-s-line" aria-hidden="true" /> Previous
              </button>
              <button
                type="button"
                className="btn btn-outline-secondary"
                onClick={() => void load(offset + PAGE_SIZE)}
                disabled={loading || offset + queue.length >= total}
              >
                Next <i className="ri-arrow-right-s-line" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </SectionCard>

      {/* What already happened, and what the rules are. Both read-only, both below the queue,
          because the question "what is waiting for me" comes before "what did she already do". */}
      {/* Order is the reading order Ali asked for: what is waiting on him (the queue above), then
          what is coming, then what already happened, then the controls. "What is coming" sits
          above the history because it is the only one of the three that is about the future. */}
      <OutboundUpcomingPanel />
      {/* A decided message expands under its own history row for the same reason a pending one
          expands under its queue row. `openId` is how that panel knows which of its rows is the
          one, and it is the same single `open` value, so opening a history row closes a queue
          row and the reverse. */}
      <OutboundHistoryPanel
        onOpen={(id) => void toggleOne(id)}
        openId={open?.id ?? null}
        renderOpen={renderOpen}
      />
      <MayaAutoApprovePanel />
      <AutomationControlsPanel />
    </div>
  );
}
