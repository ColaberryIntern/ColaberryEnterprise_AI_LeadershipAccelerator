import type { BoardIdentity } from './boardIdentity';
import { canSeeRoom, officeAudienceOf, type OfficeRoom, type OfficeRoomStore } from './officeRooms';
import type { RoomAccessContext } from '../communityRooms/roomEntitlementService';

/**
 * Text channels of the Work Connect office as chat inside SYNAPSE (WC2.2, CC-20261205-sch1).
 *
 * Each office text channel (office_rooms, category 'channels') is backed by ONE portal community room with the slug
 * `office-<key>`. The room is created lazily on first use and found again after that: the slug is unique, so two
 * first-opens at once still give one room (the same pattern as schoolSupportRoom.ensureSupportRoom). The room is private
 * (privacy 'private'), so it never shows in a student's portal directory.
 *
 * ACCESS IS OURS, CHECKED FIRST: the same audience rule as the office page (officeRooms.canSeeRoom). Staff reach every
 * channel; an intern reaches only channels whose audience is 'everyone'; a hidden channel is 404; a student-only sign-in is
 * 403. Only after that check does this module call the portal's roomMessageService, with an admin-shaped context (plan A3)
 * so the portal's own membership rule does not refuse a staff member who never joined the room. The poster is always the
 * caller's own enrollment.
 *
 * "Post twice, store once": roomMessageService.postMessage has no client id, so the dedupe lives in our lazy table
 * office_channel_posts (client_id PRIMARY KEY). The claim is taken BEFORE posting:
 *   1. INSERT ... ON CONFLICT DO NOTHING RETURNING claims the id.
 *   2. Claimed: post, then record the message id on the claim.
 *   3. Not claimed: a recorded message id means it was already stored, so that id comes back (duplicate: true) and nothing
 *      is posted again. No message id yet means the first attempt is still in flight: 409 "already sending". A pending claim
 *      older than STALE_MS (2 minutes, the Cory rule) is a send that never settled (a crash between claim and post): the
 *      next send with that id takes it over atomically (only one taker wins) and posts.
 *   4. The post throws: the claim is deleted so the client's retry (same clientId) can post, and the error is rethrown.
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

export interface ChannelRoomStore {
  findOrCreate(slug: string, defaults: Record<string, unknown>): Promise<{ id: string }>;
  findBySlug(slug: string): Promise<{ id: string } | null>;
}
export interface ClaimRow { clientId: string; roomKey: string; posterEmail: string; messageId: string | null; createdAt: Date }
export interface ClaimStore {
  /** True when this call took the id (no one had it). */
  claim(clientId: string, roomKey: string, posterEmail: string): Promise<boolean>;
  get(clientId: string): Promise<ClaimRow | null>;
  /** Take over a pending claim made before `cutoff` (no message stored): true for exactly one caller; it restarts the clock. */
  takeOver(clientId: string, cutoff: Date): Promise<boolean>;
  setMessage(clientId: string, messageId: string): Promise<void>;
  release(clientId: string): Promise<void>;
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
  now?: () => number;
}

export const MAX_TEXT = 4000;
/** A pending claim older than this, with no stored message, may be taken over by the next send (the Cory rule). */
export const STALE_MS = 120_000;
export const LIST_LIMIT = 100;

export function channelRoomDefaults(room: Pick<OfficeRoom, 'key' | 'name' | 'topic'>): Record<string, unknown> {
  return {
    slug: officeChannelSlug(room.key), name: room.name, category: 'private_rooms', room_type: 'persistent', privacy: 'private',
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

/** The portal room behind a channel: found, or made once. A lost race reads the winner's row. */
export async function ensureChannelRoom(room: Pick<OfficeRoom, 'key' | 'name' | 'topic'>, store: ChannelRoomStore): Promise<{ id: string }> {
  const slug = officeChannelSlug(room.key);
  try {
    return await store.findOrCreate(slug, channelRoomDefaults(room));
  } catch (err) {
    if ((err as Error)?.name !== 'SequelizeUniqueConstraintError') throw err;
    const row = await store.findBySlug(slug);
    if (!row) throw err;
    return row;
  }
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
  if (!(await deps.claims.claim(clientId, room.key, email))) {
    const had = await deps.claims.get(clientId);
    if (!had || had.posterEmail !== email || had.roomKey !== room.key) throw new OfficeChannelError('That message id is already used.', 409, 'ClientIdTaken');
    if (had.messageId) return { id: had.messageId, duplicate: true };
    const now = (deps.now ?? Date.now)();
    const stale = now - had.createdAt.getTime() > STALE_MS;
    if (!stale || !(await deps.claims.takeOver(clientId, new Date(now - STALE_MS)))) {
      throw new OfficeChannelError('That message is already sending.', 409, 'AlreadySending');
    }
  }
  let posted: { id: string };
  try {
    const { id } = await ensureChannelRoom(room, deps.roomStore);
    posted = await deps.messages.post(adminCtx(me), id, text);
  } catch (err) {
    await deps.claims.release(clientId); // so the client's retry, with the same id, can post
    throw err;
  }
  await deps.claims.setMessage(clientId, String(posted.id));
  return { id: String(posted.id), duplicate: false };
}

// ---- Live stores ----

export const OFFICE_CHANNEL_POSTS_DDL = `CREATE TABLE IF NOT EXISTS office_channel_posts (
  client_id uuid PRIMARY KEY, room_key text NOT NULL, poster_email text NOT NULL, message_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT NOW())`;

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) ready = sequelize.query(OFFICE_CHANNEL_POSTS_DDL).then(() => undefined).catch((err) => { ready = null; throw err; });
  await ready;
  return sequelize;
}

export const sqlClaimStore: ClaimStore = {
  async claim(clientId, roomKey, posterEmail) {
    const s = await db();
    const [rows] = await s.query(`INSERT INTO office_channel_posts (client_id, room_key, poster_email) VALUES (:clientId, :roomKey, :posterEmail)
      ON CONFLICT (client_id) DO NOTHING RETURNING client_id`, { replacements: { clientId, roomKey, posterEmail } });
    return (rows as unknown[]).length === 1;
  },
  async get(clientId) {
    const s = await db();
    const [rows] = await s.query('SELECT client_id, room_key, poster_email, message_id, created_at FROM office_channel_posts WHERE client_id = :clientId', { replacements: { clientId } });
    const r = (rows as Array<{ client_id: string; room_key: string; poster_email: string; message_id: string | null; created_at: Date | string }>)[0];
    return r ? { clientId: String(r.client_id), roomKey: r.room_key, posterEmail: r.poster_email, messageId: r.message_id ? String(r.message_id) : null, createdAt: new Date(r.created_at) } : null;
  },
  async takeOver(clientId, cutoff) {
    const s = await db();
    const [rows] = await s.query(`UPDATE office_channel_posts SET created_at = NOW() WHERE client_id = :clientId AND message_id IS NULL AND created_at < :cutoff
      RETURNING client_id`, { replacements: { clientId, cutoff } });
    return (rows as unknown[]).length === 1;
  },
  async setMessage(clientId, messageId) {
    const s = await db();
    await s.query('UPDATE office_channel_posts SET message_id = :messageId WHERE client_id = :clientId', { replacements: { clientId, messageId } });
  },
  async release(clientId) {
    const s = await db();
    await s.query('DELETE FROM office_channel_posts WHERE client_id = :clientId AND message_id IS NULL', { replacements: { clientId } });
  },
};

export const sqlChannelRoomStore: ChannelRoomStore = {
  async findOrCreate(slug, defaults) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    const [room] = await CommunityRoom.findOrCreate({ where: { slug }, defaults: defaults as never });
    return { id: String(room.id) };
  },
  async findBySlug(slug) {
    const { default: CommunityRoom } = await import('../../models/CommunityRoom');
    const room = await CommunityRoom.findOne({ where: { slug }, attributes: ['id'] });
    return room ? { id: String(room.id) } : null;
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
