import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { SessionBlueprint } from './deckBlueprint';
import type { Locks } from './blueprintEdits';

/**
 * Blueprint rows (WL4.2): one per plan and topic. Writing a blueprint is a paid background call, so it
 * is claimed with one guarded upsert: a second click while one is writing gets the running row, never a
 * second call. A writer that stops updating (the server restarted) can be claimed again after
 * STALE_MINUTES. Each claim carries a fresh attempt number, so a replaced writer cannot finish.
 */
export const STALE_MINUTES = 30;
export type BlueprintStatus = 'writing' | 'ready' | 'failed';
export interface BlueprintRow {
  plan_id: string; topic_id: string; status: BlueprintStatus; blueprint: SessionBlueprint | null; problems: string[];
  error: string | null; model: string | null; attempts: number; stale: boolean;
  /** WL9.6: Ali's reviewed edits and the ones the last new plan could not place. */
  locked: Locks; locks_not_placed: string[];
}

const COLUMNS = `plan_id, topic_id, status, blueprint, problems, error, model, attempts, locked, locks_not_placed,
  (status = 'writing' AND heartbeat_at < NOW() - INTERVAL '${STALE_MINUTES} minutes') AS stale`;

export async function getBlueprint(planId: string, topicId: string): Promise<BlueprintRow | null> {
  const rows = await sequelize.query<BlueprintRow>(`SELECT ${COLUMNS} FROM weekly_live_blueprints WHERE plan_id = :planId AND topic_id = :topicId`,
    { replacements: { planId, topicId }, type: QueryTypes.SELECT });
  return rows[0] || null;
}

/**
 * Claim the writer for a plan's topic. Returns the attempt number to write with, or null when another
 * writer is still live. A ready blueprint is only replaced when `replace` is set (Write it again).
 */
export async function claimWriter(planId: string, topicId: string, model: string, replace: boolean): Promise<number | null> {
  const rows = await sequelize.query<{ attempts: number }>(
    `INSERT INTO weekly_live_blueprints (plan_id, topic_id, status, model, attempts, heartbeat_at)
     VALUES (:planId, :topicId, 'writing', :model, 1, NOW())
     ON CONFLICT (plan_id, topic_id) DO UPDATE SET status = 'writing', error = NULL, problems = '[]'::jsonb, model = EXCLUDED.model,
       attempts = weekly_live_blueprints.attempts + 1, heartbeat_at = NOW()
     WHERE weekly_live_blueprints.status = 'failed'
        OR (weekly_live_blueprints.status = 'ready' AND :replace)
        OR (weekly_live_blueprints.status = 'writing' AND weekly_live_blueprints.heartbeat_at < NOW() - INTERVAL '${STALE_MINUTES} minutes')
     RETURNING attempts`,
    { replacements: { planId, topicId, model, replace }, type: QueryTypes.SELECT },
  );
  return rows[0]?.attempts ?? null;
}

/** Finish a claimed writer. Only the attempt that holds the claim can finish it; returns whether it did. */
export async function finishWriter(planId: string, topicId: string, attempt: number, result:
  { status: 'ready'; blueprint: SessionBlueprint; notPlaced?: string[] } | { status: 'failed'; error: string; problems: string[] }): Promise<boolean> {
  const rows = await sequelize.query<{ plan_id: string }>(
    `UPDATE weekly_live_blueprints SET status = :status, blueprint = CAST(:blueprint AS JSONB), error = :error, problems = CAST(:problems AS JSONB), heartbeat_at = NOW(),
       locks_not_placed = CASE WHEN :status = 'ready' THEN CAST(:notPlaced AS JSONB) ELSE locks_not_placed END
     WHERE plan_id = :planId AND topic_id = :topicId AND attempts = :attempt AND status = 'writing' RETURNING plan_id`,
    { replacements: {
      planId, topicId, attempt, status: result.status,
      blueprint: result.status === 'ready' ? JSON.stringify(result.blueprint) : null,
      error: result.status === 'failed' ? result.error.slice(0, 400) : null,
      problems: JSON.stringify(result.status === 'failed' ? result.problems.slice(0, 40) : []),
      notPlaced: JSON.stringify(result.status === 'ready' ? result.notPlaced ?? [] : []),
    }, type: QueryTypes.SELECT },
  );
  return rows.length > 0;
}

/**
 * Save Ali's reviewed edits (WL9.6): the edited blueprint and the new locks, merged into the existing ones.
 * Only a ready row is edited, so an edit never lands on a plan that is being rewritten. Returns whether it did.
 * Idempotent: the same edits again leave the same blueprint and the same locks.
 */
export async function saveEdits(planId: string, topicId: string, blueprint: SessionBlueprint, locks: Locks): Promise<boolean> {
  const rows = await sequelize.query<{ plan_id: string }>(
    `UPDATE weekly_live_blueprints SET blueprint = CAST(:blueprint AS JSONB), locked = locked || CAST(:locks AS JSONB)
     WHERE plan_id = :planId AND topic_id = :topicId AND status = 'ready' RETURNING plan_id`,
    { replacements: { planId, topicId, blueprint: JSON.stringify(blueprint), locks: JSON.stringify(locks) }, type: QueryTypes.SELECT },
  );
  return rows.length > 0;
}

/** Stop keeping these edits on a new plan. The blueprint keeps its current text; only the lock goes. */
export async function unlock(planId: string, topicId: string, paths: string[]): Promise<void> {
  await sequelize.query(
    `UPDATE weekly_live_blueprints SET locked = locked - ARRAY(SELECT jsonb_array_elements_text(CAST(:paths AS JSONB))),
       locks_not_placed = COALESCE((SELECT jsonb_agg(p) FROM jsonb_array_elements(locks_not_placed) p
         WHERE NOT (CAST(:paths AS JSONB) @> jsonb_build_array(p))), '[]'::jsonb)
     WHERE plan_id = :planId AND topic_id = :topicId`,
    { replacements: { planId, topicId, paths: JSON.stringify(paths) } },
  );
}
