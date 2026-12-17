/**
 * Open House live build: persisted state (one row per live session) and audience votes.
 *
 * Tables are created lazily (CREATE TABLE IF NOT EXISTS) on first use, like the repo's newer crons, so no
 * migration is needed. Votes are idempotent: one row per (session, question, voter), a re-vote overwrites
 * (INSERT ... ON CONFLICT DO UPDATE), so a double tap or a retry never double counts.
 *
 * Failure modes: a DB error throws to the route, which answers 500 with error_class; nothing is half
 * written because each call is a single statement.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { CURRENT_QUESTION_SET, LEGACY_QUESTION_SET, QUESTION_COUNT, QuestionSetId, Tally, isQuestionSetId } from './liveBuildQuestions';

export type LiveBuildPhase = 'lobby' | 'voting' | 'review' | 'building';

export interface LiveBuildState {
  session_id: string;
  phase: LiveBuildPhase;
  current_q: number;
  /** Presenter-approved choice per question (option index), set when the presenter approves. */
  chosen: number[] | null;
  project_id: string | null;
  /**
   * Which question set this session votes on. Pinned on the session's first write, so a later set never
   * changes what an earlier session's recorded `chosen` indexes into. A row written before sets existed
   * has no value and ran on the legacy (Dec 3) set; a session with no row yet gets the current set.
   */
  question_set: QuestionSetId;
  updated_at: string;
}

/** The set a stored row belongs to: its own if valid, else legacy (rows from before sets existed). */
export function resolveQuestionSet(stored: unknown, hasRow: boolean): QuestionSetId {
  if (isQuestionSetId(stored)) return stored;
  return hasRow ? LEGACY_QUESTION_SET : CURRENT_QUESTION_SET;
}

let ready: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`CREATE TABLE IF NOT EXISTS open_house_live_build_state (
        session_id varchar(64) PRIMARY KEY,
        phase varchar(16) NOT NULL DEFAULT 'lobby',
        current_q integer NOT NULL DEFAULT 0,
        chosen jsonb,
        project_id varchar(64),
        updated_at timestamptz NOT NULL DEFAULT NOW())`);
      await sequelize.query(`CREATE TABLE IF NOT EXISTS open_house_live_build_votes (
        session_id varchar(64) NOT NULL,
        question_idx integer NOT NULL,
        voter_id varchar(64) NOT NULL,
        option_idx integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT NOW(),
        PRIMARY KEY (session_id, question_idx, voter_id))`);
      // Additive and nullable: existing rows keep NULL, which reads as the legacy set.
      await sequelize.query(`ALTER TABLE open_house_live_build_state ADD COLUMN IF NOT EXISTS question_set varchar(32)`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export async function getState(sessionId: string): Promise<LiveBuildState> {
  await ensureTables();
  const rows = await sequelize.query<Omit<LiveBuildState, 'question_set'> & { question_set: string | null }>(
    `SELECT session_id, phase, current_q, chosen, project_id, question_set, updated_at::text updated_at
     FROM open_house_live_build_state WHERE session_id = :s`,
    { type: QueryTypes.SELECT, replacements: { s: sessionId } },
  );
  const row = rows[0];
  if (!row) {
    return { session_id: sessionId, phase: 'lobby', current_q: 0, chosen: null, project_id: null, question_set: CURRENT_QUESTION_SET, updated_at: new Date().toISOString() };
  }
  return { ...row, question_set: resolveQuestionSet(row.question_set, true) };
}

export async function saveState(sessionId: string, patch: Partial<Omit<LiveBuildState, 'session_id' | 'updated_at' | 'question_set'>>): Promise<LiveBuildState> {
  const cur = await getState(sessionId);
  // The set is never patched: it is whatever getState resolved (pinned row, legacy row, or current for a new one).
  const next = { ...cur, ...patch, question_set: cur.question_set };
  await sequelize.query(
    `INSERT INTO open_house_live_build_state (session_id, phase, current_q, chosen, project_id, question_set, updated_at)
     VALUES (:s, :phase, :q, CAST(:chosen AS jsonb), :pid, :qs, NOW())
     ON CONFLICT (session_id) DO UPDATE SET phase = EXCLUDED.phase, current_q = EXCLUDED.current_q,
       chosen = EXCLUDED.chosen, project_id = EXCLUDED.project_id, question_set = EXCLUDED.question_set, updated_at = NOW()`,
    { replacements: { s: sessionId, phase: next.phase, q: next.current_q, chosen: next.chosen ? JSON.stringify(next.chosen) : null, pid: next.project_id, qs: next.question_set } },
  );
  return getState(sessionId);
}

export async function recordVote(sessionId: string, questionIdx: number, voterId: string, optionIdx: number): Promise<void> {
  await ensureTables();
  await sequelize.query(
    `INSERT INTO open_house_live_build_votes (session_id, question_idx, voter_id, option_idx)
     VALUES (:s, :q, :v, :o)
     ON CONFLICT (session_id, question_idx, voter_id) DO UPDATE SET option_idx = EXCLUDED.option_idx, created_at = NOW()`,
    { replacements: { s: sessionId, q: questionIdx, v: voterId, o: optionIdx } },
  );
}

/**
 * Tallies for every question: tallies[q][option].
 *
 * Counts three sources together, so the room can vote wherever it already is:
 *   - this page's own votes (open_house_live_build_votes);
 *   - the deck's survey polls, keyed `oh-lb-q1`..`oh-lb-q10`, from signed-in guests
 *     (session_guest_poll_responses) and members (session_poll_responses). Those tables are
 *     idempotent per voter already (ON CONFLICT on session, voter, poll_key), so nobody counts twice
 *     within a source. sessionId is a validated uuid (routes), so the cast cannot fail on input.
 */
export async function getTallies(sessionId: string): Promise<Tally[]> {
  await ensureTables();
  const rows = await sequelize.query<{ q: number; o: number; n: number }>(
    `SELECT q, o, count(*)::int n FROM (
       SELECT question_idx q, option_idx o FROM open_house_live_build_votes WHERE session_id = :s
       UNION ALL
       SELECT substring(poll_key from 8)::int - 1, choice FROM session_guest_poll_responses
        WHERE session_id = CAST(:s AS uuid) AND poll_key ~ '^oh-lb-q([1-9]|10)$'
       UNION ALL
       SELECT substring(poll_key from 8)::int - 1, choice FROM session_poll_responses
        WHERE session_id = CAST(:s AS uuid) AND poll_key ~ '^oh-lb-q([1-9]|10)$'
     ) v GROUP BY 1, 2`,
    { type: QueryTypes.SELECT, replacements: { s: sessionId } },
  );
  const out: Tally[] = Array.from({ length: QUESTION_COUNT }, () => [0, 0, 0, 0] as Tally);
  for (const r of rows) if (r.q >= 0 && r.q < QUESTION_COUNT && r.o >= 0 && r.o < 4) out[r.q][r.o] = r.n;
  return out;
}

/** Start over: clears votes and state for the session (presenter rehearsal reset). */
export async function resetSession(sessionId: string): Promise<void> {
  await ensureTables();
  await sequelize.query(`DELETE FROM open_house_live_build_votes WHERE session_id = :s`, { replacements: { s: sessionId } });
  await sequelize.query(`DELETE FROM open_house_live_build_state WHERE session_id = :s`, { replacements: { s: sessionId } });
}
