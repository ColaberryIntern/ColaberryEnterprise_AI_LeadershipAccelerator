/**
 * WC3.1 (CC-20261205-sch1): who is in which Discord voice channel of the office server, as the gateway last saw it.
 *
 * One row per (guild_id, user_id). apply(): a join or a mute change upserts; a MOVE to another channel also resets
 * first_seen_at (the time shown is "in this room since"); leaving (channel null) deletes the row. replaceGuild(): the
 * GUILD_CREATE snapshot, sent after every fresh IDENTIFY: rows not in it are removed, the rest applied, so a missed leave
 * while the gateway was down never leaves a ghost. A RESUME gets no GUILD_CREATE: Discord replays the events missed since
 * the last sequence number instead, and those go through apply(). Applying the same events twice gives the same rows (idempotent),
 * because first_seen_at only changes when the channel does.
 *
 * Failure: a store error propagates to the gateway, which logs it (warn, error_class) and carries on with the next event;
 * the next GUILD_CREATE snapshot repairs anything missed. Not handled: two backend processes writing the same guild (the
 * gateway runs once per process and production runs one backend).
 */
export interface VoiceState {
  guildId: string;
  userId: string;
  channelId: string | null;
  displayName: string;
  selfMute: boolean;
  serverMute: boolean;
}
export interface Occupant { userId: string; displayName: string; selfMute: boolean; serverMute: boolean; firstSeenAt: Date }
export interface PresenceStore {
  apply(state: VoiceState, now: Date): Promise<void>;
  replaceGuild(guildId: string, states: VoiceState[], now: Date): Promise<void>;
  /** channel id → occupants, longest in the room first. */
  occupants(guildId: string): Promise<Record<string, Occupant[]>>;
}

export const OFFICE_VOICE_PRESENCE_DDL = `CREATE TABLE IF NOT EXISTS office_voice_presence (
  guild_id text NOT NULL, user_id text NOT NULL, channel_id text NOT NULL, display_name text NOT NULL DEFAULT '',
  self_mute boolean NOT NULL DEFAULT false, server_mute boolean NOT NULL DEFAULT false,
  first_seen_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, PRIMARY KEY (guild_id, user_id))`;

type Row = Occupant & { channelId: string; updatedAt: Date };

function group(rows: Row[]): Record<string, Occupant[]> {
  const out: Record<string, Occupant[]> = {};
  for (const r of [...rows].sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime() || a.userId.localeCompare(b.userId))) {
    (out[r.channelId] ??= []).push({ userId: r.userId, displayName: r.displayName, selfMute: r.selfMute, serverMute: r.serverMute, firstSeenAt: r.firstSeenAt });
  }
  return out;
}

/** In memory, the same rules as the table: for tests and for replay checks. */
export function memoryPresenceStore(): PresenceStore & { rows(): Map<string, Row & { guildId: string }> } {
  const rows = new Map<string, Row & { guildId: string }>();
  const k = (g: string, u: string) => g + '/' + u;
  const apply = async (s: VoiceState, now: Date) => {
    if (s.channelId === null) { rows.delete(k(s.guildId, s.userId)); return; }
    const old = rows.get(k(s.guildId, s.userId));
    rows.set(k(s.guildId, s.userId), { guildId: s.guildId, userId: s.userId, channelId: s.channelId, displayName: s.displayName, selfMute: s.selfMute,
      serverMute: s.serverMute, firstSeenAt: old && old.channelId === s.channelId ? old.firstSeenAt : now, updatedAt: now });
  };
  return {
    rows: () => rows,
    apply,
    async replaceGuild(guildId, states, now) {
      const keep = new Set(states.filter((s) => s.channelId !== null).map((s) => s.userId));
      for (const [key, r] of rows) if (r.guildId === guildId && !keep.has(r.userId)) rows.delete(key);
      for (const s of states) await apply(s, now);
    },
    async occupants(guildId) { return group([...rows.values()].filter((r) => r.guildId === guildId)); },
  };
}

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) ready = sequelize.query(OFFICE_VOICE_PRESENCE_DDL).then(() => undefined).catch((err) => { ready = null; throw err; });
  await ready;
  return sequelize;
}

// first_seen_at keeps its value unless the channel changed: the same event applied twice leaves the row as it was.
const UPSERT = `INSERT INTO office_voice_presence (guild_id, user_id, channel_id, display_name, self_mute, server_mute, first_seen_at, updated_at)
  VALUES (:guildId, :userId, :channelId, :displayName, :selfMute, :serverMute, :now, :now)
  ON CONFLICT (guild_id, user_id) DO UPDATE SET channel_id = EXCLUDED.channel_id, display_name = EXCLUDED.display_name,
    self_mute = EXCLUDED.self_mute, server_mute = EXCLUDED.server_mute, updated_at = EXCLUDED.updated_at,
    first_seen_at = CASE WHEN office_voice_presence.channel_id = EXCLUDED.channel_id THEN office_voice_presence.first_seen_at ELSE EXCLUDED.first_seen_at END`;

type Db = Awaited<ReturnType<typeof db>>;
async function applySql(s: Db, st: VoiceState, now: Date, transaction?: unknown) {
  const opts = (replacements: Record<string, unknown>) => ({ replacements, ...(transaction ? { transaction } : {}) }) as never;
  if (st.channelId === null) {
    await s.query('DELETE FROM office_voice_presence WHERE guild_id = :guildId AND user_id = :userId', opts({ guildId: st.guildId, userId: st.userId }));
    return;
  }
  await s.query(UPSERT, opts({ ...st, now }));
}

export const sqlPresenceStore: PresenceStore = {
  async apply(state, now) { await applySql(await db(), state, now); },
  async replaceGuild(guildId, states, now) {
    const s = await db();
    // One transaction: a snapshot half applied would show some people in the wrong room until the next one.
    await s.transaction(async (transaction) => {
      const keep = states.filter((x) => x.channelId !== null).map((x) => x.userId);
      if (keep.length) await s.query('DELETE FROM office_voice_presence WHERE guild_id = :guildId AND user_id NOT IN (:keep)', { replacements: { guildId, keep }, transaction });
      else await s.query('DELETE FROM office_voice_presence WHERE guild_id = :guildId', { replacements: { guildId }, transaction });
      for (const st of states) await applySql(s, st, now, transaction);
    });
  },
  async occupants(guildId) {
    const s = await db();
    const [rows] = await s.query(`SELECT user_id, channel_id, display_name, self_mute, server_mute, first_seen_at, updated_at
      FROM office_voice_presence WHERE guild_id = :guildId`, { replacements: { guildId } });
    return group((rows as Array<Record<string, unknown>>).map((r) => ({ userId: String(r.user_id), channelId: String(r.channel_id), displayName: String(r.display_name ?? ''),
      selfMute: r.self_mute === true, serverMute: r.server_mute === true, firstSeenAt: new Date(r.first_seen_at as string), updatedAt: new Date(r.updated_at as string) })));
  },
};
