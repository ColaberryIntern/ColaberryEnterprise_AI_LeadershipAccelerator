/**
 * clientPlanStore - the client plan's state on its intake row, and the claim that lets one run at a time write it.
 *
 * A claim is one conditional UPDATE that stamps a time and a fresh token. It goes stale after 45 minutes, so a crashed
 * run never blocks the client. A result is written only while the token is still ours: a slow old run that lost its
 * claim cannot overwrite the newer run's plan.
 */
import { randomUUID } from 'crypto';
import { literal, Op } from 'sequelize';
import EnterpriseIntake from '../../../models/EnterpriseIntake';
import { EMPTY_NOTES, type ClientPlanNotes, type SourceReportRow } from './clientPlanSources';
import type { PlanFlag } from './clientPlanChecks';

export const CLAIM_STALE_MS = 45 * 60 * 1000;
/** Automatic tries for one client. The button on the client page is not limited by it. */
export const MAX_AUTO_ATTEMPTS = 3;

export interface ClientPlanState {
  status: 'ready' | 'failed' | 'approved';
  at: string;
  /** Set once a plan was saved. A failed later run keeps the plan before it. */
  version?: number;
  sha?: string;
  stories?: number;
  requirements?: number;
  releases?: number;
  flags?: PlanFlag[];
  sources?: SourceReportRow[];
  error_class?: string;
  error?: string;
  approved_by?: string;
}

export type PlanRow = Pick<EnterpriseIntake, 'client_plan' | 'client_plan_notes' | 'client_plan_claimed_at' | 'client_plan_attempts'>;

export const planStateOf = (i: Pick<PlanRow, 'client_plan'>): ClientPlanState | null => (i.client_plan as ClientPlanState | null) ?? null;

export function planNotesOf(i: Pick<PlanRow, 'client_plan_notes'>): ClientPlanNotes {
  const n = i.client_plan_notes as Partial<ClientPlanNotes> | null;
  return n ? { kickoff: String(n.kickoff || ''), decisions: Array.isArray(n.decisions) ? n.decisions : [] } : EMPTY_NOTES;
}

export const planRunning = (i: Pick<PlanRow, 'client_plan_claimed_at'>, now = new Date()): boolean =>
  Boolean(i.client_plan_claimed_at && now.getTime() - new Date(i.client_plan_claimed_at).getTime() < CLAIM_STALE_MS);

const free = (now: Date) => ({ [Op.or]: [{ client_plan_claimed_at: null }, { client_plan_claimed_at: { [Op.lt]: new Date(now.getTime() - CLAIM_STALE_MS) } }] });

/** The token, or null when someone else holds the claim (or, for an automatic run, the tries are used up). */
export async function claimClientPlan(intakeId: string, opts: { auto: boolean }, now = new Date()): Promise<string | null> {
  const token = randomUUID();
  const [won] = await EnterpriseIntake.update(
    {
      client_plan_claimed_at: now, client_plan_claim_token: token,
      ...(opts.auto ? { client_plan_attempts: literal('client_plan_attempts + 1') } : {}),
    } as unknown as Partial<EnterpriseIntake>,
    { where: { id: intakeId, ...(opts.auto ? { client_plan_attempts: { [Op.lt]: MAX_AUTO_ATTEMPTS } } : {}), ...free(now) } as Record<string | symbol, unknown> },
  );
  return won === 1 ? token : null;
}

/** Still ours? Also restarts the 45 minutes, so nobody can take it over between this and the save that follows. */
export async function holdClientPlanClaim(intakeId: string, token: string, now = new Date()): Promise<boolean> {
  const [kept] = await EnterpriseIntake.update({ client_plan_claimed_at: now } as Partial<EnterpriseIntake>,
    { where: { id: intakeId, client_plan_claim_token: token } });
  return kept === 1;
}

/**
 * Write the outcome and let the claim go, in one step. False = the claim was lost and nothing was written.
 * `undefined` = the state was never read, so only the claim is let go: a plan must not be lost to a failed read.
 */
export async function finishClientPlan(intakeId: string, token: string, state: ClientPlanState | null | undefined): Promise<boolean> {
  const [saved] = await EnterpriseIntake.update(
    { ...(state === undefined ? {} : { client_plan: state }), client_plan_claimed_at: null, client_plan_claim_token: null } as Partial<EnterpriseIntake>,
    { where: { id: intakeId, client_plan_claim_token: token } },
  );
  return saved === 1;
}

export async function saveClientPlanNotes(intakeId: string, notes: ClientPlanNotes): Promise<void> {
  await EnterpriseIntake.update({ client_plan_notes: notes } as Partial<EnterpriseIntake>, { where: { id: intakeId } });
}
