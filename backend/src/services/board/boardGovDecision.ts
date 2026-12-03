/**
 * Ali's bid decision on a gov contract (CC-20261201-4x3a, Ali 2026-12-03): "These aren't in build - We are still trying to
 * decide on them. I'm expecting the brief update you just made for those."
 *
 * The platform calls a contract 'in_build' as soon as it is approved in the workspace and interns are assigned (govPipeline),
 * which happens BEFORE Ali has decided to bid. So the board keeps his decision itself: a contract is DECIDING until Ali or Kes
 * presses "We're bidding", and its Brief leads with the bid rubric while deciding. Undo sets it back to deciding.
 *
 * Storage: board_gov_decisions, one row per decided contract (row present = bidding). Idempotent: deciding twice is the same
 * row (ON CONFLICT DO NOTHING keeps who decided first); back to deciding deletes it.
 * Failure: writes propagate (the route answers 500). decidedSet never throws: a read failure is logged and gives null, and the
 * callers then show the platform's own stage, as before this change.
 */
import type { Rows } from './ticketStore';

export type GovDecision = 'bid' | 'deciding';
export interface Decided { by: string; at: string }

const defaultRows: Rows = async <T>(sql: string, replacements: Record<string, unknown>) => {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const out: unknown = await sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  return out as T[];
};

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : String(v));

/** Pure. A live contract is deciding until Ali or Kes decides to bid; a passed one never is. */
export function isDeciding(stage: string, decided: Decided | undefined): boolean {
  return stage !== 'passed' && !decided;
}

/** Records Ali's (or Kes's) decision. 'bid' keeps the first decider; 'deciding' undoes it. */
export async function setGovDecision(projectId: string, decision: GovDecision, by: string, rows: Rows = defaultRows): Promise<void> {
  if (decision === 'bid') {
    await rows('INSERT INTO board_gov_decisions (project_id, decided_by) VALUES (:projectId, :by) ON CONFLICT (project_id) DO NOTHING RETURNING project_id', { projectId, by });
  } else {
    await rows('DELETE FROM board_gov_decisions WHERE project_id = :projectId RETURNING project_id', { projectId });
  }
}

/** Which of these contracts are decided (bidding). null when the read failed (logged): callers fall back to the platform stage. */
export async function decidedSet(projectIds: string[], rows: Rows = defaultRows): Promise<Map<string, Decided> | null> {
  if (!projectIds.length) return new Map();
  try {
    const found = await rows<{ project_id: string; decided_by: string; decided_at: Date | string }>(
      'SELECT project_id, decided_by, decided_at FROM board_gov_decisions WHERE project_id IN (:ids)', { ids: projectIds });
    return new Map(found.map((r) => [r.project_id, { by: r.decided_by, at: iso(r.decided_at) }]));
  } catch (err) {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'board_gov_decision_read_failed',
      outcome: 'failure', error_class: (err as Error)?.name ?? 'UnknownError', context: { count: projectIds.length } }));
    return null;
  }
}
