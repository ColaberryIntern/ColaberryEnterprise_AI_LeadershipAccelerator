import { ApprovalRequest } from '../../models';
import { replayApprovedAction } from './approvalRequestReplayService';
import { readAutomatedSendStop } from '../automatedSendStop';
import {
  FLAG_HELD_REASON,
  KILL_SWITCH_PARTWAY_CHANNEL,
  ApprovalStopOutcome,
  approvalStopOutcome,
  isApprovalStopOutcome,
} from './approvalKillSwitchHold';

// Real-enforcement scoping, Phase 1 slice 1 (2026-09-13) — the first code
// anywhere that ever moves an ApprovalRequest row off its create-time
// 'pending' status. Mirrors the established resolve-a-queue-item shape
// already used for the (unrelated) ProposedAgentAction inbox
// (agentApprovalService.ts's approveProposedAction/rejectProposedAction):
// findByPk -> not-found/not-pending guard -> real status transition with
// who/when/how recorded.
//
// Deliberately does NOT yet make an approval change any real agent
// behavior — nothing downstream reads `status` to gate a send (see
// agentActionAuthorizationBridge.ts's still-true SHADOW MODE INVARIANT).
// That wiring is separate, later, larger work (the scoped plan's Phase 2).
// This service exists so the real approval queue can be exercised against
// real decisions now, safely, ahead of any real gating.
//
// Kill switch (stop-guard R1, 2026-12-08). While automated contact is stopped
// (flag on, or flag unreadable) nothing is approved, by a person or a timer:
// the stop is read BEFORE the row is read or written. A row the flag itself
// held is never approved at all ('held_by_kill_switch'), even after the stop.
// Rejecting stays available during a stop: it sends nothing. Both decisions are
// conditional updates (`WHERE status = 'pending'`), so a concurrent approve and
// reject cannot overwrite each other.

export type ApprovalResolutionOutcome =
  | 'approved'
  | 'rejected'
  | 'not_found'
  | 'not_pending'
  | ApprovalStopOutcome
  | 'held_by_kill_switch';

export interface ApprovalResolutionResult {
  outcome: ApprovalResolutionOutcome;
  row?: InstanceType<typeof ApprovalRequest>;
}

export interface BulkApprovalResult {
  approved: string[];
  skipped: Array<{ id: string; reason: ApprovalResolutionOutcome }>;
}

const PENDING_LIST_LIMIT = 200;

export async function listPendingApprovalRequests(): Promise<InstanceType<typeof ApprovalRequest>[]> {
  return ApprovalRequest.findAll({
    where: { status: 'pending' },
    order: [['created_at', 'ASC']],
    limit: PENDING_LIST_LIMIT,
  });
}

type Decision = { status: 'approved' | 'rejected'; decided_by: string; decided_at: Date; decision_channel: string };

/**
 * Move a row from 'pending' to a decision with ONE conditional UPDATE, so
 * Postgres (not a read-then-write in JS) decides who wins a concurrent approve
 * and reject. Returns false when the row was no longer pending; the in-hand row
 * is then reloaded so the caller can report its real status.
 */
async function decidePending(row: InstanceType<typeof ApprovalRequest>, decision: Decision): Promise<boolean> {
  const [count] = await ApprovalRequest.update(decision, { where: { id: row.id, status: 'pending' } as any });
  if (count === 0) {
    await row.reload();
    return false;
  }
  row.set(decision); // keep the in-hand row in step for the replay and the response
  return true;
}

/**
 * The flag turned on between this approval and the replay's claim. The claim
 * was never taken, so no send began: expire the row (terminal, never sent) so
 * Reese's cadence checks free the student and a later decision is made fresh.
 * Conditional on still being approved and unclaimed.
 */
async function expireAfterPartwayStop(row: InstanceType<typeof ApprovalRequest>, stop: ApprovalStopOutcome): Promise<void> {
  const [count] = await ApprovalRequest.update(
    { status: 'expired', decision_channel: KILL_SWITCH_PARTWAY_CHANNEL },
    { where: { id: row.id, status: 'approved', replayed_at: null } as any },
  );
  if (count === 1) row.set({ status: 'expired', decision_channel: KILL_SWITCH_PARTWAY_CHANNEL });
  console.warn(JSON.stringify({
    level: 'warn', service: 'approvalRequestResolutionService', event: 'approval_expired_by_kill_switch_partway',
    outcome: 'partial', approval_request_id: row.id, stop, expired: count === 1,
  }));
}

// Real-enforcement scoping, Phase 1 (2026-09-20) — the ONLY call site for
// replayApprovedAction(). bulkApproveApprovalRequests() below delegates every
// id through THIS function, so it inherits the replay (and its idempotency
// guard) for free — it must never get its own, independent replay call; see
// approvalRequestReplayService.ts's own header for why (a real bug caught by
// plan-audit before this shipped).
export async function approveApprovalRequest(
  id: string,
  decidedBy: string,
  decisionChannel = 'admin_ui',
): Promise<ApprovalResolutionResult> {
  const stop = approvalStopOutcome(await readAutomatedSendStop('approval_approve'));
  if (stop) return { outcome: stop };

  const row = await ApprovalRequest.findByPk(id);
  if (!row) return { outcome: 'not_found' };
  if (row.status !== 'pending') return { outcome: 'not_pending', row };
  if (row.reason_code === FLAG_HELD_REASON) return { outcome: 'held_by_kill_switch', row };

  const decided = await decidePending(row, {
    status: 'approved', decided_by: decidedBy, decided_at: new Date(), decision_channel: decisionChannel,
  });
  if (!decided) return { outcome: 'not_pending', row };

  // Fail-open: a replay failure must never leave this call reporting failure
  // when the real status transition already succeeded — the honest signal is
  // a visible log line an operator can act on, never a swallowed error and
  // never a thrown exception that would make the approval itself look failed.
  try {
    const replay = await replayApprovedAction(row);
    if (replay.reason === 'blocked_by_kill_switch') {
      const partway = replay.stop ?? 'blocked_by_kill_switch';
      await expireAfterPartwayStop(row, partway);
      return { outcome: partway, row };
    }
    if (!replay.replayed) {
      console.warn(JSON.stringify({
        level: 'warn', service: 'approvalRequestResolutionService', event: 'replay_not_performed',
        approval_request_id: row.id, reason: replay.reason,
      }));
    }
  } catch (err: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'approvalRequestResolutionService', event: 'replay_failed',
      approval_request_id: row.id, error_class: err?.name || 'Error', message: String(err?.message || err),
    }));
  }

  return { outcome: 'approved', row };
}

export async function rejectApprovalRequest(
  id: string,
  decidedBy: string,
  decisionChannel = 'admin_ui',
): Promise<ApprovalResolutionResult> {
  const row = await ApprovalRequest.findByPk(id);
  if (!row) return { outcome: 'not_found' };
  if (row.status !== 'pending') return { outcome: 'not_pending', row };

  const decided = await decidePending(row, {
    status: 'rejected', decided_by: decidedBy, decided_at: new Date(), decision_channel: decisionChannel,
  });
  if (!decided) return { outcome: 'not_pending', row };
  return { outcome: 'rejected', row };
}

/** Best-effort per id — one bad id in a batch never fails the whole
 * request; the caller gets back exactly which ids landed and why any
 * didn't, rather than an all-or-nothing transaction. A kill-switch stop
 * (read once up front, and re-read inside each approval) skips every
 * remaining id with the stop's reason and changes nothing more. */
export async function bulkApproveApprovalRequests(
  ids: string[],
  decidedBy: string,
  decisionChannel = 'admin_ui',
): Promise<BulkApprovalResult> {
  const approved: string[] = [];
  const skipped: Array<{ id: string; reason: ApprovalResolutionOutcome }> = [];

  let stop = approvalStopOutcome(await readAutomatedSendStop('approval_bulk_approve'));
  for (const id of ids) {
    if (stop) {
      skipped.push({ id, reason: stop });
      continue;
    }
    const result = await approveApprovalRequest(id, decidedBy, decisionChannel);
    if (result.outcome === 'approved') approved.push(id);
    else skipped.push({ id, reason: result.outcome });
    if (isApprovalStopOutcome(result.outcome)) stop = result.outcome;
  }

  return { approved, skipped };
}
