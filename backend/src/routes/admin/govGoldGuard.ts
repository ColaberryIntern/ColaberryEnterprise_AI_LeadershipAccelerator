/**
 * govGoldGuard (GV2.3): the approval-chain lines the gov contract routes call around the gold gate, kept out of the
 * grandfathered govContractsRoutes.ts (824 lines). The gold gate passes only for Ali and only after Sharath's facts review
 * (govApprovalsService.goldGateGuard); a given package gold gate is recorded as step 3 of the contract's approval chain.
 * Failure: both propagate the service's errors to the route's own catch (logged there with its error class).
 */
import type { Request } from 'express';

/** The signed-in admin's email, from the payload requireSection verified (empty when there is none). */
export function adminEmail(req: Request): string {
  return String(req.admin?.email ?? '');
}

/** A refusal to send back ({ status, body }), or null when the gold gate may pass. */
export async function goldRefusal(req: Request) {
  return (await import('../../services/factory/govApprovalsService')).goldGateGuard(String(req.params.projectId), adminEmail(req));
}

/** Record the given gold gate as step 3 of the approval chain. */
export async function goldGiven(req: Request): Promise<void> {
  const by = adminEmail(req);
  await (await import('../../services/factory/govApprovalsService')).recordGoldGiven(String(req.params.projectId), by, by);
}
