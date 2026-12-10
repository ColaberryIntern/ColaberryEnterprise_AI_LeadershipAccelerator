import { Op } from 'sequelize';
import { ApprovalRequest } from '../../models';
import { approveApprovalRequest } from './approvalRequestResolutionService';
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

// Real-enforcement scoping, Phase 1 (2026-09-20) — the default path (nobody
// objects) still releases a held action within a bounded window, not
// indefinitely. Calls the SAME approveApprovalRequest() the admin UI's
// "Approve" button calls — one real code path, so it inherits the exact same
// replay + idempotency guard (approvalRequestReplayService.ts) for free, not
// a second, parallel "auto-approve and separately replay" implementation.
//
// Kill switch (stop-guard R1, 2026-12-08; plan X5 rows "R1"). Each tick:
//  1. ALWAYS expires every pending row the flag itself held (reason_code
//     'kill_switch_active'), whatever the flag says now. Turning the flag off
//     is not approval: those rows are terminal and never sent.
//  2. Reads the stop (flag on, or unreadable = stopped). While stopped it
//     approves NOTHING; ordinary rows whose window ran out get a fresh 4-hour
//     window, so after the stop a person (or this sweep, once that new window
//     ends) decides them.
//  3. When clear, approves ordinary expired rows as before, one at a time; a
//     row that throws does not stop the rest, and a stop seen partway ends the
//     loop (the next tick extends the remainder).
// Every write is conditional on status 'pending', so it never overwrites a
// person's decision.
//
// Failure modes: a DB error in step 1 or 2's writes throws out of the tick
// (instrumentCronJob records it; the next tick, 15 minutes later, retries the
// same idempotent writes). An unreadable flag fails closed (no approvals).

const decidedBy = 'system:auto_approve_timeout';

export async function sweepExpiredApprovalRequests(): Promise<void> {
  await ApprovalRequest.update(
    { status: 'expired', decided_by: KILL_SWITCH_DECIDER, decided_at: new Date(), decision_channel: KILL_SWITCH_EXPIRY_CHANNEL },
    { where: { status: 'pending', reason_code: FLAG_HELD_REASON } },
  );

  if (approvalStopOutcome(await readAutomatedSendStop('approval_timeout_sweep'))) {
    await ApprovalRequest.update(
      { expires_at: new Date(Date.now() + APPROVAL_REVIEW_WINDOW_MS) },
      { where: { status: 'pending', expires_at: { [Op.lt]: new Date() } } },
    );
    return;
  }

  const expired = await ApprovalRequest.findAll({
    where: { status: 'pending', expires_at: { [Op.lt]: new Date() } },
  });

  for (const row of expired) {
    try {
      const result = await approveApprovalRequest(row.id, decidedBy, 'auto_timeout');
      if (isApprovalStopOutcome(result.outcome)) break;
    } catch (err: unknown) {
      console.error(JSON.stringify({
        level: 'error', service: 'approvalRequestTimeoutJob', event: 'auto_approve_row_failed', outcome: 'failure',
        approval_request_id: row.id, error_class: classifyError(err),
      }));
    }
  }
}
