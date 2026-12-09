/**
 * WC3.2 (CC-20261205-sch1): which Colaberry staff member a Discord member of the office server is.
 *
 * The resolver (pure, resolveMembers):
 *   1. an owner OVERRIDE (office_member_map, set by PUT /api/board/office/members/:discordUserId) wins;
 *   2. else a UNIQUE case-insensitive match of the Discord display name against the staff roster's names (the same name
 *      resolveBoardIdentity shows: enrollments.full_name of a staff community member on an @colaberry.com email);
 *   3. else unmapped: two staff with the same name, or no match → the person is shown by their Discord name, with no
 *      Message button.
 * A staff email that an override already gives to one Discord account is NOT handed to a second account by name: anyone in
 * the server can set their nickname to a colleague's name, and the owner's explicit choice is the one that counts.
 *
 * Writes are idempotent: the same mapping twice is one row (upsert on discord_user_id); a clear of a missing row is a no-op.
 * Failure: a store error propagates to the route (503 for an unreachable database, else 500, logged by failOffice). A roster
 * read that fails propagates too; the caller (WC3.4) decides whether to fall back to Discord names. Not handled: a staff
 * member renamed in Enterprise between two reads (the next read picks the new name up).
 */
import { QueryTypes } from 'sequelize';

export const OFFICE_MEMBER_MAP_DDL = `CREATE TABLE IF NOT EXISTS office_member_map (
  discord_user_id text PRIMARY KEY, email text NOT NULL, set_by text NOT NULL, set_at timestamptz NOT NULL)`;

export interface StaffName { email: string; name: string }
export interface DiscordMember { userId: string; displayName: string }
export interface MemberMatch { email: string | null; via: 'override' | 'name' | null }
export interface MemberMapStore {
  /** discord user id → staff email (lower case). */
  overrides(): Promise<Map<string, string>>;
  set(discordUserId: string, email: string, setBy: string, now: Date): Promise<void>;
  /** True when a row was removed. */
  clear(discordUserId: string): Promise<boolean>;
}

/** Case, width and spacing do not make two names different: "  ali   MUWWAKKIL " is "ali muwwakkil". */
export const nameKey = (s: string): string => String(s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

const UNMAPPED: MemberMatch = { email: null, via: null };

/** Pure. One answer per Discord member, by the rules in the header. */
export function resolveMembers(members: DiscordMember[], overrides: Map<string, string>, staff: StaffName[]): Map<string, MemberMatch> {
  const claimed = new Set([...overrides.values()].map((e) => e.toLowerCase()));
  const byName = new Map<string, Set<string>>();
  for (const s of staff) {
    const k = nameKey(s.name);
    if (!k) continue;
    if (!byName.has(k)) byName.set(k, new Set());
    byName.get(k)!.add(s.email.toLowerCase());
  }
  const out = new Map<string, MemberMatch>();
  for (const m of members) {
    const o = overrides.get(m.userId);
    if (o) { out.set(m.userId, { email: o.toLowerCase(), via: 'override' }); continue; }
    const emails = byName.get(nameKey(m.displayName));
    const only = emails && emails.size === 1 ? [...emails][0] : null;
    out.set(m.userId, only && !claimed.has(only) ? { email: only, via: 'name' } : UNMAPPED);
  }
  return out;
}

/** In memory, the same rules as the table: for tests. */
export function memoryMemberMapStore(): MemberMapStore & { rows(): Map<string, { email: string; setBy: string; setAt: Date }> } {
  const rows = new Map<string, { email: string; setBy: string; setAt: Date }>();
  return {
    rows: () => rows,
    async overrides() { return new Map([...rows].map(([id, r]) => [id, r.email])); },
    async set(id, email, setBy, now) { rows.set(id, { email: email.toLowerCase(), setBy, setAt: now }); },
    async clear(id) { return rows.delete(id); },
  };
}

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) ready = sequelize.query(OFFICE_MEMBER_MAP_DDL).then(() => undefined).catch((err) => { ready = null; throw err; });
  await ready;
  return sequelize;
}

export const sqlMemberMapStore: MemberMapStore = {
  async overrides() {
    const s = await db();
    const rows = await s.query<{ discord_user_id: string; email: string }>('SELECT discord_user_id, email FROM office_member_map', { type: QueryTypes.SELECT });
    return new Map(rows.map((r) => [String(r.discord_user_id), String(r.email)]));
  },
  async set(id, email, setBy, now) {
    const s = await db();
    await s.query(`INSERT INTO office_member_map (discord_user_id, email, set_by, set_at) VALUES (:id, :email, :setBy, :now)
      ON CONFLICT (discord_user_id) DO UPDATE SET email = EXCLUDED.email, set_by = EXCLUDED.set_by, set_at = EXCLUDED.set_at`,
    { replacements: { id, email: email.toLowerCase(), setBy, now } });
  },
  async clear(id) {
    const s = await db();
    const rows = await s.query<{ discord_user_id: string }>('DELETE FROM office_member_map WHERE discord_user_id = :id RETURNING discord_user_id',
      { replacements: { id }, type: QueryTypes.SELECT });
    return rows.length > 0;
  },
};

/** The staff roster's names, by the same rule as the staff onboarding roster (boardStaffOnboarding.ts). */
export async function sqlStaffNames(): Promise<StaffName[]> {
  const { sequelize } = await import('../../config/database');
  const rows = await sequelize.query<{ email: string; name: string | null }>(
    `SELECT lower(e.email) AS email, max(e.full_name) AS name
       FROM community_members cm JOIN enrollments e ON e.id = cm.enrollment_id
      WHERE cm.role = 'staff' AND cm.mgmt_role IS NOT NULL AND lower(e.email) LIKE '%@colaberry.com'
      GROUP BY 1`, { type: QueryTypes.SELECT });
  return rows.filter((r) => r.name && r.name.trim()).map((r) => ({ email: r.email, name: String(r.name).trim() }));
}
