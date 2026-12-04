import React from 'react';
import { StatusBadge } from '../shell';
import { type MayaOutboundDetail } from '../../../services/mayaConsoleApi';
import { SnapshotDetails } from '../../explorerGrowth/BrainTab';
import OutboundBodyView from './OutboundBodyView';
import ExplorerDecisionPanel from './ExplorerDecisionPanel';
import RecipientLinks from './RecipientLinks';
import ConfidencePanel from './ConfidencePanel';
import PacingNotice from './PacingNotice';
import { when } from './outboundTime';

/**
 * One opened message, with everything the reviewer needs to decide it, rendered INSIDE the row
 * it belongs to.
 *
 * ── WHY THIS IS ITS OWN FILE, AND WHY IT IS INLINE  (2026-12-04) ────────────
 *
 * This markup is lifted verbatim out of `AgentOutboundTab.tsx`, where it rendered after the
 * whole queue table. Ali, 4 Dec 2026: "when clicking open it should open right below it - I
 * dont want to have to scroll down to find it and when a message is approved, it should
 * collapse. Only one open at a time."
 *
 * All three are about the same thing: a reviewer who has to read the message to decide it should
 * not lose his place in the queue to do so. The old layout put the body a full table's height
 * below the Open button, so on a queue of eight the click scrolled the row he was working off
 * the screen. Now the panel renders in an expanded row under the one he clicked.
 *
 * Moving it also made the tab a 400-line file with two jobs in it. This is the split the PR that
 * shipped the queue flagged as next, taken at the moment the code had to be touched anyway
 * rather than as a separate tidy-up.
 *
 * ── WHAT DID NOT CHANGE ─────────────────────────────────────────────────────
 *
 * There is still no decision control on a list row, and still no bulk anything: the only way to
 * approve is to open the message and read it. That property is why the queue table has a test id
 * and why `AgentOutboundTab.test.tsx` counts the controls on a row rather than asserting on
 * labels. Expanding inline moves where the buttons are drawn; it does not add a path that
 * decides a message the reader has not opened.
 *
 * `onClose` is also what the caller calls after a successful decision, so a decided message
 * collapses rather than sitting there as a panel whose buttons now answer 409.
 */
export default function OutboundDecisionPanel({
  detail, note, busy, onNoteChange, onDecide, onClose,
}: {
  detail: MayaOutboundDetail;
  note: string;
  busy: boolean;
  onNoteChange: (next: string) => void;
  onDecide: (verb: 'approve' | 'reject') => void;
  onClose: () => void;
}): React.ReactElement {
  /**
   * Only a message still awaiting a decision gets decision controls.
   *
   * The history panel opens decided messages through the SAME detail read, which is the point of
   * reusing it, and the server refuses any decision on a row that is not `pending_approval`.
   * Rendering Approve and Reject on a sent message would offer two buttons guaranteed to answer
   * 409, which is a worse answer than not offering them.
   */
  const awaitingDecision = detail.status === 'pending_approval';

  return (
    <div className="border-start border-4 border-primary bg-white p-3">
      <div className="d-flex align-items-center gap-2 mb-3">
        <i className="ri-draft-line text-primary" aria-hidden="true" />
        {/* A message opened from the history below is already decided, so the heading must not
            call it a decision. Same panel, same reasoning, different question being answered. */}
        <span className="fw-semibold">
          {awaitingDecision ? 'This message, for your decision' : 'This message, already decided'}
        </span>
        <span className="ms-auto">
          <StatusBadge label={detail.status.replace(/_/g, ' ')} tone={awaitingDecision ? 'warning' : undefined} />
        </span>
      </div>

      <dl className="row small mb-3">
        <dt className="col-sm-3">To</dt>
        <dd className="col-sm-9">
          {detail.recipient_display ? `${detail.recipient_display} ` : ''}
          <span className="font-monospace">{detail.recipient_masked}</span>
          <span className="text-muted ms-2">({detail.recipient_ref})</span>
          {/* Their 360, and their own portal account read-only, without leaving the
              decision. Both can be absent, and say so rather than offering a dead control. */}
          <RecipientLinks
            recipientRef={detail.recipient_ref}
            enrollmentId={detail.enrollment_id ?? null}
          />
        </dd>
        <dt className="col-sm-3">Channel</dt>
        <dd className="col-sm-9">{detail.channel}</dd>
        <dt className="col-sm-3">Subject</dt>
        <dd className="col-sm-9">{detail.subject || <span className="text-muted">no subject</span>}</dd>
        <dt className="col-sm-3">Composed by</dt>
        <dd className="col-sm-9">
          <span className="font-monospace">{detail.composed_by}</span>
          <span className="text-muted ms-2">capability {detail.capability}</span>
        </dd>
        <dt className="col-sm-3">Composed at</dt>
        <dd className="col-sm-9">{when(detail.created_at)}</dd>
        <dt className="col-sm-3">Trace</dt>
        <dd className="col-sm-9 font-monospace text-muted">{detail.correlation_id}</dd>
      </dl>

      <OutboundBodyView body={detail.body} bodyHash={detail.body_hash} channel={detail.channel} />

      {/* Whether this click will work right now, and the whole schedule behind that answer.
          Shown only while a decision is still possible: on a sent message the pacing verdict
          is a measurement of the present, which says nothing about a send that already
          happened. Advisory here; re-measured at the click, and that one decides. */}
      {awaitingDecision && detail.pacing && <PacingNotice pacing={detail.pacing} />}

      {/* The composed confidence, with its inputs. Shown for a decided message too, because
          "what did the system think when it sent this" is the question the history exists to
          answer. */}
      {detail.confidence && <ConfidencePanel confidence={detail.confidence} />}

      {/* The Governor decision that chose this person and this action: state, scores, overlays,
          what it weighed and what it passed over. Shown ABOVE the brain snapshot because "why
          this person" is the question a reviewer has first, and the snapshot answers "what did
          it write with" second. */}
      {detail.explorer_decision && <ExplorerDecisionPanel decision={detail.explorer_decision} />}

      {/* OH1o: an Explorer Growth email shows what the brain passed (profile, content piece, memory,
          screen result, overlap), recorded on its draft when it was written. */}
      {detail.explorer_snapshot && (
        <div className="border rounded p-3 mt-2">
          <div className="small fw-semibold mb-1">What the brain passed (Explorer Growth)</div>
          <SnapshotDetails s={detail.explorer_snapshot} />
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
            onChange={(e) => onNoteChange(e.target.value)}
          />

          <div className="d-flex gap-2 mt-3">
            {/* NOT disabled by the pacing verdict above, deliberately. The verdict can be
                seconds stale, and a disabled button reads as "this message is broken" rather
                than "this message is early". The server refuses and says when it will work. */}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onDecide('approve')} disabled={busy}>
              {busy ? 'Working...' : 'Approve and send this message'}
            </button>
            <button
              type="button"
              className="btn btn-outline-danger btn-sm"
              onClick={() => onDecide('reject')}
              disabled={busy || note.trim().length < 3}
            >
              Reject
            </button>
            <button type="button" className="btn btn-link btn-sm ms-auto" onClick={onClose} disabled={busy}>
              Close without deciding
            </button>
          </div>
        </>
      ) : (
        <div className="d-flex gap-2 mt-3 align-items-center">
          <span className="small text-muted">
            This message is {detail.status.replace(/_/g, ' ')}
            {detail.decided_by ? `, decided by ${detail.decided_by}` : ''}
            . There is nothing left to decide.
          </span>
          <button type="button" className="btn btn-link btn-sm ms-auto" onClick={onClose}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}
