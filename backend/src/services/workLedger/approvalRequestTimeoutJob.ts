import { Op } from 'sequelize';
import { ApprovalRequest } from '../../models';
import { approveApprovalRequest } from './approvalRequestResolutionService';
import { isOutboundContactAction } from './outboundContactAction';
import { APPROVAL_REVIEW_WINDOW_MS } from './agentActionAuthorizationBridge';
import { readAutomatedSendStop } from '../automatedSendStop';
import {
  FLAG_HELD_REASON,
  KILL_SWITCH_DECIDER,
  KILL_SWITCH_EXPIRY_CHANNEL,
  approvalStopOutcome,
  isApprovalStopOutcome,
} from './approvalKillSwitchHold';
import { classifyError } from '../../utils/errorClassifier';

// Expiry sweep for approval_requests, every 15 minutes (schedulerService.ts).
// Each tick, in this order:
//
//  1. Kill switch (stop-guard R1, 2026-12-08; plan X5 rows "R1"): ALWAYS
//     expires every pending row the flag itself held (reason_code
//     'kill_switch_active'), whatever the flag says now. Turning the flag off
//     is not approval: those rows are terminal and never sent.
//  2. Kill switch: reads the stop (flag on, or unreadable = stopped). While
//     stopped the sweep DECIDES NOTHING; every row whose window ran out gets a
//     fresh 4-hour window, so after the stop a person (or this sweep, once that
//     new window ends) decides it.
//  3. When clear, decides each expired row. 2026-12-13, board change request
//     970c63e6: AN EXPIRED OUTBOUND REQUEST IS REJECTED, NEVER APPROVED.
//       - outbound contact (outboundContactAction.ts decides): status
//         'rejected', decided_by 'system:expiry_timeout', decision_channel
//         'expired_not_reviewed'. NO replay, so nothing is sent.
//       - everything else (internal escalations, ticket dispatch): approved
//         through approveApprovalRequest(), the same path as the admin UI's
//         Approve button, with its replay + idempotency guard. If that path
//         reports the kill switch (turned on, or unreadable, partway through
//         the run), the loop ends; the next tick extends the remainder.
//
// Failure-First Design:
// 1. If it fails: a DB error in step 1 or 2's writes throws out of the tick
//    (instrumentCronJob records it). In step 3, one row failing is logged with
//    its error class and the sweep moves on; that row stays 'pending'.
// 2. Retry: none inside a run; the cron itself (15 min later) is the bounded
//    retry, and every write is idempotent.
// 3. Recovery: a row that keeps failing stays visibly pending in
//    /admin/approval-requests for a human to decide.
// 4. Idempotency and races: every write is conditional on status 'pending',
//    so a second run, a second worker, or a human deciding the same row in the
//    same instant is never overwritten. An unreadable flag fails closed.

export const EXPIRY_APPROVER = 'system:auto_approve_timeout';
export const EXPIRY_REJECTER = 'system:expiry_timeout';
/** Fits decision_channel VARCHAR(30). Shown in the admin UI as the reason. */
export const EXPIRED_NOT_REVIEWED = 'expired_not_reviewed';

export interface ExpirySweepResult {
  rejected: string[];
  approved: string[];
  skipped: string[];
  failed: string[];
  /** True when the kill switch was on or unreadable at the start: nothing was decided. */
  held: boolean;
}

export async function sweepExpiredApprovalRequests(now: Date = new Date()): Promise<ExpirySweepResult> {
  const result: ExpirySweepResult = { rejected: [], approved: [], skipped: [], failed: [], held: false };

  await ApprovalRequest.update(
    { status: 'expired', decided_by: KILL_SWITCH_DECIDER, decided_at: now, decision_channel: KILL_SWITCH_EXPIRY_CHANNEL },
    { where: { status: 'pending', reason_code: FLAG_HELD_REASON } },
  );

  if (approvalStopOutcome(await readAutomatedSendStop('approval_timeout_sweep'))) {
    await ApprovalRequest.update(
      { expires_at: new Date(now.getTime() + APPROVAL_REVIEW_WINDOW_MS) },
      { where: { status: 'pending', expires_at: { [Op.lt]: now } } },
    );
    result.held = true;
    return result;
  }

  const expired = await ApprovalRequest.findAll({
    where: { status: 'pending', expires_at: { [Op.lt]: now } },
  });

  for (const row of expired) {
    try {
      if (isOutboundContactAction(row.action)) {
        const [count] = await ApprovalRequest.update(
          { status: 'rejected', decided_by: EXPIRY_REJECTER, decided_at: now, decision_channel: EXPIRED_NOT_REVIEWED },
          { where: { id: row.id, status: 'pending' } },
        );
        (count === 1 ? result.rejected : result.skipped).push(row.id);
      } else {
        const outcome = await approveApprovalRequest(row.id, EXPIRY_APPROVER, 'auto_timeout');
        (outcome.outcome === 'approved' ? result.approved : result.skipped).push(row.id);
        if (isApprovalStopOutcome(outcome.outcome)) break;
      }
    } catch (err: unknown) {
      result.failed.push(row.id);
      const e = err as { name?: string; message?: string } | null;
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'approvalRequestTimeoutJob',
        event: 'expiry_decision_failed', outcome: 'failure', error_class: classifyError(err),
        context: { approval_request_id: row.id, action: row.action, error_name: e?.name, message: String(e?.message ?? err) },
      }));
    }
  }

  if (expired.length > 0) {
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'info', service: 'approvalRequestTimeoutJob',
      event: 'expiry_sweep_done', outcome: result.failed.length ? 'partial' : 'success',
      context: {
        rejected: result.rejected.length, approved: result.approved.length,
        skipped: result.skipped.length, failed: result.failed.length,
      },
    }));
  }
  return result;
}
