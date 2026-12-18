/**
 * privateCohort.ts: what makes a cohort PRIVATE, and who may see whom because of it.
 *
 * A private cohort is one organization's own class. Its members see only each other by name, and
 * nobody else in the portal sees them. Most surfaces already filter on cohort_id; this module is the
 * one rule for the few that are deliberately cross-cohort (the People rail, lesson comments, public
 * rooms, the demo gallery).
 *
 * A private cohort is `cohort_type = 'private_client'`. Create it with status 'closed': that, plus
 * the type, keeps it out of every public cohort list and out of batch placement. Neither blocks
 * sign-in.
 *
 * Failure: every function here lets a database error through. A caller that cannot tell whether a
 * viewer is private must fail the request, not show the wider list.
 */
import { Op } from 'sequelize';

export const PRIVATE_COHORT_TYPE = 'private_client';

export function isPrivateCohort(cohort: { cohort_type?: string | null } | null | undefined): boolean {
  return String(cohort?.cohort_type ?? '').toLowerCase() === PRIVATE_COHORT_TYPE;
}

/** Lazy so importing this from a hot module never opens the database at load time. */
async function models() {
  return import('../../models');
}

export async function isPrivateCohortId(cohortId: string | null | undefined): Promise<boolean> {
  if (!cohortId) return false;
  const { Cohort } = await models();
  return isPrivateCohort(await Cohort.findByPk(cohortId, { attributes: ['id', 'cohort_type'] }));
}

export async function privateCohortIds(): Promise<string[]> {
  const { Cohort } = await models();
  const rows = await Cohort.findAll({ where: { cohort_type: PRIVATE_COHORT_TYPE }, attributes: ['id'] });
  return (rows || []).map((c) => c.id);
}

/** A Sequelize condition for an `enrollment_id` column, or null when nothing needs hiding. */
export type PeerCondition = { [Op.in]: string[] } | { [Op.notIn]: string[] } | null;

/**
 * Whose content this viewer may see on a cross-cohort surface:
 *  - a private member: their own cohort only;
 *  - everyone else: everyone except members of private cohorts.
 */
export async function peerCondition(viewerCohortId: string | null | undefined): Promise<PeerCondition> {
  const { Enrollment } = await models();
  const idsIn = async (cohortIds: string[]): Promise<string[]> =>
    (await Enrollment.findAll({ where: { cohort_id: { [Op.in]: cohortIds } }, attributes: ['id'] })).map((e) => e.id);

  const hidden = await privateCohortIds();
  if (viewerCohortId && hidden.includes(viewerCohortId)) return { [Op.in]: await idsIn([viewerCohortId]) };
  if (!hidden.length) return null;
  const ids = await idsIn(hidden);
  return ids.length ? { [Op.notIn]: ids } : null;
}
