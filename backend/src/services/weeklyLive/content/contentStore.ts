import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { PlannedShort, Slot } from '../shorts/shortMix';
import { beatsFrom, type DatedStory, type PriorRoundup } from '../shorts/newsFreshness';
import type { ContentPlan } from './contentPlan';

/**
 * Where a content plan is kept: weekly_live_content_pieces, one row per Short, keyed (session_id,
 * piece_key) by the unique index the table already carries. The table was created with the schema and
 * had no reader or writer until this module; piece_key is the slot and kind is the slot's role.
 *
 * Idempotency: saving is an upsert on that key, so re-running the generator for the same class rewrites
 * its own rows and never makes a fifth. Running it twice with the same input leaves the same four rows.
 *
 * The rule that matters: a piece only moves while it is still 'planned'. Once Piyush has been assigned a
 * Short, uploaded it, or posted it, regenerating the plan must not quietly reset it to planned and throw
 * away where it got to. Those rows are skipped and reported, so the caller can see that the plan on
 * screen is not the plan in flight.
 *
 * It is also where next week's freshness check gets its history: priorBeatsFor reads the previous
 * class's slot-C roundup and returns the beats it covered, so a story that continues last week can be
 * named rather than guessed at.
 *
 * Failure modes handled: a session that does not exist (the foreign key rejects it, surfaced as a
 * DatabaseError), and a partial write (every piece saves inside one transaction, so a failure on the
 * third leaves none of the four). Not handled: two generators running for one class at the same moment.
 * The upsert makes that safe rather than correct, last write wins, and nothing here locks the session.
 */

export type PieceStatus = 'planned' | 'assigned' | 'uploaded' | 'approved' | 'scheduled' | 'posted' | 'rejected';

export interface StoredPiece {
  pieceKey: Slot;
  kind: string;
  status: PieceStatus;
  plan: PlannedShort;
  basecampTodoId: number | null;
  updatedAt: string;
}

export interface SaveResult {
  saved: Slot[];
  /** Pieces left alone because they had already moved past 'planned'. */
  skipped: { pieceKey: Slot; status: PieceStatus }[];
}

interface Row {
  piece_key: Slot;
  kind: string;
  status: PieceStatus;
  plan: PlannedShort;
  basecamp_todo_id: string | number | null;
  updated_at: Date | string;
}

const COLS = 'piece_key, kind, status, plan, basecamp_todo_id, updated_at';

const toPiece = (r: Row): StoredPiece => ({
  pieceKey: r.piece_key,
  kind: r.kind,
  status: r.status,
  plan: r.plan,
  basecampTodoId: r.basecamp_todo_id == null ? null : Number(r.basecamp_todo_id),
  updatedAt: new Date(r.updated_at).toISOString(),
});

export async function savePlan(plan: ContentPlan): Promise<SaveResult> {
  return sequelize.transaction(async (t) => {
    const saved: Slot[] = [];
    for (const short of plan.shorts) {
      const rows = await sequelize.query<{ piece_key: Slot }>(
        `INSERT INTO weekly_live_content_pieces (session_id, piece_key, kind, status, plan, updated_at)
           VALUES (:sid, :key, :kind, 'planned', CAST(:plan AS jsonb), NOW())
         ON CONFLICT (session_id, piece_key) DO UPDATE
           SET kind = EXCLUDED.kind, plan = EXCLUDED.plan, updated_at = NOW()
           WHERE weekly_live_content_pieces.status = 'planned'
         RETURNING piece_key`,
        {
          replacements: { sid: plan.sessionId, key: short.slot, kind: short.role, plan: JSON.stringify(short) },
          type: QueryTypes.SELECT,
          transaction: t,
        },
      );
      if (rows.length) saved.push(short.slot);
    }

    const skipped: SaveResult['skipped'] = [];
    const wanted = plan.shorts.map((s) => s.slot);
    const missed = wanted.filter((s) => !saved.includes(s));
    if (missed.length) {
      const rows = await sequelize.query<{ piece_key: Slot; status: PieceStatus }>(
        `SELECT piece_key, status FROM weekly_live_content_pieces WHERE session_id = :sid AND piece_key IN (:keys)`,
        { replacements: { sid: plan.sessionId, keys: missed }, type: QueryTypes.SELECT, transaction: t },
      );
      for (const r of rows) skipped.push({ pieceKey: r.piece_key, status: r.status });
    }
    return { saved, skipped };
  });
}

/**
 * How many earlier classes count as "the previous roundup". One, because the rule Ali set is about last
 * week, and because a story that continues a beat from a fortnight ago is almost always also too old.
 */
export const PRIOR_ROUNDUPS = 1;

/**
 * A rejected piece never reached a viewer, so its beats are not history. Every other status does count,
 * including 'planned'. That is deliberate: nothing in the pipeline advances these statuses yet, so
 * requiring a delivered status would make the repeat check quietly do nothing, which is the exact
 * failure that let last week's story through in the first place. A planned roundup is what Piyush was
 * told to make, and a false repeat is a visible rejection a human can overrule; a missed repeat is
 * invisible.
 */
export const BEATS_FROM_STATUSES: readonly PieceStatus[] = ['planned', 'assigned', 'uploaded', 'approved', 'scheduled', 'posted'];

/**
 * The beats the previous class's news roundup covered, newest first. Empty when no earlier class has a
 * stored slot-C piece, which is the honest answer rather than a reason to skip the check.
 */
export async function priorBeatsFor(airDate: string, limit: number = PRIOR_ROUNDUPS): Promise<PriorRoundup[]> {
  const rows = await sequelize.query<{ session_date: Date | string; plan: PlannedShort }>(
    `SELECT s.session_date, p.plan
       FROM weekly_live_content_pieces p
       JOIN live_sessions s ON s.id = p.session_id
      WHERE p.piece_key = 'C'
        AND s.session_date < :airDate
        AND p.status IN (:statuses)
      ORDER BY s.session_date DESC
      LIMIT :limit`,
    { replacements: { airDate, statuses: BEATS_FROM_STATUSES as PieceStatus[], limit }, type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({
    airDate: new Date(r.session_date).toISOString().slice(0, 10),
    beats: beatsFrom((r.plan?.stories ?? []) as DatedStory[]),
  }));
}

/** The stored pieces for a class, A to D. Empty when no plan has been saved. */
export async function loadPlan(sessionId: string): Promise<StoredPiece[]> {
  const rows = await sequelize.query<Row>(
    `SELECT ${COLS} FROM weekly_live_content_pieces WHERE session_id = :sid ORDER BY piece_key ASC`,
    { replacements: { sid: sessionId }, type: QueryTypes.SELECT },
  );
  return rows.map(toPiece);
}

/**
 * The newest still-live piece for one slot from a class held between two dates (inclusive), with its class. Read by the
 * Brand Content Engine's video briefs (BE6.1): This Week in AI is Short C of this plan, so the brief reads it here
 * rather than planning it a second time. Rejected pieces are left out. Null when no class in the window has the piece.
 */
export async function pieceInWindow(pieceKey: Slot, from: string, to: string): Promise<(StoredPiece & { sessionId: string; sessionDate: string }) | null> {
  const rows = await sequelize.query<Row & { session_id: string; session_date: Date | string }>(
    `SELECT p.piece_key, p.kind, p.status, p.plan, p.basecamp_todo_id, p.updated_at, p.session_id, s.session_date
       FROM weekly_live_content_pieces p JOIN live_sessions s ON s.id = p.session_id
      WHERE p.piece_key = :pieceKey AND p.status <> 'rejected' AND s.session_date BETWEEN :from AND :to
      ORDER BY s.session_date DESC LIMIT 1`,
    { replacements: { pieceKey, from, to }, type: QueryTypes.SELECT },
  );
  const r = rows[0];
  return r ? { ...toPiece(r), sessionId: r.session_id, sessionDate: new Date(r.session_date).toISOString().slice(0, 10) } : null;
}
