import { Request, Response } from 'express';
import { z } from 'zod';
import {
  listPendingApprovalRequests,
  approveApprovalRequest,
  rejectApprovalRequest,
  bulkApproveApprovalRequests,
  ApprovalResolutionOutcome,
} from '../services/workLedger/approvalRequestResolutionService';

// Real-enforcement scoping, Phase 1 slice 1 — admin-only (requireAdmin at
// the route layer), same 500-on-unexpected-failure / never-a-raw-stack-trace
// posture as managerInboxController.ts.

// Kill switch (stop-guard R1). A stop is a refusal with a plain reason, never a
// 500: 409 while the switch is on or the row was held by it, 503 when the
// switch cannot be read. The admin page shows `error` as-is.
const KILL_SWITCH_REFUSALS: Partial<Record<ApprovalResolutionOutcome, { status: number; error: string }>> = {
  blocked_by_kill_switch: { status: 409, error: 'The kill switch is on. Nothing can be approved until it is off.' },
  held_by_kill_switch: { status: 409, error: 'This request was held by the kill switch. It expires and is never sent.' },
  kill_switch_unreadable: { status: 503, error: 'The kill switch could not be read, so nothing was approved.' },
};

export async function handleListApprovalRequests(_req: Request, res: Response) {
  try {
    const items = await listPendingApprovalRequests();
    res.json({ items });
  } catch (err: any) {
    console.error('[ApprovalRequests] List error:', err.message);
    res.status(500).json({ error: 'Failed to load pending approval requests' });
  }
}

export async function handleApproveApprovalRequest(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const adminEmail = (req as any).admin?.email || 'unknown';
    const result = await approveApprovalRequest(id, adminEmail);
    const refusal = KILL_SWITCH_REFUSALS[result.outcome];
    if (refusal) return res.status(refusal.status).json({ error: refusal.error });
    if (result.outcome === 'not_found') return res.status(404).json({ error: 'Approval request not found' });
    if (result.outcome === 'not_pending') return res.status(400).json({ error: `Already ${result.row?.status}` });
    res.json({ success: true, row: result.row });
  } catch (err: any) {
    console.error('[ApprovalRequests] Approve error:', err.message);
    res.status(500).json({ error: 'Failed to approve request' });
  }
}

export async function handleRejectApprovalRequest(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const adminEmail = (req as any).admin?.email || 'unknown';
    const result = await rejectApprovalRequest(id, adminEmail);
    if (result.outcome === 'not_found') return res.status(404).json({ error: 'Approval request not found' });
    if (result.outcome === 'not_pending') return res.status(400).json({ error: `Already ${result.row?.status}` });
    res.json({ success: true, row: result.row });
  } catch (err: any) {
    console.error('[ApprovalRequests] Reject error:', err.message);
    res.status(500).json({ error: 'Failed to reject request' });
  }
}

const bulkApproveSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
});

export async function handleBulkApproveApprovalRequests(req: Request, res: Response) {
  try {
    const parsed = bulkApproveSchema.parse(req.body || {});
    const adminEmail = (req as any).admin?.email || 'unknown';
    const result = await bulkApproveApprovalRequests(parsed.ids, adminEmail);
    // The page ignores `skipped`, so a batch the switch refused entirely must
    // come back as an error it will show. A mixed batch stays 200.
    // Unreadable outranks "on" outranks "held", so the message names the cause
    // that refused the most.
    const allRefused = result.approved.length === 0 && result.skipped.length > 0
      && result.skipped.every((s) => KILL_SWITCH_REFUSALS[s.reason]);
    if (allRefused) {
      const reasons = result.skipped.map((s) => s.reason);
      const lead = (['kill_switch_unreadable', 'blocked_by_kill_switch', 'held_by_kill_switch'] as const)
        .find((r) => reasons.includes(r))!;
      const refusal = KILL_SWITCH_REFUSALS[lead]!;
      return res.status(refusal.status).json({ error: refusal.error, ...result });
    }
    res.json(result);
  } catch (err: any) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid input', issues: err.issues });
    console.error('[ApprovalRequests] Bulk approve error:', err.message);
    res.status(500).json({ error: 'Failed to bulk-approve requests' });
  }
}
