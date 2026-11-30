import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';
import { MOMENT_KINDS } from '../../../db/ensureWeeklyLiveSchema';
import { storyline } from '../workspace/workspaceModel';

/**
 * Mark a moment (WL5.2): one tap during the live saves the wall-clock time and the slide on screen, so the
 * content plan (WL6.2) can turn it into a recording offset for a clip. Saved from the Live tab (an
 * administrator) or the presenter window (M, with the deck's kit token).
 *
 * The kinds are the table's CHECK list. The Live tab names them for the room: Great line = quote,
 * Funny = clip, Demo works = demo, a typed note = note; question stays for a question worth clipping.
 *
 * Idempotency: a double tap must not store two moments. Under a per-session advisory lock, a moment of the
 * same kind saved in the last 2 seconds is returned instead of a new one (deduped: true). The lock makes
 * two taps that arrive together serialise, so the second always sees the first.
 * Failure modes: unknown session (404), a kind or note outside the contract (400, at the route). A database
 * error rolls the transaction back and surfaces as a 500; tapping again is safe.
 */
export type MomentKind = (typeof MOMENT_KINDS)[number];
export const DEDUPE_MS = 2_000;
const LOCK_NS = 4406005; // advisory lock namespace for moments (4406004 is choose)

export interface Moment { id: string; kind: MomentKind; at: string; slideIndex: number | null; slideTitle: string | null; note: string | null; by: string | null }
export class MomentError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message); this.name = 'MomentError'; }
}

interface Row { id: string; kind: MomentKind; at: Date | string; slide_index: number | null; note: string | null; created_by: string | null }
const toMoment = (r: Row, titles: Map<number, string>): Moment => ({
  id: r.id, kind: r.kind, at: new Date(r.at).toISOString(), slideIndex: r.slide_index == null ? null : Number(r.slide_index),
  slideTitle: r.slide_index == null ? null : titles.get(Number(r.slide_index)) ?? null, note: r.note, by: r.created_by,
});
const COLS = 'id, kind, at, slide_index, note, created_by';

/** Slide titles from the deck saved on the class, so a moment reads "slide 7 · The 2 AM test". */
export async function slideTitles(sessionId: string, t?: Transaction): Promise<Map<number, string>> {
  const [r] = await sequelize.query<{ deck: string | null }>(`SELECT kit_config_json->'customDeck'->>'html' AS deck FROM live_sessions WHERE id = :sid`,
    { replacements: { sid: sessionId }, type: QueryTypes.SELECT, transaction: t });
  // A deck without #deckdata (hand-built, or none) gives no titles: moments keep their slide index only.
  return new Map(storyline(r?.deck ?? null).map((s, k) => [k, s.title] as [number, string]));
}

/** The slide on screen now, from the deck's last broadcast, when the caller did not say. */
async function currentSlide(sessionId: string, t: Transaction): Promise<number | null> {
  const [r] = await sequelize.query<{ idx: string | null }>(`SELECT state->>'slide_index' AS idx FROM session_broadcast WHERE session_id = :sid`,
    { replacements: { sid: sessionId }, type: QueryTypes.SELECT, transaction: t });
  const n = r?.idx == null ? NaN : Number(r.idx);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export async function markMoment(sessionId: string, input: { kind: MomentKind; note?: string | null; slideIndex?: number | null; by: string }): Promise<{ moment: Moment; deduped: boolean }> {
  return sequelize.transaction(async (t) => {
    const [s] = await sequelize.query<{ id: string }>('SELECT id FROM live_sessions WHERE id = :sid', { replacements: { sid: sessionId }, type: QueryTypes.SELECT, transaction: t });
    if (!s) throw new MomentError(404, 'Not found', 'not_found');
    await sequelize.query('SELECT pg_advisory_xact_lock(:ns, hashtext(:sid))', { replacements: { ns: LOCK_NS, sid: sessionId }, transaction: t });
    const titles = await slideTitles(sessionId, t);
    const [recent] = await sequelize.query<Row>(
      // Same kind AND same note: two different typed notes inside the window are two moments, not a double tap.
      `SELECT ${COLS} FROM weekly_live_moments WHERE session_id = :sid AND kind = :kind AND note IS NOT DISTINCT FROM :note
         AND at > NOW() - (:ms || ' milliseconds')::interval ORDER BY at DESC LIMIT 1`,
      { replacements: { sid: sessionId, kind: input.kind, note: input.note?.trim() || null, ms: String(DEDUPE_MS) }, type: QueryTypes.SELECT, transaction: t });
    if (recent) return { moment: toMoment(recent, titles), deduped: true };
    const slide = input.slideIndex ?? await currentSlide(sessionId, t);
    const [row] = await sequelize.query<Row>(
      `INSERT INTO weekly_live_moments (session_id, at, kind, slide_index, note, created_by, created_at) VALUES (:sid, NOW(), :kind, :slide, :note, :by, NOW()) RETURNING ${COLS}`,
      { replacements: { sid: sessionId, kind: input.kind, slide, note: input.note?.trim() || null, by: input.by }, type: QueryTypes.SELECT, transaction: t });
    return { moment: toMoment(row, titles), deduped: false };
  });
}

/** Newest first. */
export async function listMoments(sessionId: string, limit = 50): Promise<Moment[]> {
  const rows = await sequelize.query<Row>(`SELECT ${COLS} FROM weekly_live_moments WHERE session_id = :sid ORDER BY at DESC, created_at DESC LIMIT :lim`,
    { replacements: { sid: sessionId, lim: limit }, type: QueryTypes.SELECT });
  if (!rows.length) return [];
  const titles = await slideTitles(sessionId);
  return rows.map((r) => toMoment(r, titles));
}
