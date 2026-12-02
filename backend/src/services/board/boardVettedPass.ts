/**
 * boardVettedPass (2026-12-02, Ali: "I need a way to delete the bid from the list if I don't want to bid on it").
 *
 * Passing on a vetted bid from the Tab Board writes the SAME team-wide, reversible dismissal the Enterprise discovery
 * page uses (govOpportunityDismissals): the bid leaves the board, the morning Gov pursuit email and the discovery page
 * for everyone, and stays on the discovery page's Hidden list with Restore. It is not a qualification decision and
 * touches no pursuit state.
 *
 * Failure modes handled: an id that is not a vetted bid right now (already passed, approved, closed, made up) is
 * 'not_found' and writes nothing; no gov workspace configured is 'unconfigured'; a failed write throws to the route,
 * which logs it and answers 500 (no retry: Ali clicks again, and the dismissal upsert is idempotent).
 */
import { vettedBids, forgetVetted, type QueueVettedItem } from './boardVettedBids';

export interface PassDeps {
  /** The bid as it is on the vetted list right now, or null. */
  find(id: string): Promise<QueueVettedItem | null>;
  container(): Promise<{ tenantId: string; organizationId: string | null } | null>;
  dismiss(input: { tenantId: string; organizationId: string | null; opportunityKey: string; title: string | null; agency: string | null; reason: string | null; dismissedBy: string }): Promise<unknown>;
  /** Drop it from the cached vetted list so the next queue read no longer shows it. */
  forget(id: string): void;
}

export type PassOutcome = 'passed' | 'not_found' | 'unconfigured';

const realDeps: PassDeps = {
  find: async (id) => (await vettedBids()).find((b) => b.id === id) ?? null,
  container: async () => {
    const { lookupGovContractsContainer } = await import('../../scripts/lib/factoryDemoContainer');
    const c = await lookupGovContractsContainer();
    return c ? { tenantId: c.tenant.id, organizationId: c.org.id ?? null } : null;
  },
  dismiss: async (input) => {
    const { dismissOpportunity } = await import('../factory/opportunities/govOpportunityDismissals');
    return dismissOpportunity(input);
  },
  forget: forgetVetted,
};

/** Pass on one vetted bid for the whole team, recording who passed and why. */
export async function passVettedBid(id: string, by: string, reason: string | null, deps: PassDeps = realDeps): Promise<PassOutcome> {
  const bid = await deps.find(id);
  if (!bid) return 'not_found';
  const c = await deps.container();
  if (!c) return 'unconfigured';
  const why = reason && reason.trim() ? reason.trim().slice(0, 500) : null;
  await deps.dismiss({ tenantId: c.tenantId, organizationId: c.organizationId, opportunityKey: bid.id, title: bid.title, agency: bid.agency,
    reason: why ? `Passed on the Tab Board: ${why}` : 'Passed on the Tab Board', dismissedBy: by });
  deps.forget(bid.id);
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'board_vetted_passed', outcome: 'success', context: { id: bid.id } }));
  return 'passed';
}
