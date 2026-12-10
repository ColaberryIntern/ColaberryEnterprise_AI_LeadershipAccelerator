import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { resolveBoardIdentity, type BoardIdentity } from './boardIdentity';
import { kindOf, sqlPresenceStore, statusOf, type PersonKind, type PresenceStore } from './boardPresence';
import { canSeePerson, centralTime, relationTo } from './onlineNow';
import { roleLabel } from './roleService';

/**
 * Online now + direct messages for SYNAPSE (AB2.1, CC-20261205-sch1).
 *
 * People: the presence check-ins (board_sessions, 14 days), filtered by onlineNow.canSeePerson. Names and a relation, never an
 * email. Offline people the viewer may see show "last seen" in Central time.
 * Messages: the portal's own direct messages (services/communityRooms/dmService.ts), so a thread is the same one on the
 * website. A person is addressed by their enrollment id (the portal's key); the board only opens a conversation with someone
 * the viewer may see, and only as the viewer's own enrollment.
 *
 * Failure: an identity that cannot be resolved is skipped (logged), so one bad row never empties the panel.
 */
/** `kind` (WC2.1): employee / intern / other, the same rule as the Work Connect presence list (boardPresence.kindOf), so the office groups people. */
export interface OnlineEntry { peerKey: string | null; name: string; relation: string; kind: PersonKind; status: 'active' | 'live' | 'offline'; lastSeen: string | null }

const cache = new Map<string, { at: number; who: BoardIdentity }>();
const TTL = 5 * 60_000;
export function __resetOnlineForTests(): void { cache.clear(); }
async function identity(email: string, now: number, resolve: (e: string) => Promise<BoardIdentity>): Promise<BoardIdentity | null> {
  const hit = cache.get(email);
  if (hit && now - hit.at < TTL) return hit.who;
  try {
    const who = await resolve(email);
    if (cache.size > 500) cache.clear();
    cache.set(email, { at: now, who });
    return who;
  } catch (err) {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'online_identity_failed',
      outcome: 'failure', error_class: (err as Error)?.name || 'UnknownError', context: {} }));
    return null;
  }
}

/** Latest enrollment per email: the portal identity a DM uses. */
export async function enrollmentsFor(emails: string[]): Promise<Map<string, { id: string; cohortId: string | null }>> {
  const out = new Map<string, { id: string; cohortId: string | null }>();
  if (!emails.length) return out;
  const rows = (await sequelize.query(`SELECT DISTINCT ON (lower(email)) lower(email) AS "email", id::text AS "id", cohort_id::text AS "cohortId"
    FROM enrollments WHERE lower(email) IN (:emails) ORDER BY lower(email), created_at DESC`, { replacements: { emails }, type: QueryTypes.SELECT })) as Array<{ email: string; id: string; cohortId: string | null }>;
  for (const r of rows) out.set(r.email, { id: r.id, cohortId: r.cohortId });
  return out;
}

export interface OnlineDeps { presence: PresenceStore; resolve: (e: string) => Promise<BoardIdentity>; enrollments: typeof enrollmentsFor }
const live: OnlineDeps = { presence: sqlPresenceStore, resolve: resolveBoardIdentity, enrollments: enrollmentsFor };

/** The people this viewer sees, online first. Also returns the email of each peerKey, server-side only, for the DM gate. */
export async function onlineFor(viewer: BoardIdentity, deps: OnlineDeps = live, now = Date.now()): Promise<{ people: OnlineEntry[]; emailByPeer: Map<string, string> }> {
  const rows = await deps.presence.recent();
  const people: Array<OnlineEntry & { email: string }> = [];
  for (const r of rows) {
    const who = await identity(r.email.toLowerCase(), now, deps.resolve);
    if (!who || !canSeePerson(viewer, who)) continue;
    const status = statusOf(r, now);
    people.push({ email: who.email, peerKey: null, name: who.name, relation: relationTo(viewer, who, roleLabel), kind: kindOf(who), status, lastSeen: status === 'offline' ? centralTime(r.seen) : null });
  }
  const enr = await deps.enrollments(people.map((p) => p.email));
  const emailByPeer = new Map<string, string>();
  for (const p of people) { const e = enr.get(p.email); if (e) { p.peerKey = e.id; emailByPeer.set(e.id, p.email); } }
  const rank = { active: 0, live: 1, offline: 2 } as const;
  people.sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name));
  return { people: people.map(({ email: _e, ...p }) => p), emailByPeer };
}

export class MessageRefused extends Error { constructor(message: string, readonly status: number) { super(message); this.name = 'MessageRefused'; } }

/**
 * Opens (or finds) the DM between the viewer and a person they may see. The caller has already checked, with onlineFor,
 * that `peerKey` is in the viewer's list and resolved its email (`peerEmail`); a key not in the list never reaches here.
 */
export async function openConversation(viewer: BoardIdentity, peerKey: string, peerEmail: string, deps: OnlineDeps = live): Promise<{ roomId: string }> {
  const enr = await deps.enrollments([viewer.email.toLowerCase(), peerEmail]);
  const me = enr.get(viewer.email.toLowerCase());
  if (!me) throw new MessageRefused('Your email has no portal account to message from yet. Ask Ali to add you.', 409);
  const dm = await import('../communityRooms/dmService');
  try {
    return await dm.openDm(me.id, peerKey, me.cohortId);
  } catch (err) {
    // A student-to-staff thread across cohorts: the portal lets the STAFF side open it (staff reach every cohort), and the
    // board has already checked this pair may talk. The room is the same either way (sorted-pair slug).
    const peer = await deps.resolve(peerEmail);
    const peerEnr = enr.get(peerEmail)!;
    if ((err as Error)?.name === 'DmError' && (peer.staff || peer.isApprover)) return dm.openDm(peerKey, me.id, peerEnr.cohortId);
    throw err;
  }
}

/** The viewer's own enrollment, for reading and sending in a room they belong to (dmService checks membership). */
export async function myEnrollment(viewer: BoardIdentity): Promise<{ id: string; cohortId: string | null }> {
  const me = (await enrollmentsFor([viewer.email.toLowerCase()])).get(viewer.email.toLowerCase());
  if (!me) throw new MessageRefused('Your email has no portal account to message from yet. Ask Ali to add you.', 409);
  return me;
}
