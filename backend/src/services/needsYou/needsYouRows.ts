/**
 * AN3.1 Needs you: the rows, one per queue that waits on a person, and the gate each row carries.
 *
 * A row's gate is the gate of the LIST API its link opens (`apiPath`), never a looser one: the count is shown only when
 * the caller could open that list, so a number can never reveal a queue the caller cannot see. Two parts, both checked:
 *   1. gateAllowsPath (mgmtSectionGate.ts) for `apiPath`: the global section gate every admin request passes through.
 *   2. The list route's own guard (`guard`): requireAdmin only ('admin'), requireSection(section), or requireCareerReviewer.
 * The row-to-gate table test drives the real middleware for each row and proves this file agrees with it.
 *
 * The keys, in this order, are also the `needsYou` keys the hub tabs declare in frontend/src/adminOs/hubsData.ts (a test
 * reads that file and fails if a tab names a row this list does not count, or a row has no tab).
 * No revenue_approvals row: the Revenue Approvals queue is not on main yet (M0 Q5, A9); a test asserts the key is absent.
 * Missed opportunities is not a row (M0 Q6): it has no waiting state and its report writes.
 */
import type { SectionKey } from '../access/mgmtRoles';

export type RowGuard =
  | { kind: 'admin' }                          // requireAdmin only (the gate decides the rest)
  | { kind: 'section'; section: SectionKey }   // requireSection(section)
  | { kind: 'careerReviewer' };                // requireCareerReviewer (admin or mentor, by reviewerKind)

export interface NeedsYouRowDef {
  key: NeedsYouKey;
  /** The list API the row's queue is read from; its gate is the row's gate. */
  apiPath: string;
  guard: RowGuard;
}

export const NEEDS_YOU_KEYS = [
  'maya_outbound', 'admissions_approvals', 'lead_queue', 'portfolio_reviews', 'content_queue', 'placement_reviews', 'gov_waiting',
] as const;
export type NeedsYouKey = typeof NEEDS_YOU_KEYS[number];

export const NEEDS_YOU_ROWS: readonly NeedsYouRowDef[] = [
  // /api/admin/maya is requireAdmin with no PATH_SECTION entry: full admins only (a scoped role is refused unmapped paths).
  { key: 'maya_outbound', apiPath: '/api/admin/maya/outbound', guard: { kind: 'admin' } },
  { key: 'admissions_approvals', apiPath: '/api/admin/admissions-ops/approvals', guard: { kind: 'section', section: 'admissions_ops' } },
  { key: 'lead_queue', apiPath: '/api/admin/lead-queue', guard: { kind: 'section', section: 'lead_queue' } },
  { key: 'portfolio_reviews', apiPath: '/api/admin/career/review-queue', guard: { kind: 'careerReviewer' } },
  // requireAdmin, and the gate maps /api/admin/content-queue to inbox_content.
  { key: 'content_queue', apiPath: '/api/admin/content-queue', guard: { kind: 'admin' } },
  { key: 'placement_reviews', apiPath: '/api/admin/placement/desk/queue', guard: { kind: 'section', section: 'placement' } },
  { key: 'gov_waiting', apiPath: '/api/admin/gov-contracts/my-section', guard: { kind: 'section', section: 'gov_contracts' } },
];
