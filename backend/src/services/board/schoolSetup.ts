import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { supportRoomSlug } from './schoolSupportRoom';

/**
 * SYNAPSE School setup status and the staff batch grid (SE1.7, CC-20261205-sch1).
 *
 *   setup   SYNAPSE's day-one page runs six checks and POSTs the results. One row per enrollment, upserted, so posting
 *           the same results twice leaves the same row (idempotent); a later post replaces the earlier one.
 *   grid    each student of a batch is exactly ONE of, in this order (the first that applies wins):
 *             help          a question of theirs is open in the batch's #support room (kind 'question', status 'open')
 *             not_started   SYNAPSE has never posted their setup
 *             stuck         setup posted, but not all six checks pass
 *             quiet         set up, but no card completed in the last 7 days
 *             set_up        set up, and completed a card in the last 7 days
 *           The design's legend: red = help, grey = not_started / stuck, amber = quiet, green = set_up.
 *
 * Failure: each read is one statement; an error propagates to the route (500, logged). classify() is pure.
 */
export const SETUP_CHECKS = ['vscode', 'node', 'git', 'claude_installed', 'claude_signed_in', 'colaberry_signed_in'] as const;
export type SetupCheckId = (typeof SETUP_CHECKS)[number];
export interface SetupCheck { id: SetupCheckId; ok: boolean; detail?: string }

export const GRID_STATES = ['help', 'not_started', 'stuck', 'quiet', 'set_up'] as const;
export type GridState = (typeof GRID_STATES)[number];
export const QUIET_DAYS = 7;

export interface StudentSignals { setupPosted: boolean; setupAllOk: boolean; lastCompletedAt: Date | null; openQuestions: number }

/** Pure: exactly one state per student. */
export function classify(s: StudentSignals, now: Date): GridState {
  if (s.openQuestions > 0) return 'help';
  if (!s.setupPosted) return 'not_started';
  if (!s.setupAllOk) return 'stuck';
  const active = s.lastCompletedAt !== null && now.getTime() - s.lastCompletedAt.getTime() <= QUIET_DAYS * 86400e3;
  return active ? 'set_up' : 'quiet';
}

export interface GridStudent { enrollmentId: string; name: string; state: GridState; failedChecks: SetupCheckId[]; lastCompletedAt: string | null; openQuestions: number }

export interface SetupStore {
  upsert(enrollmentId: string, cohortId: string | null, checks: SetupCheck[]): Promise<void>;
  roster(cohortId: string): Promise<Array<{ id: string; full_name: string }>>;
  setups(enrollmentIds: string[]): Promise<Array<{ enrollment_id: string; checks: SetupCheck[] }>>;
  lastCompleted(enrollmentIds: string[]): Promise<Array<{ enrollment_id: string; last: string | Date | null }>>;
  openQuestions(cohortId: string): Promise<Array<{ enrollment_id: string; n: number | string }>>;
}

export async function batchGrid(cohortId: string, store: SetupStore = sqlSetupStore, now = new Date()): Promise<GridStudent[]> {
  const roster = await store.roster(cohortId);
  if (!roster.length) return [];
  const ids = roster.map((r) => String(r.id));
  const [setups, last, open] = await Promise.all([store.setups(ids), store.lastCompleted(ids), store.openQuestions(cohortId)]);
  const setupOf = new Map(setups.map((s) => [String(s.enrollment_id), s.checks]));
  const lastOf = new Map(last.map((l) => [String(l.enrollment_id), l.last ? new Date(l.last) : null]));
  const openOf = new Map(open.map((o) => [String(o.enrollment_id), Number(o.n)]));
  return roster.map((r) => {
    const id = String(r.id);
    const checks = setupOf.get(id);
    const failed = (checks ?? []).filter((c) => !c.ok).map((c) => c.id);
    const signals: StudentSignals = { setupPosted: !!checks, setupAllOk: !!checks && failed.length === 0 && checks.length === SETUP_CHECKS.length,
      lastCompletedAt: lastOf.get(id) ?? null, openQuestions: openOf.get(id) ?? 0 };
    return { enrollmentId: id, name: r.full_name || 'Student', state: classify(signals, now), failedChecks: failed,
      lastCompletedAt: signals.lastCompletedAt ? signals.lastCompletedAt.toISOString() : null, openQuestions: signals.openQuestions };
  }).sort((a, b) => GRID_STATES.indexOf(a.state) - GRID_STATES.indexOf(b.state) || a.name.localeCompare(b.name));
}

const select = async <T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> =>
  (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as T[];

export const sqlSetupStore: SetupStore = {
  async upsert(enrollmentId, cohortId, checks) {
    await sequelize.query(
      `INSERT INTO board_school_setup (enrollment_id, cohort_id, checks, updated_at) VALUES (:e, :c, CAST(:checks AS JSONB), NOW())
       ON CONFLICT (enrollment_id) DO UPDATE SET cohort_id = EXCLUDED.cohort_id, checks = EXCLUDED.checks, updated_at = NOW()`,
      { replacements: { e: enrollmentId, c: cohortId, checks: JSON.stringify(checks) } });
  },
  roster: (cohortId) => select(`SELECT id, full_name FROM enrollments WHERE cohort_id = :c AND status = 'active'
    AND (tier IS NULL OR tier <> 'guest') ORDER BY full_name LIMIT 500`, { c: cohortId }),
  setups: (ids) => select(`SELECT enrollment_id, checks FROM board_school_setup WHERE enrollment_id IN (:ids)`, { ids }),
  lastCompleted: (ids) => select(`SELECT enrollment_id, MAX(completed_at) AS last FROM timeline_card_progress
    WHERE enrollment_id IN (:ids) AND completed_at IS NOT NULL GROUP BY enrollment_id`, { ids }),
  openQuestions: (cohortId) => select(`SELECT m.enrollment_id, COUNT(*) AS n FROM room_messages m JOIN community_rooms r ON r.id = m.room_id
    WHERE r.slug = :slug AND m.kind = 'question' AND m.question_status = 'open' AND m.deleted_at IS NULL AND m.enrollment_id IS NOT NULL
    GROUP BY m.enrollment_id`, { slug: supportRoomSlug(cohortId) }),
};
