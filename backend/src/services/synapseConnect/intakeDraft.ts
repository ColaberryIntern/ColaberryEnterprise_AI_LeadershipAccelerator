import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { withTimeout } from '../../utils/withTimeout';
import { logConnect } from './connectLog';
import { draftPrefill, missingFields, type CardSnapshot, type DraftPerson } from './intakeDraftPrefill';

/**
 * SC9.1 (R5_DESIGN_NOTE.md D4): the draft intake a card signup starts, and its one-time promotion.
 *
 * The draft lives in enterprise_intake_drafts, never in enterprise_intakes: about 20 schedulers, the admin and board
 * lists read that table unfiltered, and a create there opens a Basecamp list at once. So a draft creates no intake row,
 * Basecamp item, email or demo; nothing but this module reads the table.
 *
 * createDraftAtClaim: after the card claim (a proven email). One per account (unique enrollment_id, INSERT ... ON CONFLICT
 * DO NOTHING). A person whose account or email already has an intake gets no draft.
 *
 * promoteDraft, claim first, because the create cannot be undone (a Basecamp list) and takes no transaction:
 *   1. a conditional claim (not promoted, not claimed in the last 10 minutes, fewer than 3 attempts); only one caller wins;
 *   2. an intake already there for the draft's lead or lowercased email is linked, nothing created (recovers a create
 *      that succeeded when step 4 did not record it; org alone is not enough, accountSoon links orgs later);
 *   3. create with a 30 s timeout; 4. record the intake id and clear the claim.
 * Failures: a timeout keeps the claim (the create may still finish) until the 10-minute window passes; an error releases
 * it and logs synapse_connect_draft_promote_failed with its class; after 3 attempts the draft stops promoting and an
 * error line names it for manual triage. No automatic retry: each attempt is the person's own tap.
 */
export const STALE_CLAIM_MINUTES = 10;
export const MAX_PROMOTE_ATTEMPTS = 3;
export const PROMOTE_TIMEOUT_MS = 30_000;

export interface DraftRow {
  id: string; enrollment_id: string; org_id: string | null; lead_id: number | null; answers: Record<string, unknown>;
  source_session_id: string | null; promoted_intake_id: string | null; promoting_at: Date | null; promote_attempts: number;
}
export interface DraftStore {
  insertOnce(row: Omit<DraftRow, 'id' | 'promoted_intake_id' | 'promoting_at' | 'promote_attempts'>): Promise<boolean>;
  find(id: string): Promise<DraftRow | null>;
  claim(id: string): Promise<boolean>;
  release(id: string): Promise<void>;
  record(id: string, intakeId: string): Promise<void>;
}
export interface DraftDeps {
  store: DraftStore;
  loadCard(sessionId: string): Promise<(CardSnapshot & { lead_id: number | null }) | null>;
  loadPerson(enrollmentId: string): Promise<DraftPerson | null>;
  orgIdFor(enrollmentId: string): Promise<string | null>;
  accountHasIntake(orgId: string | null, email: string): Promise<boolean>;
  existingIntakeFor(leadId: number | null, email: string): Promise<string | null>;
  createIntake(answers: Record<string, unknown>): Promise<string>;
  timeoutMs?: number;
}

export type DraftCreateResult = 'created' | 'exists' | 'has_intake' | 'no_person';
export type PromoteResult =
  | { outcome: 'promoted' | 'linked' | 'already_promoted'; intakeId: string }
  | { outcome: 'incomplete'; missing: string[] }
  | { outcome: 'not_found' | 'in_progress' | 'timeout' | 'failed' | 'capped' };

const errorClassOf = (err: unknown): string => (err as { name?: string })?.name || 'UnknownError';

export async function createDraftAtClaim(
  input: { sessionId: string; enrollmentId: string; correlationId: string }, deps: DraftDeps,
): Promise<DraftCreateResult> {
  const person = await deps.loadPerson(input.enrollmentId);
  if (!person) return 'no_person';
  const orgId = await deps.orgIdFor(input.enrollmentId);
  const log = (result: DraftCreateResult) => logConnect({ level: 'info', event: 'synapse_connect_draft_created', correlationId: input.correlationId,
    outcome: 'success', context: { enrollment_id: input.enrollmentId, session_id: input.sessionId, result } });
  if (await deps.accountHasIntake(orgId, person.email.toLowerCase())) { log('has_intake'); return 'has_intake'; }
  const card = await deps.loadCard(input.sessionId);
  const inserted = await deps.store.insertOnce({
    enrollment_id: input.enrollmentId, org_id: orgId, lead_id: card?.lead_id ?? null,
    answers: draftPrefill(card, person), source_session_id: card ? input.sessionId : null,
  });
  const result: DraftCreateResult = inserted ? 'created' : 'exists';
  log(result);
  return result;
}

export async function promoteDraft(draftId: string, correlationId: string, deps: DraftDeps): Promise<PromoteResult> {
  const row = await deps.store.find(draftId);
  if (!row) return { outcome: 'not_found' };
  if (row.promoted_intake_id) return { outcome: 'already_promoted', intakeId: row.promoted_intake_id };
  const ctx = { draft_id: row.id, enrollment_id: row.enrollment_id };
  if (row.promote_attempts >= MAX_PROMOTE_ATTEMPTS) {
    logConnect({ level: 'error', event: 'synapse_connect_draft_promote_capped', correlationId, outcome: 'failure', errorClass: 'PromoteAttemptsExhausted', context: { ...ctx, attempts: row.promote_attempts } });
    return { outcome: 'capped' };
  }
  const missing = missingFields(row.answers);
  if (missing.length > 0) return { outcome: 'incomplete', missing };
  if (!(await deps.store.claim(row.id))) return { outcome: 'in_progress' };

  const email = String(row.answers.email || '').toLowerCase();
  const existing = await deps.existingIntakeFor(row.lead_id, email);
  if (existing) {
    await deps.store.record(row.id, existing);
    logConnect({ level: 'info', event: 'synapse_connect_draft_promoted', correlationId, outcome: 'success', context: { ...ctx, intake_id: existing, linked: true } });
    return { outcome: 'linked', intakeId: existing };
  }
  const started = Date.now();
  try {
    const intakeId = await withTimeout(deps.createIntake(row.answers), deps.timeoutMs ?? PROMOTE_TIMEOUT_MS, 'createEnterpriseIntake');
    await deps.store.record(row.id, intakeId);
    logConnect({ level: 'info', event: 'synapse_connect_draft_promoted', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { ...ctx, intake_id: intakeId, linked: false } });
    return { outcome: 'promoted', intakeId };
  } catch (err) {
    const errorClass = errorClassOf(err);
    if (errorClass === 'TimeoutError') {
      // The create may still finish: keep the claim. The next attempt after the stale window links it (step 2).
      logConnect({ level: 'warn', event: 'synapse_connect_draft_promote_timeout', correlationId, outcome: 'partial', errorClass, durationMs: Date.now() - started, context: ctx });
      return { outcome: 'timeout' };
    }
    await deps.store.release(row.id);
    const attempts = row.promote_attempts + 1;
    logConnect({ level: attempts >= MAX_PROMOTE_ATTEMPTS ? 'error' : 'warn', event: 'synapse_connect_draft_promote_failed', correlationId, outcome: 'failure', errorClass,
      durationMs: Date.now() - started, context: { ...ctx, attempts, message: (err as Error)?.message?.slice(0, 200), ...(attempts >= MAX_PROMOTE_ATTEMPTS ? { triage: 'promotion stopped; manual review' } : {}) } });
    return { outcome: 'failed' };
  }
}

const rows = <T>(r: unknown): T[] => (Array.isArray(r) ? r : []) as T[];

/** The Postgres store. The claim is the one conditional UPDATE that makes promotion happen once. */
export const sequelizeDraftStore: DraftStore = {
  async insertOnce(row) {
    const res = await sequelize.query(
      `INSERT INTO enterprise_intake_drafts (enrollment_id, org_id, lead_id, answers, source_session_id)
       VALUES (:enrollment_id, :org_id, :lead_id, CAST(:answers AS JSONB), :source_session_id)
       ON CONFLICT (enrollment_id) DO NOTHING RETURNING id`,
      { replacements: { ...row, answers: JSON.stringify(row.answers) }, type: QueryTypes.SELECT },
    );
    return rows(res).length === 1;
  },
  async find(id) {
    const res = await sequelize.query(
      `SELECT id, enrollment_id, org_id, lead_id, answers, source_session_id, promoted_intake_id, promoting_at, promote_attempts
       FROM enterprise_intake_drafts WHERE id = :id`, { replacements: { id }, type: QueryTypes.SELECT });
    return rows<DraftRow>(res)[0] ?? null;
  },
  async claim(id) {
    const res = await sequelize.query(
      `UPDATE enterprise_intake_drafts SET promoting_at = NOW(), promote_attempts = promote_attempts + 1, updated_at = NOW()
       WHERE id = :id AND promoted_intake_id IS NULL AND promote_attempts < :max
         AND (promoting_at IS NULL OR promoting_at < NOW() - make_interval(mins => :stale))
       RETURNING id`, { replacements: { id, max: MAX_PROMOTE_ATTEMPTS, stale: STALE_CLAIM_MINUTES }, type: QueryTypes.SELECT });
    return rows(res).length === 1;
  },
  async release(id) {
    await sequelize.query('UPDATE enterprise_intake_drafts SET promoting_at = NULL, updated_at = NOW() WHERE id = :id AND promoted_intake_id IS NULL', { replacements: { id } });
  },
  async record(id, intakeId) {
    await sequelize.query('UPDATE enterprise_intake_drafts SET promoted_intake_id = :intakeId, promoting_at = NULL, updated_at = NOW() WHERE id = :id', { replacements: { id, intakeId } });
  },
};
