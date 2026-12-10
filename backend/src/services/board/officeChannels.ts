import { randomUUID } from 'crypto';
import type { BoardIdentity } from './boardIdentity';
import { canSeeRoom, officeAudienceOf, type OfficeRoom, type OfficeRoomStore } from './officeRooms';
import type { RoomAccessContext } from '../communityRooms/roomEntitlementService';

/**
 * Text channels of the Work Connect office as chat inside SYNAPSE (WC2.2, CC-20261205-sch1).
 *
 * Each office text channel (office_rooms, category 'channels') is backed by ONE portal community room with the slug
 * `office-<key>`. The room is created lazily on first use and found again after that: the slug is unique, so two
 * first-opens at once still give one room (the same pattern as schoolSupportRoom.ensureSupportRoom).
 *
 * PORTAL VISIBILITY (plan A3; WC2.2 grade 1 fix): privacy 'cohort' with NO linked cohort. roomEntitlementService.isEligible
 * then admits no one but an admin-shaped context (cohortMatch needs a linked cohort; nobody holds a membership), and
 * roomVisibility answers 'hidden' for everyone else, so listRoomsForViewer drops it and getRoomForViewer is a 404. NOT
 * 'private': private rooms are listed to every student as a locked shell with "Request access". ensureChannelRoom also
 * corrects an existing office-* row that is not cohort/unlinked, so an older dev or staging row heals itself.
 *
 * ACCESS IS OURS, CHECKED FIRST: the same audience rule as the office page (officeRooms.canSeeRoom). Staff reach every
 * channel; an intern reaches only channels whose audience is 'everyone'; a hidden channel is 404; a student-only sign-in is
 * 403. Only after that check does this module call the portal's roomMessageService, with an admin-shaped context (plan A3)
 * so the portal's own membership rule does not refuse a staff member who never joined the room. The poster is always the
 * caller's own enrollment.
 *
 * "Post twice, store once": roomMessageService.postMessage has no client id, so the dedupe lives in our lazy table
 * office_channel_posts (client_id PRIMARY KEY). The claim is taken BEFORE posting:
 *   1. INSERT ... ON CONFLICT DO NOTHING RETURNING claims the id and hands back a claim token (a fresh uuid).
 *   2. Claimed: post, then record the message id on the claim, matched on the token.
 *   3. Not claimed: a recorded message id means it was already stored, so that id comes back (duplicate: true) and nothing
 *      is posted again. No message id yet means the first attempt is still in flight: 409 "already sending". A pending claim
 *      older than STALE_MS (2 minutes, the Cory rule; the age is measured by the DATABASE clock, NOW() - interval) is a send
 *      that never settled: the next send with that id takes it over atomically (only one taker wins), with a NEW token.
 *   4. The post throws: the claim is deleted so the client's retry (same clientId) can post, and the error is rethrown.
 *      The delete (and the message-id write) match the caller's token, so a slow old sender whose claim was taken over can
 *      never delete or overwrite the new taker's claim.
 *   5. A claim made by someone else, or for another channel: 409 (a client id cannot be replayed by another person).
 * Failure modes handled: unknown or hidden channel (404), wrong audience (403), no portal account (409, MessageRefused),
 * concurrent duplicate (409), failed post (claim released, rethrown, the route answers 503 for a database error). Not
 * handled here: a crash AFTER the portal stored the message but BEFORE its id was recorded; the takeover after 2 minutes
 * then posts it a second time (one duplicate message, never a stuck 409). Two takers at once: the UPDATE lets one win.
 */
export const officeChannelSlug = (key: string): string => `office-${key}`;

export class OfficeChannelError extends Error {
  constructor(message: string, readonly status: number, readonly errorClass: string) { super(message); this.name = 'OfficeChannelError'; }
}

export interface ChannelMessage { id: string; sender: string; text: string; at: string | null; mine: boolean }
export interface ChannelPostResult { id: string; duplicate: boolean }

export interface ChannelRoomRow { id: string; privacy?: string | null; linkedCohortId?: string | null }
export interface ChannelRoomStore {
  findOrCreate(slug: string, defaults: Record<string, unknown>): Promise<ChannelRoomRow>;
  findBySlug(slug: string): Promise<ChannelRoomRow | null>;
  /** Make an existing row hidden from the portal (privacy 'cohort', no linked cohort). */
  makeHidden(id: string): Promise<void>;
}
export interface ClaimRow { clientId: string; roomKey: string; posterEmail: string; messageId: string | null }
export interface ClaimStore {
  /** The claim token when this call took the id (no one had it), else null. */
  claim(clientId: string, roomKey: string, posterEmail: string): Promise<string | null>;
  get(clientId: string): Promise<ClaimRow | null>;
  /** Take over a pending claim older than STALE_MS by the store's own clock (no message stored): a new token for exactly one caller. */
  takeOver(clientId: string): Promise<string | null>;
  /** Record the message, only on the claim this token still owns. */
  setMessage(clientId: string, token: string, messageId: string): Promise<void>;
  /** Free an unfinished claim, only if this token still owns it. */
  release(clientId: string, token: string): Promise<void>;
}
interface RawMessage { id: string; enrollment_id: string | null; sender_name: string; content: string; created_at: Date | string | null }
export interface MessagePort {
  list(ctx: RoomAccessContext, roomId: string, limit: number): Promise<RawMessage[]>;
  post(ctx: RoomAccessContext, roomId: string, content: string): Promise<{ id: string }>;
}
export interface ChannelDeps {
  rooms: OfficeRoomStore;
  roomStore: ChannelRoomStore;
  messages: MessagePort;
  claims: ClaimStore;
  enrollment(viewer: BoardIdentity): Promise<{ id: string; cohortId: string | null }>;
}

export const MAX_TEXT = 4000;
/** A pending claim older than this, with no stored message, may be taken over by the next send (the Cory rule). */
export const STALE_MS = 120_000;
export const LIST_LIMIT = 100;

export function channelRoomDefaults(room: Pick<OfficeRoom, 'key' | 'name' | 'topic'>): Record<string, unknown> {
  return {
    slug: officeChannelSlug(room.key), name: room.name, category: 'private_rooms', room_type: 'persistent', privacy: 'cohort', linked_cohort_id: null,
    status: 'active', topic: room.topic ?? 'Colaberry Virtual Office channel.', is_system: true, created_by: 'system',
    metadata: { office: true, officeKey: room.key },
  };
}

/** The channel the caller may use, or a 403/404. Read per request (no cache), so a newly hidden channel is gone at once. */
export async function channelFor(viewer: BoardIdentity, key: string, rooms: OfficeRoomStore): Promise<OfficeRoom> {
  const who = officeAudienceOf(viewer);
  if (!who) throw new OfficeChannelError('The Work office is for Colaberry staff and interns.', 403, 'NotInTheOffice');
  const room = (await rooms.all()).find((r) => r.key === key && r.category === 'channels' && r.kind === 'text');
  if (!room || room.hidden) throw new OfficeChannelError('That channel does not exist.', 404, 'NoSuchChannel');
  if (!canSeeRoom(who, room)) throw new OfficeChannelError('That channel is for Colaberry staff.', 403, 'NotYourChannel');
  return room;
}

/** True when a row is hidden from every portal viewer but an admin context (see the header). */
export const isHiddenRoom = (row: ChannelRoomRow): boolean => row.privacy === 'cohort' && !row.linkedCohortId;

/**
 * The portal room behind a channel: found, or made once. A lost race reads the winner's row. An existing row that is not
 * hidden (an older 'private' room, or one someone linked to a cohort) is corrected before it is used.
 */
export async function ensureChannelRoom(room: Pick<OfficeRoom, 'key' | 'name' | 'topic'>, store: ChannelRoomStore): Promise<{ id: string }> {
  const slug = officeChannelSlug(room.key);
  let row: ChannelRoomRow;
  try {
    row = await store.findOrCreate(slug, channelRoomDefaults(room));
  } catch (err) {
    if ((err as Error)?.name !== 'SequelizeUniqueConstraintError') throw err;
    const found = await store.findBySlug(slug);
    if (!found) throw err;
    row = found;
  }
  if (!isHiddenRoom(row)) await store.makeHidden(row.id);
  return { id: row.id };
}

const adminCtx = (me: { id: string; cohortId: string | null }): RoomAccessContext => ({ enrollmentId: me.id, cohortId: me.cohortId, isAdmin: true });

export async function listChannel(viewer: BoardIdentity, key: string, deps: ChannelDeps): Promise<{ key: string; name: string; messages: ChannelMessage[] }> {
  const room = await channelFor(viewer, key, deps.rooms);
  const me = await deps.enrollment(viewer);
  const { id } = await ensureChannelRoom(room, deps.roomStore);
  const raw = await deps.messages.list(adminCtx(me), id, LIST_LIMIT);
  const messages = raw.slice(-LIST_LIMIT).map((m) => ({
    id: String(m.id), sender: String(m.sender_name || 'Someone').slice(0, 80), text: String(m.content ?? '').slice(0, MAX_TEXT),
    at: m.created_at ? new Date(m.created_at).toISOString() : null, mine: m.enrollment_id === me.id,
  }));
  return { key: room.key, name: room.name, messages };
}

export async function postChannel(viewer: BoardIdentity, key: string, text: string, clientId: string, deps: ChannelDeps): Promise<ChannelPostResult> {
  const room = await channelFor(viewer, key, deps.rooms);
  const me = await deps.enrollment(viewer);
  const email = viewer.email.trim().toLowerCase();
  let token = await deps.claims.claim(clientId, room.key, email);
  if (!token) {
    const had = await deps.claims.get(clientId);
    if (!had || had.posterEmail !== email || had.roomKey !== room.key) throw new OfficeChannelError('That message id is already used.', 409, 'ClientIdTaken');
    if (had.messageId) return { id: had.messageId, duplicate: true };
    token = await deps.claims.takeOver(clientId); // null unless the pending claim is older than STALE_MS by the DB clock
    if (!token) throw new OfficeChannelError('That message is already sending.', 409, 'AlreadySending');
  }
  let posted: { id: string };
  try {
    const { id } = await ensureChannelRoom(room, deps.roomStore);
    posted = await deps.messages.post(adminCtx(me), id, text);
  } catch (err) {
    await deps.claims.release(clientId, token); // so the client's retry, with the same id, can post
    throw err;
  }
  await deps.claims.setMessage(clientId, token, String(posted.id));
  return { id: String(posted.id), duplicate: false };
}

// ---- Live stores ----

export const OFFICE_CHANNEL_POSTS_DDL = `CREATE TABLE IF NOT EXISTS office_channel_posts (
  client_id uuid PRIMARY KEY, room_key text NOT NULL, poster_email text NOT NULL, message_id uuid NULL,
  claim_token uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT NOW())`;

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  // The ALTER covers a table made before the claim token existed (a dev or staging box); it is a no-op otherwise.
  if (!ready) ready = sequelize.query(OFFICE_CHANNEL_POSTS_DDL)
    .then(() => sequelize.query('ALTER TABLE office_channel_posts ADD COLUMN IF NOT EXISTS claim_token uuid')).then(() => undefined)
    .catch((err) => { ready = null; throw err; });
  await ready;
  return sequelize;
}

const STALE_SECONDS = Math.round(STALE_MS / 1000);

export const sqlClaimStore: ClaimStore = {
  async claim(clientId, roomKey, posterEmail) {
    const s = await db();
    const token = randomUUID();
    const [rows] = await s.query(`INSERT INTO office_channel_posts (client_id, room_key, poster_email, claim_token) VALUES (:clientId, :roomKey, :posterEmail, :token)
      ON CONFLICT (client_id) DO NOTHING RETURNING claim_token`, { replacements: { clientId, roomKey, posterEmail, token } });
    return (rows as unknown[]).length === 1 ? token : null;
  },
  async get(clientId) {
    const s = await db();
    const [rows] = await s.query('SELECT client_id, room_key, poster_email, message_id FROM office_channel_posts WHERE client_id = :clientId', { replacements: { clientId } });
    const r = (rows as Array<{ client_id: string; room_key: string; poster_email: string; message_id: string | null }>)[0];
    return r ? { clientId: String(r.client_id), roomKey: r.room_key, posterEmail: r.poster_email, messageId: r.message_id ? String(r.message_id) : null } : null;
  },
  async takeOver(clientId) {
    const s = await db();
    const token = randomUUID();
    // The age is the database's: NOW() on both the insert and this check, so an app clock that drifts cannot steal a claim.
    const [rows] = await s.query(`UPDATE office_channel_posts SET claim_token = :token, created_at = NOW()
      WHERE client_id = :clientId AND message_id IS NULL AND created_at < NOW() - make_interval(secs => :secs) RETURNING claim_token`,
    { replacements: { clientId, token, secs: STALE_SECONDS } });
    return (rows as unknown[]).length === 1 ? token : null;
  },
  async setMessage(clientId, token, messageId) {
    const s = await db();
    await s.query('UPDATE office_channel_posts SET message_id = :messageId WHERE client_id = :clientId AND claim_token = :token',
      { replacements: { clientId, token, messageId } });
  },
  async release(clientId, token) {
    const s = await db();
    await s.query('DELETE FROM office_channel_posts WHERE client_id = :clientId AND claim_token = :token AND message_id IS NULL',
      { replacements: { clientId, token } });
  },
};

const roomRow = (r: { id: unknown; privacy?: string | null; linked_cohort_id?: string | null }): ChannelRoomRow =>
  ({ id: String(r.id), privacy: r.privacy ?? null, linkedCohortId: r.linked_cohort_id ?? null });

export const sqlChannelRoomStore: ChannelRoomStore = {
  async findOrCreate(slug, defaults) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    const [room] = await CommunityRoom.findOrCreate({ where: { slug }, defaults: defaults as never });
    return roomRow(room);
  },
  async findBySlug(slug) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    const room = await CommunityRoom.findOne({ where: { slug }, attributes: ['id', 'privacy', 'linked_cohort_id'] });
    return room ? roomRow(room) : null;
  },
  async makeHidden(id) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    await CommunityRoom.update({ privacy: 'cohort', linked_cohort_id: null } as never, { where: { id } });
  },
};

export const liveMessagePort: MessagePort = {
  // The NEWEST `limit` messages, oldest first. roomMessageService.listMessages orders ASC with a limit, which would return
  // the OLDEST 100 once a channel is long, so the read uses the same filters (not deleted, visible or flagged) newest-first.
  // Our access check has already run (channelFor); with the admin-shaped context the portal's read rule admits it anyway.
  async list(_ctx, roomId, limit) {
    const { Op } = await import('sequelize');
    const { default: RoomMessage } = await import('../../models/RoomMessage');
    const rows = await RoomMessage.findAll({
      where: { room_id: roomId, deleted_at: null, moderation_state: { [Op.in]: ['visible', 'flagged'] } },
      order: [['created_at', 'DESC']], limit,
      attributes: ['id', 'enrollment_id', 'sender_name', 'content', 'created_at'],
    });
    return rows.reverse().map((r) => ({ id: String(r.id), enrollment_id: r.enrollment_id, sender_name: r.sender_name, content: r.content, created_at: r.created_at }));
  },
  async post(ctx, roomId, content) {
    const { postMessage } = await import('../communityRooms/roomMessageService');
    const m = await postMessage(ctx, roomId, { content });
    return { id: String(m.id) };
  },
};
