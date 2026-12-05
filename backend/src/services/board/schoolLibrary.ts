import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { checkShare } from '../library/libraryCheck';
import { buildEnvelope, sha256Hex } from '../library/libraryHash';
import type { CheckResult, ShareInput } from '../library/libraryTypes';

/**
 * The SYNAPSE School Library (SE1.6, CC-20261205-sch1): students share skills and prompts with their batch, and ask for
 * Global (every school student). Separate from the staff Shared Library on purpose (logged deviation): adding a `school`
 * audience there would change library_versions' CHECK rule, which its readiness check compares exactly, so a mismatch
 * would 503 the staff Library. Here nothing of the staff Library changes; its SAFETY CHECK (checkShare) and its envelope
 * + sha256 (libraryHash) are reused unchanged, and no production env value is involved (BOARD_LIBRARY_AUDIENCE untouched).
 *
 *   share     checkShare first: any block finding (a secret, a command, a hidden character) refuses the share with the
 *             findings (file, line, rule; never the matched text). Warnings (an email, a personal path) are returned and
 *             the share goes live. Live for the student's own cohort at once. Idempotent per (enrollment, key): the same
 *             key with the same content replays; with different content it is a conflict.
 *   Global    scope 'global' marks the share `pending`. A mentor (mgmt_role 'mentor') or a board approver decides
 *             approve/reject, on the sha256 they read. An approver can reverse a decision: approved leaves Global
 *             (`reversed`), rejected enters it (`approved`). Every decision is a conditional UPDATE: two deciders at once,
 *             exactly one wins; the other gets `stale`.
 *   visible   a share is visible to a student when it is not withdrawn AND (it is their cohort's OR it is Global-approved).
 *
 * Failure: every store call is one statement; an error propagates to the route (500, logged). Nothing partial.
 */
export type ShareScope = 'batch' | 'global';
export type GlobalStatus = 'none' | 'pending' | 'approved' | 'rejected' | 'reversed';
export type DeciderRole = 'mentor' | 'approver';

export interface SchoolShareRow {
  id: string; cohort_id: string; submitter_enrollment_id: string; submitter_name: string; type: string; name: string;
  envelope: string; sha256: string; check_result: CheckResult; global_status: GlobalStatus; decided_by: string | null; created_at: string;
}
export interface Student { enrollmentId: string; cohortId: string | null; email: string; name: string }

export interface SchoolLibraryStore {
  insert(row: Omit<SchoolShareRow, 'id' | 'decided_by' | 'created_at'> & { idempotency_key: string; submitter_email: string }): Promise<string | null>;
  byKey(enrollmentId: string, key: string): Promise<SchoolShareRow | null>;
  visible(cohortId: string | null): Promise<SchoolShareRow[]>;
  visibleOne(id: string, cohortId: string | null): Promise<SchoolShareRow | null>;
  pending(): Promise<SchoolShareRow[]>;
  /** Moves global_status from one of `from` to `to` when the sha still matches; true when this call made the change. */
  transition(id: string, from: GlobalStatus[], to: GlobalStatus, sha256: string, by: string, note: string | null): Promise<boolean>;
}

export type ShareOutcome =
  | { kind: 'blocked'; findings: CheckResult['findings'] }
  | { kind: 'no_batch' }
  | { kind: 'conflict' }
  | { kind: 'shared'; id: string; globalStatus: GlobalStatus; warnings: CheckResult['findings']; replayed: boolean };

export async function shareToSchool(student: Student, share: ShareInput, scope: ShareScope, idempotencyKey: string,
  store: SchoolLibraryStore = sqlSchoolLibraryStore): Promise<ShareOutcome> {
  const check = checkShare(share);
  if (check.blocked) return { kind: 'blocked', findings: check.findings.filter((f) => f.level === 'block') };
  if (!student.cohortId) return { kind: 'no_batch' }; // a batch share needs a batch; nothing is written
  const envelope = buildEnvelope(share);
  const sha256 = sha256Hex(envelope);
  const warnings = check.findings.filter((f) => f.level === 'warn');
  const globalStatus: GlobalStatus = scope === 'global' ? 'pending' : 'none';
  const id = await store.insert({ cohort_id: student.cohortId, submitter_enrollment_id: student.enrollmentId, submitter_email: student.email,
    submitter_name: student.name, idempotency_key: idempotencyKey, type: share.type, name: share.name, envelope, sha256, check_result: check, global_status: globalStatus });
  if (id) return { kind: 'shared', id, globalStatus, warnings, replayed: false };
  const prior = await store.byKey(student.enrollmentId, idempotencyKey);
  if (!prior || prior.sha256 !== sha256) return { kind: 'conflict' };
  return { kind: 'shared', id: prior.id, globalStatus: prior.global_status, warnings, replayed: true };
}

export interface ShareSummary { id: string; type: string; name: string; by: string; scope: 'batch' | 'global'; globalStatus: GlobalStatus; sha256: string; createdAt: string }

/** `scope` is where the viewer sees it from: Global once approved, otherwise their batch (the only other way it is visible). */
export function summarize(row: SchoolShareRow): ShareSummary {
  return { id: row.id, type: row.type, name: row.name, by: row.submitter_name, scope: row.global_status === 'approved' ? 'global' : 'batch',
    globalStatus: row.global_status, sha256: row.sha256, createdAt: new Date(row.created_at).toISOString() };
}

export type DecideOutcome = 'done' | 'stale' | 'not_allowed';

/** Mentor or approver: approve or reject a pending Global request, on the sha256 they read. */
export async function decideGlobal(id: string, role: DeciderRole | null, by: string, decision: 'approve' | 'reject', sha256: string,
  note: string | null, store: SchoolLibraryStore = sqlSchoolLibraryStore): Promise<DecideOutcome> {
  if (!role) return 'not_allowed';
  return (await store.transition(id, ['pending'], decision === 'approve' ? 'approved' : 'rejected', sha256, by, note)) ? 'done' : 'stale';
}

/** Approver only (Ali): reverse a decision. Approved leaves Global; rejected enters it. */
export async function reverseGlobal(id: string, role: DeciderRole | null, by: string, current: 'approved' | 'rejected', sha256: string,
  note: string | null, store: SchoolLibraryStore = sqlSchoolLibraryStore): Promise<DecideOutcome> {
  if (role !== 'approver') return 'not_allowed';
  return (await store.transition(id, [current], current === 'approved' ? 'reversed' : 'approved', sha256, by, note)) ? 'done' : 'stale';
}

const COLS = `id, cohort_id, submitter_enrollment_id, submitter_name, type, name, envelope, sha256, check_result, global_status, decided_by, created_at`;
const VISIBLE = `withdrawn_at IS NULL AND (cohort_id = :cohort OR global_status = 'approved')`;
const select = async (sql: string, replacements: Record<string, unknown>): Promise<SchoolShareRow[]> =>
  (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as SchoolShareRow[];

export const sqlSchoolLibraryStore: SchoolLibraryStore = {
  async insert(r) {
    const [rows] = await sequelize.query(
      `INSERT INTO board_school_shares (cohort_id, submitter_enrollment_id, submitter_email, submitter_name, idempotency_key, type, name, envelope, sha256, check_result, global_status)
       VALUES (:cohort_id, :submitter_enrollment_id, :submitter_email, :submitter_name, :idempotency_key, :type, :name, :envelope, :sha256, CAST(:check_result AS JSONB), :global_status)
       ON CONFLICT (submitter_enrollment_id, idempotency_key) DO NOTHING RETURNING id`,
      { replacements: { ...r, check_result: JSON.stringify(r.check_result) } });
    const row = (rows as Array<{ id: string }>)[0];
    return row ? String(row.id) : null;
  },
  async byKey(enrollmentId, key) {
    return (await select(`SELECT ${COLS} FROM board_school_shares WHERE submitter_enrollment_id = :e AND idempotency_key = :k`, { e: enrollmentId, k: key }))[0] ?? null;
  },
  async visible(cohortId) {
    return select(`SELECT ${COLS} FROM board_school_shares WHERE ${VISIBLE} ORDER BY created_at DESC LIMIT 500`, { cohort: cohortId ?? '' });
  },
  async visibleOne(id, cohortId) {
    return (await select(`SELECT ${COLS} FROM board_school_shares WHERE id = :id AND ${VISIBLE}`, { id, cohort: cohortId ?? '' }))[0] ?? null;
  },
  async pending() {
    return select(`SELECT ${COLS} FROM board_school_shares WHERE withdrawn_at IS NULL AND global_status = 'pending' ORDER BY created_at ASC LIMIT 200`, {});
  },
  async transition(id, from, to, sha256, by, note) {
    const [rows] = await sequelize.query(
      `UPDATE board_school_shares SET global_status = :to, decided_by = :by, decided_at = NOW(), decision_note = :note
        WHERE id = :id AND sha256 = :sha AND global_status IN (:from) AND withdrawn_at IS NULL RETURNING id`,
      { replacements: { id, to, by, note, sha: sha256, from } });
    return (rows as unknown[]).length === 1;
  },
};
