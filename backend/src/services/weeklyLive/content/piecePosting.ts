import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { RoleLookup } from '../shorts/channelResults';
import { UNRECORDED } from '../shorts/channelResults';
import { SHORT_ROLES, type ShortRole, type Slot } from '../shorts/shortMix';
import type { PieceStatus } from './contentStore';

/**
 * Which video a planned Short actually went out as.
 *
 * This is the link that was missing. The channel read (shorts/channelResults.ts) can say what every
 * Short on the channel did, but it refuses to guess a Short's format from its title - a title-matching
 * version left 14 of 26 unplaced and inverted the conclusion. So the role has to come from the plan,
 * and the plan can only be matched to a result once somebody records the video id. That is all this
 * module does: record it, and read the recorded ones back as a lookup the channel read can use.
 *
 * Idempotency: recording the same (session, slot, video id) twice leaves the same row and reports
 * 'unchanged'. Recording a DIFFERENT id over one already there is allowed and reported as 'replaced'
 * with the id it replaced, so a correction is possible and a mistake is visible. It is never silent.
 *
 * Failure modes handled: a slot with no planned piece (reported, never inserted - a result with no
 * plan is exactly the thing this must not invent), and a video id that is not a YouTube id (rejected
 * before it reaches the database, because a wrong id matches nothing and looks like a Short that
 * simply did not do well). Not handled: whether the id is really OUR video; nothing here calls
 * YouTube, so a typo that happens to be a real id elsewhere would be recorded as ours.
 */

/** The four Short slots, from the mix contract itself rather than a second list that could drift. */
export const SHORT_SLOTS = Object.keys(SHORT_ROLES) as Slot[];

/** A YouTube video id is 11 characters of the URL-safe alphabet. */
export const isVideoId = (s: string): boolean => /^[A-Za-z0-9_-]{11}$/.test(s);

export type RecordOutcome =
  | { recorded: true; change: 'recorded' | 'unchanged' | 'replaced'; previousVideoId: string | null; previousStatus: PieceStatus }
  | { recorded: false; reason: 'no_such_piece'; detail: string };

export interface RecordInput {
  sessionId: string;
  pieceKey: Slot;
  videoId: string;
  /** When it went out. Defaults to now, which is right when it is recorded as it is posted. */
  postedAt?: Date;
}

/**
 * Record the video a Short went out as, and move the piece to 'posted'. Returns what changed rather
 * than a bare boolean, so a caller can tell "already recorded" from "I just replaced your id".
 */
export async function recordPosted(input: RecordInput): Promise<RecordOutcome> {
  if (!isVideoId(input.videoId)) {
    throw Object.assign(new Error('not a YouTube video id'), { name: 'ValidationError' });
  }
  const postedAt = input.postedAt ?? new Date();

  return sequelize.transaction(async (t) => {
    const existing = await sequelize.query<{ video_id: string | null; status: PieceStatus }>(
      `SELECT video_id, status FROM weekly_live_content_pieces
        WHERE session_id = :sid AND piece_key = :key FOR UPDATE`,
      { replacements: { sid: input.sessionId, key: input.pieceKey }, type: QueryTypes.SELECT, transaction: t },
    );
    if (!existing.length) {
      return { recorded: false, reason: 'no_such_piece', detail: `no ${input.pieceKey} piece is planned for this class` };
    }

    const previousVideoId = existing[0].video_id;
    const previousStatus = existing[0].status;
    const change = previousVideoId === input.videoId ? 'unchanged' : previousVideoId ? 'replaced' : 'recorded';

    await sequelize.query(
      `UPDATE weekly_live_content_pieces
          SET video_id = :vid, posted_at = :at, status = 'posted', updated_at = NOW()
        WHERE session_id = :sid AND piece_key = :key`,
      { replacements: { vid: input.videoId, at: postedAt, sid: input.sessionId, key: input.pieceKey }, type: QueryTypes.UPDATE, transaction: t },
    );
    return { recorded: true, change, previousVideoId, previousStatus };
  });
}

export interface PostedPiece { videoId: string; pieceKey: Slot; role: ShortRole; postedAt: string }

/**
 * Every Short whose video id we know, newest first. The role comes from the slot the plan assigned,
 * which is why this can be trusted where a title cannot.
 */
export async function postedPieces(limit = 200): Promise<PostedPiece[]> {
  const rows = await sequelize.query<{ video_id: string; piece_key: Slot; kind: string; posted_at: Date | string | null }>(
    `SELECT video_id, piece_key, kind, posted_at FROM weekly_live_content_pieces
      WHERE video_id IS NOT NULL AND piece_key IN (:slots)
      ORDER BY posted_at DESC NULLS LAST
      LIMIT :limit`,
    // Shorts only. The table also holds the long video, cards and posts; none of those is a Short the
    // channel read would be grouping, and a non-slot piece_key has no role in the mix contract.
    { replacements: { slots: SHORT_SLOTS, limit }, type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({
    videoId: r.video_id,
    pieceKey: r.piece_key,
    // The slot IS the role, per the mix contract. kind is stored beside it and agrees for every plan
    // this system wrote; the slot wins, so a hand-edited kind cannot relabel a result.
    role: SHORT_ROLES[r.piece_key],
    postedAt: r.posted_at ? new Date(r.posted_at).toISOString() : '',
  }));
}

/** PURE. A lookup the channel read can use: a known video id gives its role, anything else gives null. */
export function roleLookup(pieces: readonly PostedPiece[]): RoleLookup {
  const byId = new Map<string, ShortRole>();
  for (const p of pieces) byId.set(p.videoId, p.role);
  return (videoId: string) => byId.get(videoId) ?? null;
}

/** The lookup built from what is stored. An empty table gives a lookup that honestly knows nothing. */
export async function storedRoleLookup(): Promise<RoleLookup> {
  return roleLookup(await postedPieces());
}

/** How many Shorts we can place, for a caller that wants to say so rather than imply it. */
export const placeable = (pieces: readonly PostedPiece[]): number => new Set(pieces.map((p) => p.videoId)).size;

export { UNRECORDED };
