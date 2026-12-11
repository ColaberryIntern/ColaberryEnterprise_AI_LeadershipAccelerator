/**
 * proposalStorySpecs - the P1-P7 proposal stories the verifier judges, and pays nothing for.
 *
 * THE DEFECT THIS CLOSES. The materializer injects the P1-P8 proposal ladder as board rows on every
 * gov project (materializeTasks, `ctx.proposalStories`), exactly like STORY-000 and STORY-900. The
 * verifier only judges stories it has a spec for, and its spec list (`planStorySpecs`) is the plan's
 * stories plus STORY-000/900/950. The P rows are in neither, so a P story could be committed, ticked
 * in progress.json and pushed, and still never be read: `not_started`, `verification: null`, forever.
 * Because P1 heads the chain, the whole R1 ladder stayed locked. Found on TxDOT DebtBook
 * (Basecamp todo 10572722813, 11 Dec 2026): 21 of 21 build stories verified, P1-P3 committed with
 * every criterion ticked in the portal's exact wording, and the portal still showing 0 of 3.
 *
 * WHY THESE ARE JUDGED BUT NOT PAID. The build budget is split across the units the verifier judges
 * (storyPoints.ts). Adding eight stories to that denominator would lower the per-story rate on every
 * gov build, which is a pay decision, not a bug fix. So the P stories are judged from a SEPARATE list
 * that never reaches the rate, the unit map or the award. Today they pay nothing because they are
 * never verified; after this they still pay nothing, they just complete. Paying for them is a
 * separate, deliberate change.
 *
 * WHY P8 IS EXCLUDED. P8 is "Mark submitted": a deliberate, recorded human action by Ali after a real
 * portal submission (govWorkTabs: "P8 (mark submitted) is Ali's: never mark it."). A repo commit
 * must never be able to claim it, so it is not judged from the repo at all.
 *
 * WHY THE ROW'S CRITERIA. The board row is what the student's checklist renders, and the materializer
 * wrote it from the same constant. Judging the row keeps "what you are shown" and "what is checked"
 * from drifting, which is the rule every other injected story in this folder already follows.
 *
 * Fail-soft: a lookup that throws judges no P stories (the pre-fix behaviour) and logs why. It must
 * never fail a sync whose build stories would otherwise verify.
 */
import { Op } from 'sequelize';
import StudentTask from '../../../models/StudentTask';
import { PROPOSAL_STORY_IDS } from '../proposalReadinessStories';
import type { PlanStorySpec } from './verifyDecision';

/** The one proposal story a repo commit may never verify: the human "mark submitted" step. */
export const HUMAN_ONLY_PROPOSAL_STORY_ID = 'STORY-P8';

/** The P stories a repo commit may verify, in ladder order. */
export const REPO_VERIFIABLE_PROPOSAL_STORY_IDS: readonly string[] =
  PROPOSAL_STORY_IDS.filter((id) => id !== HUMAN_ONLY_PROPOSAL_STORY_ID);

/** The two columns of a board row this module reads. */
export interface ProposalRow {
  story_id: string;
  acceptance: unknown;
}

/**
 * Pure: the specs for the P rows a board carries.
 *
 * - Only repo-verifiable P ids (P1-P7), in ladder order, whatever order the rows arrive in.
 * - Never a story already judged (`alreadyJudged`): if a plan ever lists a P story itself, the plan
 *   is the authority on it, the same dedup rule `planStorySpecs` applies to STORY-000/900/950.
 * - A row with no usable criteria is skipped rather than judged against nothing, because a spec with
 *   zero criteria could otherwise verify off a commit alone.
 */
export function proposalSpecsFromRows(
  rows: readonly ProposalRow[],
  alreadyJudged: readonly string[] = [],
): PlanStorySpec[] {
  const judged = new Set(alreadyJudged);
  const byId = new Map(rows.map((r) => [String(r.story_id), r] as const));
  const out: PlanStorySpec[] = [];
  for (const id of REPO_VERIFIABLE_PROPOSAL_STORY_IDS) {
    const row = byId.get(id);
    if (!row || judged.has(id)) continue;
    const acceptance = Array.isArray(row.acceptance)
      ? row.acceptance.map(String).filter((s) => s.trim().length > 0)
      : [];
    if (acceptance.length === 0) continue;
    out.push({ id, acceptance });
  }
  return out;
}

/** The P1-P7 specs for a project's board, or [] when it carries none (every non-gov build). */
export async function proposalStorySpecsFor(
  projectId: string,
  alreadyJudged: readonly string[],
  correlationId?: string,
): Promise<PlanStorySpec[]> {
  try {
    const rows = await StudentTask.findAll({
      where: { project_id: projectId, story_id: { [Op.in]: [...REPO_VERIFIABLE_PROPOSAL_STORY_IDS] } },
      attributes: ['story_id', 'acceptance'],
    });
    return proposalSpecsFromRows(
      (rows ?? []).map((r: any) => ({ story_id: r.story_id, acceptance: r.acceptance })),
      alreadyJudged,
    );
  } catch (err: unknown) {
    const e = err as Error | undefined;
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'sbp-verification',
      event: 'proposal_story_specs_lookup_failed',
      correlation_id: correlationId ?? null,
      outcome: 'partial',
      error_class: e?.constructor?.name ?? 'Error',
      context: { projectId, message: e?.message, fell_back_to: 'no proposal stories judged this run' },
    }));
    return [];
  }
}
