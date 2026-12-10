import { QueryTypes } from 'sequelize';
import { sqlOfficeRoomStore, type OfficeAudience, type OfficeCategory, type OfficeRoom } from '../board/officeRooms';
import { canView, type DiscordRole, type Overwrite, type Viewer } from './discordPermissions';

/**
 * WC3.3 (CC-20261205-sch1): the office rooms follow the Discord server. planSync() is pure; applySync() writes the plan.
 *
 *   link    a seeded room with no channel id gets one, matched by (category, name): same category, same kind, and the same
 *           name once case, spaces and punctuation are ignored ("Ram private" = #ram-private).
 *   add     a Discord room in a known category that matches nothing is added (key dc-<channel id>).
 *   update  hidden = on the deny list (DENY_LIST, by channel name or room key) OR the bot cannot see the channel;
 *           audience (only when the owner saved an intern role id) = 'everyone' when a member holding just that role can
 *           VIEW the channel (its overwrites allow it, or nothing denies it), else 'staff'. No intern role → as seeded.
 *           A room already linked by channel id follows a rename in Discord when the new name is free in its category.
 * Nothing is ever deleted: a channel that disappears leaves its room as it was. Idempotent by channel id: planning again
 * against the rooms the last apply produced gives an empty plan, and every write is conditional, so two runs racing
 * cannot double-insert (ON CONFLICT DO NOTHING on the key and on (category, name)).
 *
 * One name per category, compared loosely: a Discord room whose name reads the same as a room already there (another
 * channel holds it, or it is the other kind) is skipped, never added beside it. When the bot's own member is missing
 * from the snapshot, visibility is not judged (only the deny list hides).
 *
 * Category: the Discord channel's parent category name, through CATEGORY_ALIASES. A channel outside those categories (or
 * with no category) is left out and counted in `skipped`. Failure: a store error propagates to the gateway's write queue,
 * which logs it with its class; the next GUILD_CREATE plans again from scratch.
 */
export const DENY_LIST: readonly string[] = ['ram-private', 'moderator-only'];
export const CATEGORY_ALIASES: Readonly<Record<string, OfficeCategory>> = {
  teams: 'teams', team: 'teams', conferencerooms: 'conference', conference: 'conference', offices: 'offices', office: 'offices',
  channels: 'channels', textchannels: 'channels',
};
const VOICE = new Set([2, 13]), TEXT = new Set([0, 5, 15]), CATEGORY = 4;
const ORDER: OfficeCategory[] = ['teams', 'conference', 'offices', 'channels'];

export interface GuildChannel { id: string; type: number; name: string; parentId: string | null; position: number; overwrites: Overwrite[] }
export interface GuildSnapshot { guildId: string; roles: DiscordRole[]; channels: GuildChannel[]; bot: Viewer | null }
export interface NewRoom { key: string; name: string; category: OfficeCategory; kind: 'voice' | 'text'; sort: number; audience: OfficeAudience; hidden: boolean; channelId: string }
export interface SyncPlan {
  link: { id: number; channelId: string }[];
  update: { id: number; name: string; audience: OfficeAudience; hidden: boolean }[];
  add: NewRoom[];
  skipped: number;
}

/** Case, width, spaces and punctuation do not make two room names different. */
export const looseKey = (s: string): string => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function categoryOf(name: string): OfficeCategory | null { return CATEGORY_ALIASES[looseKey(name)] ?? null; }

export function planSync(guild: GuildSnapshot, rooms: OfficeRoom[], internRoleId: string | null, denyList: readonly string[] = DENY_LIST): SyncPlan {
  const deny = new Set(denyList.map(looseKey));
  const parents = new Map(guild.channels.filter((c) => c.type === CATEGORY).map((c) => [c.id, categoryOf(c.name)]));
  const plan: SyncPlan = { link: [], update: [], add: [], skipped: 0 };
  const claimed = new Set<number>();
  // Loose names: a second room that differs only in case or punctuation is the same name to a reader.
  const slot = (category: string, name: string) => category + '/' + looseKey(name);
  const taken = new Set(rooms.map((r) => slot(r.category, r.name)));
  let sort = rooms.reduce((m, r) => Math.max(m, r.sort), -1);
  const rooms_ = guild.channels
    .filter((c) => VOICE.has(c.type) || TEXT.has(c.type))
    .map((c) => ({ c, category: c.parentId ? parents.get(c.parentId) ?? null : null }))
    .sort((a, b) => (a.category ? ORDER.indexOf(a.category) : 9) - (b.category ? ORDER.indexOf(b.category) : 9) || a.c.position - b.c.position || a.c.id.localeCompare(b.c.id));

  const loose: GuildChannel[] = []; // outside the four categories and not yet linked: matched to a seeded room below, never added
  for (const { c, category: cat } of rooms_) {
    const byId = rooms.find((r) => r.channelId === c.id);
    if (!cat && !byId) { loose.push(c); continue; }
    const category = (cat ?? byId!.category) as OfficeCategory;
    const kind = VOICE.has(c.type) ? 'voice' : 'text';
    const botBlind = guild.bot ? !canView(guild.guildId, guild.roles, c.overwrites, guild.bot) : false;
    const internSees = internRoleId ? canView(guild.guildId, guild.roles, c.overwrites, { userId: null, roleIds: [internRoleId] }) : null;
    const byName = byId ? undefined : rooms.find((r) => !claimed.has(r.id) && r.channelId === null && r.category === category && r.kind === kind && looseKey(r.name) === looseKey(c.name));
    const room = byId ?? byName;
    const hidden = deny.has(looseKey(c.name)) || botBlind || (room ? deny.has(looseKey(room.key)) : false);
    const audience: OfficeAudience = internSees === null ? room?.audience ?? 'staff' : internSees ? 'everyone' : 'staff';
    if (!room) {
      if (taken.has(slot(category, c.name))) { plan.skipped++; continue; } // a second Discord room with the same name
      taken.add(slot(category, c.name));
      plan.add.push({ key: 'dc-' + c.id, name: c.name.slice(0, 100), category, kind, sort: ++sort, audience, hidden, channelId: c.id });
      continue;
    }
    claimed.add(room.id);
    if (byName) plan.link.push({ id: room.id, channelId: c.id });
    let name = room.name;
    // A rename follows Discord only inside the four categories: a loosely linked room keeps the design's short name.
    if (byId && cat && looseKey(c.name) !== looseKey(room.name) && !taken.has(slot(room.category, c.name))) {
      taken.delete(slot(room.category, room.name)); taken.add(slot(room.category, c.name));
      name = c.name.slice(0, 100);
    }
    if (name !== room.name || audience !== room.audience || hidden !== room.hidden) plan.update.push({ id: room.id, name, audience, hidden });
  }
  linkLoose(loose, rooms, claimed, plan, { guild, deny, internRoleId });
  return plan;
}

/**
 * A real server need not use the design's four categories (Colaberry's puts every room under one "EMPLOYEES" category,
 * 2026-12-10), and its names carry extras: "Guardians (HR, Finance & Ops)", "Rainmakers: (Business Dev, ...)".
 * A channel outside the four categories may still LINK to an unlinked seeded room of the same kind, never add one:
 *   pass 1  the whole name, or the name before its first "(" or ":", equals the room name (loosely);
 *   pass 2  the channel's loose name starts with the room's (at least 6 characters; the longest room name wins).
 * Pass 1 runs for every channel before pass 2, so "Rainmakers War Room (...)" takes "Rainmakers War Room" before the
 * prefix rule could hand it to "Rainmakers". Unmatched channels are skipped. Hidden follows the same rules as above.
 */
export const shortName = (name: string): string => String(name ?? '').split(/[(:]/)[0];
function linkLoose(loose: GuildChannel[], rooms: OfficeRoom[], claimed: Set<number>, plan: SyncPlan,
  ctx: { guild: GuildSnapshot; deny: Set<string>; internRoleId: string | null }): void {
  const kindOf = (c: GuildChannel) => (VOICE.has(c.type) ? 'voice' : 'text');
  const free = (c: GuildChannel) => rooms.filter((r) => !claimed.has(r.id) && r.channelId === null && r.kind === kindOf(c));
  const done = new Set<string>();
  const take = (c: GuildChannel, room: OfficeRoom) => {
    claimed.add(room.id); done.add(c.id);
    plan.link.push({ id: room.id, channelId: c.id });
    const { guild, deny, internRoleId } = ctx;
    const botBlind = guild.bot ? !canView(guild.guildId, guild.roles, c.overwrites, guild.bot) : false;
    const hidden = deny.has(looseKey(c.name)) || botBlind || deny.has(looseKey(room.key)) || room.hidden;
    const sees = internRoleId ? canView(guild.guildId, guild.roles, c.overwrites, { userId: null, roleIds: [internRoleId] }) : null;
    const audience: OfficeAudience = sees === null ? room.audience : sees ? 'everyone' : 'staff';
    if (audience !== room.audience || hidden !== room.hidden) plan.update.push({ id: room.id, name: room.name, audience, hidden });
  };
  for (const c of loose) {
    const full = looseKey(c.name), short = looseKey(shortName(c.name));
    const room = free(c).find((r) => looseKey(r.name) === full) ?? (short ? free(c).find((r) => looseKey(r.name) === short) : undefined);
    if (room) take(c, room);
  }
  for (const c of loose) {
    if (done.has(c.id)) continue;
    const full = looseKey(c.name);
    const room = free(c).filter((r) => looseKey(r.name).length >= 6 && full.startsWith(looseKey(r.name)))
      .sort((a, b) => looseKey(b.name).length - looseKey(a.name).length)[0];
    if (room) take(c, room); else plan.skipped++;
  }
}

export interface RoomSyncStore {
  rooms(): Promise<OfficeRoom[]>;
  link(id: number, channelId: string): Promise<void>;
  update(id: number, fields: { name: string; audience: OfficeAudience; hidden: boolean }): Promise<void>;
  add(room: NewRoom): Promise<void>;
}

export async function applySync(plan: SyncPlan, store: RoomSyncStore): Promise<void> {
  for (const l of plan.link) await store.link(l.id, l.channelId);
  for (const u of plan.update) await store.update(u.id, { name: u.name, audience: u.audience, hidden: u.hidden });
  for (const a of plan.add) await store.add(a);
}

/** Plan against the stored rooms, then apply. What the gateway calls. */
export async function syncRooms(guild: GuildSnapshot, internRoleId: string | null, store: RoomSyncStore = sqlRoomSyncStore): Promise<SyncPlan> {
  const plan = planSync(guild, await store.rooms(), internRoleId);
  await applySync(plan, store);
  return plan;
}

/** In memory, the same rules as the table (unique key and (category, name); a link never overwrites another id). */
export function memoryRoomSyncStore(seed: OfficeRoom[]): RoomSyncStore & { all(): OfficeRoom[] } {
  const rows = seed.map((r) => ({ ...r }));
  return {
    all: () => rows,
    async rooms() { return rows.map((r) => ({ ...r })); },
    async link(id, channelId) { const r = rows.find((x) => x.id === id); if (r && (r.channelId === null || r.channelId === channelId)) r.channelId = channelId; },
    async update(id, f) {
      const r = rows.find((x) => x.id === id);
      if (!r) return;
      r.hidden = f.hidden; r.audience = f.audience; // privacy first, never behind the rename guard
      if (!rows.some((x) => x.id !== id && x.category === r.category && x.name === f.name)) r.name = f.name;
    },
    async add(a) {
      if (rows.some((x) => x.key === a.key || (x.category === a.category && x.name === a.name))) return;
      rows.push({ id: rows.reduce((m, x) => Math.max(m, x.id), 0) + 1, key: a.key, name: a.name, topic: null, category: a.category, kind: a.kind,
        sort: a.sort, audience: a.audience, hidden: a.hidden, channelId: a.channelId });
    },
  };
}

async function db() {
  await sqlOfficeRoomStore.all(); // creates and seeds office_rooms on first use
  return (await import('../../config/database')).sequelize;
}

export const sqlRoomSyncStore: RoomSyncStore = {
  rooms: () => sqlOfficeRoomStore.all(),
  async link(id, channelId) {
    await (await db()).query('UPDATE office_rooms SET channel_id = :channelId WHERE id = :id AND (channel_id IS NULL OR channel_id = :channelId)', { replacements: { id, channelId } });
  },
  /**
   * Two statements, privacy first and on its own: hidden and audience are written unconditionally, then the rename is
   * attempted behind its own collision guard. Deliberately NOT one transaction: a rename that is refused or even throws
   * (a racing insert of the same name) can never take a hide or an audience change down with it.
   */
  async update(id, f) {
    const s = await db();
    await s.query('UPDATE office_rooms SET audience = :audience, hidden = :hidden WHERE id = :id', { replacements: { id, audience: f.audience, hidden: f.hidden } });
    await s.query(`UPDATE office_rooms SET name = :name WHERE id = :id AND name <> :name
      AND NOT EXISTS (SELECT 1 FROM office_rooms o WHERE o.id <> :id AND o.name = :name AND o.category = (SELECT category FROM office_rooms WHERE id = :id))`,
    { replacements: { id, name: f.name } });
  },
  async add(a) {
    await (await db()).query(`INSERT INTO office_rooms (key, name, topic, category, kind, sort, audience, hidden, channel_id)
      VALUES (:key, :name, NULL, :category, :kind, :sort, :audience, :hidden, :channelId) ON CONFLICT DO NOTHING`, { replacements: { ...a }, type: QueryTypes.INSERT });
  },
};

/**
 * The gateway's picture of the server, kept between events: GUILD_CREATE replaces it, CHANNEL_CREATE / CHANNEL_UPDATE
 * upsert one channel, CHANNEL_DELETE drops it from the picture (the room stays). Bad shapes are ignored (false).
 */
export function guildMirror(guildId: string) {
  let roles: DiscordRole[] = [], bot: Viewer | null = null;
  const channels = new Map<string, GuildChannel>();
  const SNOW = /^\d{1,25}$/;
  const overwrites = (v: unknown): Overwrite[] => (Array.isArray(v) ? v : []).flatMap((o) =>
    o && typeof o.id === 'string' && (o.type === 0 || o.type === 1) ? [{ id: o.id, type: o.type, allow: String(o.allow ?? '0'), deny: String(o.deny ?? '0') }] : []);
  // `any` is not used: raw shapes are read as unknown records and every field is checked.
  const channel = (raw: unknown): GuildChannel | null => {
    const c = raw as Record<string, unknown> | null;
    if (!c || typeof c.id !== 'string' || !SNOW.test(c.id) || typeof c.type !== 'number' || typeof c.name !== 'string') return null;
    return { id: c.id, type: c.type, name: c.name, parentId: typeof c.parent_id === 'string' ? c.parent_id : null,
      position: typeof c.position === 'number' ? c.position : 0, overwrites: overwrites(c.permission_overwrites) };
  };
  return {
    guildCreate(d: Record<string, unknown>, botUserId: string | null): boolean {
      if (d.id !== guildId || !Array.isArray(d.channels)) return false;
      roles = (Array.isArray(d.roles) ? d.roles : []).flatMap((r: { id?: unknown; permissions?: unknown }) =>
        typeof r?.id === 'string' ? [{ id: r.id, permissions: String(r.permissions ?? '0') }] : []);
      const me = botUserId && Array.isArray(d.members) ? d.members.find((m: { user?: { id?: unknown } }) => m?.user?.id === botUserId) : undefined;
      bot = me ? { userId: botUserId, roleIds: (Array.isArray(me.roles) ? me.roles : []).filter((x: unknown): x is string => typeof x === 'string') } : null;
      channels.clear();
      for (const raw of d.channels) { const c = channel(raw); if (c) channels.set(c.id, c); }
      return true;
    },
    channelEvent(t: 'CHANNEL_CREATE' | 'CHANNEL_UPDATE' | 'CHANNEL_DELETE', d: Record<string, unknown>): boolean {
      if (d.guild_id !== guildId) return false;
      const c = channel(d);
      if (!c) return false;
      if (t === 'CHANNEL_DELETE') channels.delete(c.id); else channels.set(c.id, c);
      return t !== 'CHANNEL_DELETE';
    },
    snapshot(): GuildSnapshot { return { guildId, roles, channels: [...channels.values()], bot }; },
  };
}
