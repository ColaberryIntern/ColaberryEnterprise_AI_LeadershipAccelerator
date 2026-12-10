/**
 * WC3.4 (CC-20261205-sch1): who is in each office voice room right now, ready for GET /api/board/office.
 *
 * roomPresence(guildId, sources): channel id → { occupants, since }, from the gateway's presence rows (voicePresenceStore,
 * longest in the room first). Each person is named by resolveMembers (memberMap.ts): a staff member (an override on the
 * roster, or a unique, uncontested name match) is shown by their roster name, `mapped: true`, with the peerKey (their
 * latest enrollment id, boardOnline.enrollmentsFor) the page matches against "Online, not in a room"; anyone else is shown by
 * their Discord name, `mapped: false`, peerKey null. `muted` is self mute OR server mute. `since` is the earliest
 * first_seen_at in the room (ISO), null if no time could be read.
 *
 * Privacy: this returns every voice channel of the server; officeFor() attaches a channel's people only to a room the
 * caller may see (hidden and other-audience rooms are dropped first), so nothing here decides who sees what.
 *
 * Failure: any source error propagates; officeFor() logs it (warn) and answers paused. Reads only (no writes, so replaying
 * is trivially the same). No timeout of its own: each source is one Postgres query on the shared pool. Not handled: a
 * person renamed on Discord since the last voice event (the stored display name is the one shown until their next event).
 */
import type { Occupant } from './voicePresenceStore';
import { resolveMembers, type StaffName } from './memberMap';

export interface LiveOccupant { name: string; mapped: boolean; peerKey: string | null; muted: boolean }
export interface RoomPresence { occupants: LiveOccupant[]; since: string | null }
export interface OccupantSources {
  occupants(guildId: string): Promise<Record<string, Occupant[]>>;
  overrides(): Promise<Map<string, string>>;
  staff(): Promise<StaffName[]>;
  enrollments(emails: string[]): Promise<Map<string, { id: string }>>;
}

/** At most this many people listed per room (a Discord voice channel holds up to 99). */
export const MAX_OCCUPANTS = 50;

export async function roomPresence(guildId: string, src: OccupantSources): Promise<Map<string, RoomPresence>> {
  const byChannel = await src.occupants(guildId);
  const everyone = Object.values(byChannel).flat();
  const out = new Map<string, RoomPresence>();
  if (!everyone.length) return out;
  const [overrides, staff] = await Promise.all([src.overrides(), src.staff()]);
  const match = resolveMembers(everyone.map((o) => ({ userId: o.userId, displayName: o.displayName })), overrides, staff);
  const rosterName = new Map(staff.map((s) => [s.email.toLowerCase(), s.name]));
  const emails = [...new Set([...match.values()].map((m) => m.email).filter((e): e is string => !!e))];
  const enr = emails.length ? await src.enrollments(emails) : new Map<string, { id: string }>();
  for (const [channelId, people] of Object.entries(byChannel)) {
    if (!people.length) continue;
    const occupants = people.slice(0, MAX_OCCUPANTS).map((o): LiveOccupant => {
      const email = match.get(o.userId)?.email ?? null;
      const name = (email && rosterName.get(email)) || o.displayName.trim() || 'Someone';
      return { name: name.slice(0, 80), mapped: !!email, peerKey: email ? enr.get(email)?.id ?? null : null, muted: o.selfMute || o.serverMute };
    });
    const times = people.map((o) => o.firstSeenAt.getTime()).filter(Number.isFinite);
    out.set(channelId, { occupants, since: times.length ? new Date(Math.min(...times)).toISOString() : null });
  }
  return out;
}

/** Production sources: the presence table, the override table, the staff roster, and the portal enrollments. */
export const sqlOccupantSources: OccupantSources = {
  occupants: async (guildId) => (await import('./voicePresenceStore')).sqlPresenceStore.occupants(guildId),
  overrides: async () => (await import('./memberMap')).sqlMemberMapStore.overrides(),
  staff: async () => (await import('./memberMap')).sqlStaffNames(),
  enrollments: async (emails) => (await import('../board/boardOnline')).enrollmentsFor(emails),
};
