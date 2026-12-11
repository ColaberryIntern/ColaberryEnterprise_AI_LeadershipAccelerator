import { QueryTypes } from 'sequelize';
import type { BoardIdentity } from './boardIdentity';
import type { GatewayHealth } from '../discord/officeGateway';
import type { RoomPresence } from '../discord/officeOccupants';

/**
 * The Work Connect office rooms (WC1.1, Work Connect R1, CC-20261205-sch1).
 *
 * The rooms copy the Colaberry Virtual Office Discord (docs/synapse/SYNAPSE_WORK_CONNECT_OFFICE.html): Teams, Conference
 * rooms, Offices (voice) and Channels (text). Join opens Discord itself (Ali 2026-12-08, option A); live occupants arrive in
 * Release 2 with the read-only bot: `live` is true only while liveState() says so (WC3.5), otherwise the note says paused.
 * While live, a voice room with people in it also carries them (WC3.4, officeOccupants.ts).
 *
 * Audience: a room is for `staff` or for `everyone` (staff and interns). officeAudienceOf() decides who the caller is:
 * staff (BoardIdentity.staff or an approver), intern (known on Enterprise but not staff), or neither (a student-only or
 * unknown sign-in), who gets no office at all. `hidden` rooms (Ram's private channel, moderator-only) are dropped here,
 * before anything leaves the service, for every caller.
 *
 * Table: additive and lazy (CREATE TABLE IF NOT EXISTS on first use). The seed is an INSERT ... ON CONFLICT (category, name)
 * DO NOTHING, so re-running it (every boot, every first request) leaves the same rows; an owner-set channel id survives.
 * Failure: a database error propagates to the route (503, logged with its class). No cache: hidden flags are read per request.
 */
export type OfficeCategory = 'teams' | 'conference' | 'offices' | 'channels';
export type OfficeAudience = 'staff' | 'everyone';
export type Viewer = 'staff' | 'intern';

export interface OfficeRoom {
  id: number; key: string; name: string; topic: string | null; category: OfficeCategory; kind: 'voice' | 'text';
  sort: number; audience: OfficeAudience; hidden: boolean; channelId: string | null;
}
export interface JoinLink { app: string; web: string }

export const CATEGORY_ORDER: readonly OfficeCategory[] = ['teams', 'conference', 'offices', 'channels'];
export const CATEGORY_LABEL: Record<OfficeCategory, string> = { teams: 'Teams', conference: 'Conference rooms', offices: 'Offices', channels: 'Channels' };

type Seed = [key: string, name: string, topic: string | null, category: OfficeCategory, audience: OfficeAudience, hidden?: boolean];
/** The design's rooms. Teams and Ali's Office are staff rooms; shared spaces and the two public channels are for everyone. */
export const SEED: readonly Seed[] = [
  ['rainmakers', 'Rainmakers', 'Business Development', 'teams', 'staff'],
  ['guardians', 'Guardians', 'HR, Finance, Ops', 'teams', 'staff'],
  ['code-commandos', 'Code Commandos', 'Innovation', 'teams', 'staff'],
  ['salesteamhuddle', 'SalesTeamHuddle', null, 'teams', 'staff'],
  ['rainmakers-war-room', 'Rainmakers War Room', null, 'teams', 'staff'],
  ['deccan-warriors', 'Deccan Warriors', null, 'teams', 'staff'],
  ['gcc-india', 'GCC India', null, 'teams', 'staff'],
  ['iso-soc2', 'ISO 27001 / SOC 2', null, 'teams', 'staff'],
  ['admissionsupporthub', 'AdmissionSupportHub', null, 'teams', 'staff'],
  ['student-success', 'Student Success Team', null, 'teams', 'staff'],
  ['conf-plano', 'Conference Room (Plano)', null, 'conference', 'everyone'],
  ['conf-boston', 'Conference Room (Boston)', null, 'conference', 'everyone'],
  ['conf-michigan', 'Conference Room (Michigan)', null, 'conference', 'everyone'],
  ['conf-new-york', 'Conference Room (New York)', null, 'conference', 'everyone'],
  ['conf-vermont', 'Conference Room (Vermont)', null, 'conference', 'everyone'],
  ['conf-georgia', 'Conference Room (Georgia)', null, 'conference', 'everyone'],
  ['conf-cyber', 'Conference Room (Cyber)', null, 'conference', 'everyone'],
  ['ali-office', "Ali's Office", null, 'offices', 'staff'],
  ['war-room', 'War Room', 'all hands', 'offices', 'everyone'],
  ['lounge', 'Lounge', null, 'offices', 'everyone'],
  ['announcements', 'announcements', null, 'channels', 'everyone'],
  ['rules', 'rules', null, 'channels', 'everyone'],
  ['ram-private', 'Ram private', null, 'channels', 'staff', true],
  ['moderator-only', 'moderator-only', null, 'channels', 'staff', true],
];

/** Who the caller is in the office, or null for a sign-in that gets no office (a student-only or unknown identity). */
export function officeAudienceOf(who: Pick<BoardIdentity, 'staff' | 'isApprover' | 'known'>): Viewer | null {
  if (who.staff || who.isApprover) return 'staff';
  if (who.known) return 'intern';
  return null;
}

/** Hidden rooms never; staff see every audience; an intern sees only `everyone` rooms. */
export function canSeeRoom(viewer: Viewer, room: Pick<OfficeRoom, 'audience' | 'hidden'>): boolean {
  if (room.hidden) return false;
  return viewer === 'staff' || room.audience === 'everyone';
}

const SNOWFLAKE = /^\d{17,20}$/;
/** The Join link: the exact room when both ids are known, the server when only it is, else Discord itself. */
export function joinLink(channelId: string | null, serverId: string | null): JoinLink {
  const g = serverId && SNOWFLAKE.test(serverId) ? serverId : null;
  const c = channelId && SNOWFLAKE.test(channelId) ? channelId : null;
  if (g && c) return { app: `discord://-/channels/${g}/${c}`, web: `https://discord.com/channels/${g}/${c}` };
  if (g) return { app: `discord://-/channels/${g}`, web: `https://discord.com/channels/${g}` };
  return { app: 'discord://', web: 'https://discord.com/app' };
}

export interface OfficeRoomStore {
  all(): Promise<OfficeRoom[]>;
  setChannel(id: number, channelId: string): Promise<boolean>;
}

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`CREATE TABLE IF NOT EXISTS office_rooms (
        id serial PRIMARY KEY, key text NOT NULL UNIQUE, name text NOT NULL, topic text, category text NOT NULL,
        kind text NOT NULL, sort integer NOT NULL, audience text NOT NULL, hidden boolean NOT NULL DEFAULT false,
        channel_id text, created_at timestamptz NOT NULL DEFAULT NOW(), UNIQUE (category, name))`);
      for (const [i, [key, name, topic, category, audience, hidden]] of SEED.entries()) {
        await sequelize.query(`INSERT INTO office_rooms (key, name, topic, category, kind, sort, audience, hidden)
          VALUES (:key, :name, :topic, :category, :kind, :sort, :audience, :hidden) ON CONFLICT (category, name) DO NOTHING`,
        { replacements: { key, name, topic, category, kind: category === 'channels' ? 'text' : 'voice', sort: i, audience, hidden: !!hidden } });
      }
    })().catch((err) => { ready = null; throw err; });
  }
  await ready;
  return sequelize;
}

interface Row { id: number; key: string; name: string; topic: string | null; category: OfficeCategory; kind: 'voice' | 'text';
  sort: number; audience: OfficeAudience; hidden: boolean; channel_id: string | null }

export const sqlOfficeRoomStore: OfficeRoomStore = {
  async all() {
    const s = await db();
    const rows = await s.query<Row>('SELECT id, key, name, topic, category, kind, sort, audience, hidden, channel_id FROM office_rooms ORDER BY sort, id', { type: QueryTypes.SELECT });
    return rows.map((r) => ({ id: Number(r.id), key: r.key, name: r.name, topic: r.topic, category: r.category, kind: r.kind,
      sort: Number(r.sort), audience: r.audience, hidden: !!r.hidden, channelId: r.channel_id }));
  },
  async setChannel(id, channelId) {
    const s = await db();
    const rows = await s.query<{ id: number }>('UPDATE office_rooms SET channel_id = :channelId WHERE id = :id RETURNING id',
      { replacements: { id, channelId }, type: QueryTypes.SELECT });
    return rows.length > 0;
  },
};

export interface OfficeRoomView {
  id: number; key: string; name: string; topic: string | null; kind: 'voice' | 'text'; join: JoinLink;
  /** WC3.4: only while live, only on a voice room with someone in it. */
  occupants?: RoomPresence['occupants']; since?: string | null;
}
export interface OfficeView {
  server: { name: string; joined: boolean };
  live: boolean; note: string;
  categories: { key: OfficeCategory; label: string; rooms: OfficeRoomView[] }[];
}

export const LIVE_NOTE = 'Live view paused: who is in each room shows once the office bot is connected.';

/**
 * WC3.5 (CC-20261205-sch1): is the live view on? Pure. Live ONLY when the bot is configured (saved and not stopped by a
 * fatal close), its breaker is closed, and the gateway heard from Discord within the last 90 s (heartbeat ACKs count, and
 * they arrive every ~41 s, so a healthy socket never ages out). Anything else, including a clock that runs backwards,
 * is "paused": the office answers with Join links only. It recovers on the next poll after an event lands.
 */
export const LIVE_WINDOW_MS = 90_000;
export interface LiveInputs { configured: boolean; breakerOpen: boolean; lastEventAt: number | null }
export function liveState(i: LiveInputs, now: number): boolean {
  if (!i.configured || i.breakerOpen || i.lastEventAt === null) return false;
  const age = now - i.lastEventAt; // NaN (a bad time) fails both comparisons below: paused
  return age >= 0 && age <= LIVE_WINDOW_MS;
}
/** Nothing known about the bot (no gateway in this process): paused. */
export const NOT_LIVE: LiveInputs = { configured: false, breakerOpen: false, lastEventAt: null };

/**
 * WC3.5: what liveState() needs, from this process's gateway. Configured = the gateway is running (connecting, live or
 * waiting out its breaker); dormant, stopped or stopped by a fatal close (failed_auth / failed_config) is not. Any breaker
 * state but CLOSED counts as open (a half-open try has not proved anything yet). (Moved here from the route in WC3.4 so the
 * gateway's own tests can use it; the route re-exports it.)
 */
export function liveInputsFromHealth(h: Pick<GatewayHealth, 'state' | 'breaker' | 'lastEventAt'>): LiveInputs {
  const t = h.lastEventAt === null ? null : Date.parse(h.lastEventAt);
  return { configured: h.state === 'connecting' || h.state === 'live' || h.state === 'breaker_open', breakerOpen: h.breaker !== 'CLOSED',
    lastEventAt: t === null || Number.isNaN(t) ? null : t };
}

export interface OfficeDeps {
  store: OfficeRoomStore; serverId: () => Promise<string | null>; live?: () => LiveInputs; now?: () => number;
  /** WC3.4: who is in each voice channel of this server (channel id → people), read only while live. */
  presence?: (guildId: string) => Promise<Map<string, RoomPresence>>;
  /** Told when the presence read fails (the office then answers paused). */
  warn?: (event: string, err: unknown) => void;
}

/**
 * The office for one caller: only rooms they may see, grouped in the design's order. WC3.4: while live, each voice room
 * someone is in carries its occupants and since (the earliest first_seen_at). Hidden and other-audience rooms are dropped
 * BEFORE presence is attached, so their occupants are never sent. A presence read that fails is logged (warn) and the
 * office answers paused (live false, the paused note, no occupants): the same as a bot that is not connected.
 */
export async function officeFor(viewer: Viewer, deps: OfficeDeps): Promise<OfficeView> {
  const [rooms, serverId] = await Promise.all([deps.store.all(), deps.serverId()]);
  const visible = rooms.filter((r) => canSeeRoom(viewer, r));
  let live = liveState((deps.live ?? (() => NOT_LIVE))(), (deps.now ?? Date.now)());
  let presence = new Map<string, RoomPresence>();
  if (live && serverId && deps.presence) {
    try { presence = await deps.presence(serverId); } catch (err) { (deps.warn ?? (() => undefined))('board_office_occupants_failed', err); live = false; }
  }
  const view = (r: OfficeRoom): OfficeRoomView => {
    const base: OfficeRoomView = { id: r.id, key: r.key, name: r.name, topic: r.topic, kind: r.kind, join: joinLink(r.channelId, serverId) };
    const p = live && r.kind === 'voice' && r.channelId ? presence.get(r.channelId) : undefined;
    return p && p.occupants.length ? { ...base, occupants: p.occupants, since: p.since } : base;
  };
  return {
    server: { name: 'Colaberry Virtual Office', joined: !!serverId },
    live, note: live ? '' : LIVE_NOTE,
    categories: CATEGORY_ORDER.map((key) => ({ key, label: CATEGORY_LABEL[key], rooms: visible.filter((r) => r.category === key).map(view) }))
      .filter((c) => c.rooms.length > 0),
  };
}
