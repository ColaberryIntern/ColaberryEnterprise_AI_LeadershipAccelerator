/**
 * draftProposalStore - marketplace_proposal_drafts reads and writes (MK2.4, CC-20261206-ab28), through the
 * MarketplaceProposalDraft model (the contract). Append-only: a redraft is a new row with the next version.
 *
 * saveDraft reads MAX(version) and inserts MAX + 1. Two writers racing for one opportunity hit the
 * UNIQUE (opportunity_id, version) key; the loser retries ONCE with the new MAX (capped, never a loop), so a version is
 * never reused. In production the drafter's inflight guard already makes that race rare.
 */
import MarketplaceProposalDraft from '../../models/MarketplaceProposalDraft';
import type { DraftChecks, ProposalDraft } from './draftProposalCheck';
import type { StoredDraft } from './draftProposal';

const toStored = (r: MarketplaceProposalDraft): StoredDraft => ({
  id: r.id, opportunityId: r.opportunity_id, version: Number(r.version), draft: r.draft as ProposalDraft, checks: r.checks as DraftChecks,
  createdBy: r.created_by, createdAt: new Date(r.created_at),
});

export async function latestDraft(opportunityId: string): Promise<StoredDraft | null> {
  const r = await MarketplaceProposalDraft.findOne({ where: { opportunity_id: opportunityId }, order: [['version', 'DESC']] });
  return r ? toStored(r) : null;
}

export async function saveDraft(opportunityId: string, draft: ProposalDraft, checks: DraftChecks, by: string): Promise<StoredDraft> {
  const insert = async () => {
    const max = Number((await MarketplaceProposalDraft.max('version', { where: { opportunity_id: opportunityId } })) ?? 0);
    return toStored(await MarketplaceProposalDraft.create({ opportunity_id: opportunityId, version: max + 1, draft, checks, created_by: by }));
  };
  try { return await insert(); } catch (err) {
    if ((err as Error)?.name !== 'SequelizeUniqueConstraintError') throw err;
    return insert();
  }
}
