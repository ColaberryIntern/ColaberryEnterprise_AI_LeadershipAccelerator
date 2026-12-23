import { centralDateKey } from '../centralDate';
import { currentValue, type GridField } from './gridProposals';
import { sequelizeProposalStore, type StoredProposal } from './gridProposalStore';
import type { ProgramView } from './programStore';
import { groupName, logEvaluateFailure } from './scorecardWhatsWorking';
import { evaluate, MIN_WINDOW_POSTS, type EvalRows, type Verdict } from './whatsWorking';
import { rankWeekFor, readEvalRows } from './whatsWorkingRank';

/**
 * What's working, as the Results screens show it (Release 5, W6): every kind of post, pillar and format with its verdict
 * and post count, and the grid changes waiting for Ali.
 *
 *   - Same evaluation as the scorecard and the BrandWhatsWorking job: W = the Monday of the latest finished week.
 *   - (pillar, source) groups are left out: they order the planner and are never shown as a sentence.
 *   - A pending change whose slot no longer holds its from_value is marked expired (approving it would be a 409).
 *   - Failure modes: evaluate throwing gives available=false with an error_class (logged as
 *     brand_whats_working_evaluate_failed), and the pending list still shows;
 *     a failed read of rows or proposals is the route's 500 (logged), never a half answer.
 */
export interface GroupView { dimension: 'post_kind' | 'pillar' | 'format'; value: string; label: string; verdict: Verdict; median: number; posts: number }
export interface PendingView { id: string; slot_key: string; field: GridField; from_value: string; to_value: string; reason: string; expired: boolean }
export type WhatsWorkingView =
  | { available: true; week: string; window_posts: number; min_posts: number; too_few: boolean; brand_median: number; groups: GroupView[]; pending: PendingView[] }
  | { available: false; week: string; error_class: string; pending: PendingView[] };

const VERDICT_ORDER: Record<Verdict, number> = { beats: 0, trails: 1, level: 2, too_few: 3 };

export function pendingView(p: StoredProposal, program: Pick<ProgramView, 'fields'>): PendingView {
  return { id: p.id, slot_key: p.slot_key, field: p.field, from_value: p.from_value, to_value: p.to_value, reason: p.reason, expired: currentValue(program, p.slot_key, p.field) !== p.from_value };
}

export function whatsWorkingView(rows: EvalRows, week: string, pending: readonly StoredProposal[], program: Pick<ProgramView, 'fields'>): WhatsWorkingView {
  const waiting = pending.map((p) => pendingView(p, program));
  let e;
  try { e = evaluate(rows, week); } catch (err) {
    return { available: false, week, error_class: logEvaluateFailure('results', week, err), pending: waiting };
  }
  const groups = e.groups
    .filter((g): g is typeof g & { dimension: GroupView['dimension'] } => g.dimension !== 'pillar_source')
    .map((g): GroupView => ({ dimension: g.dimension, value: g.value, label: groupName(g), verdict: g.verdict, median: g.median, posts: g.posts.n }))
    .sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || b.median - a.median || a.label.localeCompare(b.label));
  return { available: true, week, window_posts: e.window.n, min_posts: MIN_WINDOW_POSTS, too_few: e.window.n < MIN_WINDOW_POSTS, brand_median: e.brand_median, groups, pending: waiting };
}

export interface ViewReads { rows: (brandId: string) => Promise<EvalRows>; pending: (brandId: string) => Promise<StoredProposal[]>; today: () => string }
export const defaultViewReads = (): ViewReads => ({ rows: (b) => readEvalRows(b), pending: (b) => sequelizeProposalStore.pending(b), today: () => centralDateKey(Date.now()) });

export async function readWhatsWorking(program: ProgramView, r: ViewReads = defaultViewReads()): Promise<WhatsWorkingView> {
  const [rows, pending] = await Promise.all([r.rows(program.brand_id), r.pending(program.brand_id)]);
  return whatsWorkingView(rows, rankWeekFor(r.today()), pending, program);
}
