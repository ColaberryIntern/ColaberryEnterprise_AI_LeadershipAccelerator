import { Op } from 'sequelize';
import { ApprovalRequest } from '../../models';
import { approveApprovalRequest } from './approvalRequestResolutionService';
import { isOutboundContactAction } from './outboundContactAction';

// Expiry sweep for approval_requests, every 15 minutes (schedulerService.ts).
//
// 2026-12-13, board change request 970c63e6: AN EXPIRED OUTBOUND REQUEST IS
// REJECTED, NEVER APPROVED. Before this change every pending row past its
// review window was approved and replayed, so a message nobody looked at went
// out simply because nobody got to it in time. Now:
//   - outbound contact (outboundContactAction.ts decides): status 'rejected',
//     decided_by 'system:expiry_timeout', decision_channel
//     'expired_not_reviewed'. NO replay, so nothing is sent.
//   - everything else (internal escalations, ticket dispatch): unchanged. It
//     still goes through approveApprovalRequest(), the same path as the admin
//     UI's Approve button, with its replay + idempotency guard.
//
// Failure-First Design:
// 1. If it fails: one row failing is logged with its error class and the sweep
//    moves on to the next row; the failed row stays 'pending' and the next run
//    (15 min later) tries again.
// 2. Retry: none inside a run; the cron itself is the bounded retry.
// 3. Recovery: a row that keeps failing stays visibly pending in
//    /admin/approval-requests for a human to decide.
// 4. Idempotency and races: the rejection is ONE conditional UPDATE
//    `WHERE id = ? AND status = 'pending'`, so a second run, a second worker,
//    or a human deciding the same row in the same instant can never be
//    overwritten. A row that is no longer pending is skipped, not re-decided.

export const EXPIRY_APPROVER = 'system:auto_approve_timeout';
export const EXPIRY_REJECTER = 'system:expiry_timeout';
/** Fits decision_channel VARCHAR(30). Shown in the admin UI as the reason. */
export const EXPIRED_NOT_REVIEWED = 'expired_not_reviewed';

export interface ExpirySweepResult {
  rejected: string[];
  approved: string[];
  skipped: string[];
  failed: string[];
}

export async function sweepExpiredApprovalRequests(now: Date = new Date()): Promise<ExpirySweepResult> {
  const result: ExpirySweepResult = { rejected: [], approved: [], skipped: [], failed: [] };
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
      }
    } catch (err: any) {
      result.failed.push(row.id);
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'approvalRequestTimeoutJob',
        event: 'expiry_decision_failed', outcome: 'failure', error_class: err?.name || 'UnknownError',
        context: { approval_request_id: row.id, action: row.action, message: String(err?.message || err) },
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
