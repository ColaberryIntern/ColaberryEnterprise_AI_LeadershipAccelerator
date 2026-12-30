import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { SCANNER_MIN_SOURCES } from './connectScanner';

/**
 * One-time repair (Ali 2026-12-30): mark the email-scanner visits that landed before live detection shipped
 * (connectScanner.ts). The CLI is scripts/backfillConnectScannerSessions.ts; the rule and the SQL live here so they are
 * unit tested.
 *
 * THE RULE. A scanner burst is a group of sessions created within BACKFILL_GROUP_SECONDS of the group's first session
 * that spans SCANNER_MIN_SOURCES or more distinct sources, where every session in it did nothing: zero connect_events,
 * no answer_text, no lead_id, no signup_email, and is not internal. Historical rows have no client_key, so the group is
 * by time alone; the "did nothing" filter is what keeps a real visitor out (a person who tapped, answered or shared
 * details is never a candidate). Already-marked rows take part in grouping but are never written again.
 *
 * HAND-MARKED. Four sessions were marked internal by hand on 2026-12-30 because they were the scanner. They move to
 * is_internal = false, is_scanner = true, only while still internal with zero events.
 *
 * IDEMPOTENT by construction: every write is guarded (is_scanner = false; is_internal = true for the hand-marked), so a
 * second run marks 0. ONE transaction: the move, the read and the marks commit together or not at all. The dry run
 * runs the very same statements in the same transaction and ROLLS BACK, so what it prints is exactly what --apply
 * would write. A statement timeout bounds every statement; there is no retry (rerun the script).
 */
export const BACKFILL_GROUP_SECONDS = 5;
export const BACKFILL_TIMEOUT_MS = 30_000;

export const HAND_MARKED_SCANNER_IDS: readonly string[] = [
  '9b794ab3-7d48-4a72-bb0c-e8717ed2cf1a',
  '4253104c-9310-4b46-b8b2-43bba3f24d62',
  '4f996a26-0855-4c15-a56e-40b3f3e341d5',
  '5324299e-6709-4c62-b537-2bc6eb74d048',
];

export interface BackfillCandidate {
  id: string;
  field_lead_source_id: string;
  slug: string | null;
  created_at: Date;
  is_scanner: boolean;
}

export interface BurstGroup { started_at: Date; sessions: BackfillCandidate[]; to_mark: string[] }

/** Group candidates (any order) into bursts; only groups spanning enough distinct sources are returned. */
export function planBursts(candidates: readonly BackfillCandidate[]): BurstGroup[] {
  const sorted = [...candidates].sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || a.id.localeCompare(b.id));
  const groups: BackfillCandidate[][] = [];
  for (const c of sorted) {
    const g = groups[groups.length - 1];
    if (g && c.created_at.getTime() - g[0].created_at.getTime() <= BACKFILL_GROUP_SECONDS * 1000) g.push(c);
    else groups.push([c]);
  }
  return groups
    .filter((g) => new Set(g.map((c) => c.field_lead_source_id)).size >= SCANNER_MIN_SOURCES)
    .map((g) => ({ started_at: g[0].created_at, sessions: g, to_mark: g.filter((c) => !c.is_scanner).map((c) => c.id) }));
}

export const MOVE_HAND_MARKED_SQL = `UPDATE connect_sessions s SET is_internal = false, is_scanner = true, updated_at = NOW()
WHERE s.id IN (:ids) AND s.is_internal = true AND NOT EXISTS (SELECT 1 FROM connect_events e WHERE e.session_id = s.id)
RETURNING s.id::text AS id`;

export const CANDIDATES_SQL = `SELECT s.id::text AS id, s.field_lead_source_id::text AS field_lead_source_id, f.slug, s.created_at, s.is_scanner
FROM connect_sessions s LEFT JOIN field_lead_sources f ON f.id = s.field_lead_source_id
WHERE s.is_internal = false AND s.answer_text IS NULL AND s.lead_id IS NULL AND s.signup_email IS NULL
  AND NOT EXISTS (SELECT 1 FROM connect_events e WHERE e.session_id = s.id)
ORDER BY s.created_at, s.id`;

export const MARK_SCANNER_SQL = `UPDATE connect_sessions SET is_scanner = true, updated_at = NOW()
WHERE id IN (:ids) AND is_scanner = false AND is_internal = false
RETURNING id::text AS id`;

/** The three statements, run inside one transaction the runner opens. */
export interface BackfillDb {
  moveHandMarked(ids: readonly string[]): Promise<string[]>;
  candidates(): Promise<BackfillCandidate[]>;
  markScanner(ids: readonly string[]): Promise<string[]>;
}
/** Runs fn in one transaction; commits when apply is true, rolls back otherwise. */
export type InTransaction = <T>(apply: boolean, fn: (db: BackfillDb) => Promise<T>) => Promise<T>;

export interface BackfillResult {
  apply: boolean;
  moved: string[];
  groups: BurstGroup[];
  marked: string[];
}

export async function runScannerBackfill(apply: boolean, inTransaction: InTransaction = sequelizeInTransaction): Promise<BackfillResult> {
  return inTransaction(apply, async (db) => {
    const moved = await db.moveHandMarked(HAND_MARKED_SCANNER_IDS);
    const groups = planBursts(await db.candidates());
    const marked = await db.markScanner(groups.flatMap((g) => g.to_mark));
    return { apply, moved, groups, marked };
  });
}

function sequelizeDb(t: Transaction): BackfillDb {
  const ids = async (sql: string, list: readonly string[]): Promise<string[]> => (list.length === 0 ? [] : (
    await sequelize.query<{ id: string }>(sql, { replacements: { ids: [...list] }, type: QueryTypes.SELECT, transaction: t })
  ).map((r) => r.id));
  return {
    moveHandMarked: (list) => ids(MOVE_HAND_MARKED_SQL, list),
    async candidates() {
      const rows = await sequelize.query<BackfillCandidate>(CANDIDATES_SQL, { type: QueryTypes.SELECT, transaction: t });
      return rows.map((r) => ({ ...r, created_at: new Date(r.created_at), is_scanner: Boolean(r.is_scanner) }));
    },
    markScanner: (list) => ids(MARK_SCANNER_SQL, list),
  };
}

export const sequelizeInTransaction: InTransaction = async (apply, fn) => {
  const t = await sequelize.transaction();
  try {
    await sequelize.query(`SET LOCAL statement_timeout = ${BACKFILL_TIMEOUT_MS}`, { transaction: t });
    const out = await fn(sequelizeDb(t));
    if (apply) await t.commit(); else await t.rollback();
    return out;
  } catch (err) {
    // The original error is what the operator needs; a rollback that also fails (the connection is gone, or the
    // commit itself failed and already ended the transaction) is logged, never allowed to replace it.
    await t.rollback().catch((rollbackErr: unknown) => {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'synapse-connect', event: 'scanner_backfill_rollback_failed',
        outcome: 'failure', error_class: (rollbackErr as Error)?.name || 'UnknownError', context: { message: (rollbackErr as Error)?.message?.slice(0, 200) },
      }));
    });
    throw err;
  }
};
