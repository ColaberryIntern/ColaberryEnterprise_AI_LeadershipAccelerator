/**
 * researchClaim - one research run per intake at a time, across processes (2026-12-22 hardening).
 *
 * Before: researchIntake guarded with an in-memory Set and a read-then-write attempt count, so a second
 * process (a one-off script, a second backend) passed the same check and researched again. That happened
 * on Kahn Mechanical on 2026-12-22: three dossier calls, $0.87 instead of $0.28.
 * Now the claim is ONE conditional UPDATE (bump attempts, stamp research_claimed_at) that only one caller
 * can win. A claim older than CLAIM_STALE_MS (a crashed run) can be taken over.
 *
 * Failure modes: a database error throws to the caller (researchIntake records nothing and the sweep
 * retries in 5 minutes). Not handled: a run longer than 15 minutes can be overlapped; a research run is
 * bounded well under that (dossier 180 s, model and news calls with their own timeouts).
 */
import { Op, literal } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';

export const CLAIM_STALE_MS = 15 * 60 * 1000;
/** Tries a first research run gets. Lives here (not in enterpriseIntakeResearch) so the client detail can read it without that module's imports. */
export const MAX_RESEARCH_ATTEMPTS = 3;

const free = (now: Date) => ({
  [Op.or]: [{ research_claimed_at: null }, { research_claimed_at: { [Op.lt]: new Date(now.getTime() - CLAIM_STALE_MS) } }],
});

/** Claim a FIRST research run: not researched, interviewed, under the attempt cap, nobody else running. Bumps the attempt count. */
export async function claimResearch(intakeId: string, maxAttempts: number, now = new Date()): Promise<boolean> {
  const [n] = await EnterpriseIntake.update(
    { research_claimed_at: now, research_attempts: literal('research_attempts + 1') } as unknown as Partial<EnterpriseIntake>,
    { where: { id: intakeId, researched_at: null, understanding_id: { [Op.ne]: null }, research_attempts: { [Op.lt]: maxAttempts }, ...free(now) } as Record<string | symbol, unknown> },
  );
  return n === 1;
}

/** Claim a researched intake for a follow-up (the dossier backfill). Never bumps the research attempts. */
export async function claimResearched(intakeId: string, now = new Date()): Promise<boolean> {
  const [n] = await EnterpriseIntake.update(
    { research_claimed_at: now } as Partial<EnterpriseIntake>,
    { where: { id: intakeId, researched_at: { [Op.ne]: null }, ...free(now) } as Record<string | symbol, unknown> },
  );
  return n === 1;
}

export async function releaseResearch(intakeId: string): Promise<void> {
  await EnterpriseIntake.update({ research_claimed_at: null } as Partial<EnterpriseIntake>, { where: { id: intakeId } });
}

/** True while a run holds a fresh claim. The admin "Research again" refuses then, instead of resetting a live run. */
export function researchRunning(i: { research_claimed_at?: Date | string | null }, now = new Date()): boolean {
  if (!i.research_claimed_at) return false;
  return now.getTime() - new Date(i.research_claimed_at).getTime() < CLAIM_STALE_MS;
}

export type ResearchState = 'not_interviewed' | 'waiting' | 'running' | 'done' | 'gave_up';

/** Where the research stands, for the admin page and the E-Intake file. Pure. */
export function researchStateOf(
  i: { understanding_id?: string | null; researched_at?: Date | string | null; research_attempts?: number | null; research_claimed_at?: Date | string | null },
  maxAttempts: number,
  now = new Date(),
): ResearchState {
  if (i.researched_at) return 'done';
  if (!i.understanding_id) return 'not_interviewed';
  if (researchRunning(i, now)) return 'running';
  if ((i.research_attempts || 0) >= maxAttempts) return 'gave_up';
  return 'waiting';
}
