/**
 * AN3.1 Needs you: one counter per row. Each is a thin call into the service that owns the queue, using that queue's own
 * "waiting" filter as an uncapped COUNT (never a list length: every list here is capped). Read only.
 * Imports are lazy so loading the row table (and its tests) never opens the database.
 */
import type { AuthPayload } from '../../middlewares/authMiddleware';
import type { NeedsYouKey } from './needsYouRows';
import { classifyError } from '../../utils/errorClassifier';

export type Counter = (viewer: AuthPayload) => Promise<number>;

/** The reviewer the career routes build from the same token (requireCareerReviewer.ts, careerPortfolioPageController.ts). */
function reviewerOf(viewer: AuthPayload) {
  return {
    sub: String(viewer.sub || 'admin'),
    email: viewer.email ?? null,
    role: viewer.role,
    mgmt_role: viewer.mgmt_role ?? null,
    enrollmentId: (viewer as unknown as { enrollment_id?: string | null }).enrollment_id ?? null,
  };
}

/**
 * Gov "waiting on me": the needs the /admin/my-gov-contracts page lists, counted the way that page builds them
 * (sectionDeps + buildGovSection's per-contract loop): every live contract's lead needs, a contract whose needs cannot be
 * read is skipped (the page lists it under "unreadable"). null = the gov workspace is not configured.
 */
export async function countGovWaiting(viewer: { email: string; sections: readonly string[] }): Promise<number | null> {
  const { sectionDeps } = await import('../factory/govSharathSectionData');
  const deps = sectionDeps(viewer);
  const contracts = await deps.contracts();
  if (!contracts) return null;
  let n = 0;
  for (const c of contracts) {
    try {
      n += (await deps.needs(c.deliveryProjectId)).length;
    } catch (err) {
      // Unreadable on the page too, and not counted there either. Logged, so a low count is traceable.
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'needs_you_gov_project_unreadable',
        outcome: 'partial', error_class: classifyError(err), context: { project: c.deliveryProjectId } }));
    }
  }
  return n;
}

export const COUNTERS: Record<Exclude<NeedsYouKey, 'gov_waiting'>, Counter> = {
  async maya_outbound() {
    const { countPendingOutbound } = await import('../maya/mayaOutboundQueue');
    return countPendingOutbound();
  },
  async admissions_approvals() {
    const { countOpenApprovals } = await import('../admissionsOps/intentService');
    return countOpenApprovals();
  },
  async lead_queue() {
    // leadQueueView.ts loadLeadQueue with no campaign selected: { status: 'pending' }.
    const { default: LeadRecommendation } = await import('../../models/LeadRecommendation');
    return LeadRecommendation.count({ where: { status: 'pending' } });
  },
  async portfolio_reviews(viewer) {
    // The career review page shows both queues: capstone records and portfolio pages, each in the reviewer's scope.
    const { countCapstoneReviewQueue } = await import('../career/capstoneReviewService');
    const { countPortfolioReviewQueue } = await import('../career/careerPortfolioPageWriteService');
    const r = reviewerOf(viewer);
    const [records, pages] = await Promise.all([countCapstoneReviewQueue(r), countPortfolioReviewQueue(r)]);
    return records + pages;
  },
  async content_queue() {
    const { contentQueueWhere } = await import('../contentQueue/contentQueueFilter');
    const { OpenclawResponse } = await import('../../models');
    return (OpenclawResponse as unknown as { count: (o: object) => Promise<number> }).count({ where: contentQueueWhere() });
  },
  async placement_reviews() {
    const { reviewQueueCount } = await import('../placement/careerDeskStore');
    const { MAX_CONFIRM_ATTEMPTS } = await import('../placement/bookingConfirm');
    const { ITEM_KINDS } = await import('../placement/careerDeskQueue');
    return reviewQueueCount(MAX_CONFIRM_ATTEMPTS, ITEM_KINDS);
  },
};
