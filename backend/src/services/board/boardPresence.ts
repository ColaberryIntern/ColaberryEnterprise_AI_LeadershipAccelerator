import { Op } from 'sequelize';
import { sequelize } from '../../config/database';
import { resolveBoardIdentity, type BoardIdentity } from './boardIdentity';

/**
 * SYNAPSE (the Tab Board): who is live right now, and which repos are linked to you (CC-20261201-hn2n).
 *
 * Each signed-in board checks in about every 30 seconds and says whether its person is using VS Code. The check-in
 * updates that board's own session row, and nothing else is stored: no tabs, files, prompts or chats.
 *   live     checked in within LIVE_MS (about three check-ins)
 *   active   live, and used VS Code within ACTIVE_MS
 *   offline  not live. Only approvers get these rows and their last-seen times; everyone else sees live people only.
 * Names, never emails. Someone who loses access stops showing within NAME_TTL_MS, and signing out removes a board at once.
 *
 * Idempotent: checking in twice only moves the time. Failure: the route answers 500 and the board keeps its last list
 * with the time it was from. No retry here; the next check-in is the retry.
 */
export const LIVE_MS = 90_000;
export const ACTIVE_MS = 3 * 60_000;
const NAME_TTL_MS = 5 * 60_000;
const COUNT_TTL_MS = 15_000;

export interface PresenceRow { email: string; seen: Date; active: Date | null }
/** SW5.3: employee = a Colaberry employee (BoardIdentity.staff) or a lead; intern = gov or agent builder; other = neither. */
export type PersonKind = 'employee' | 'intern' | 'other';
export interface Person { name: string; role: string; kind: PersonKind; status: 'active' | 'live' | 'offline'; me: boolean; lastSeenAt: string | null }
/** SYNAPSE 1.73.2: what the board says it is (both validated at the route). Absent on boards before 1.73.2. */
export type BoardEdition = 'full' | 'staff' | 'school';
export interface BoardClient { version: string; edition: BoardEdition }
export interface PresenceStore {
  beat(sessionId: string, active: boolean, client?: BoardClient | null): Promise<void>;
  /** One row per person, newest first: boards seen in the last 14 days that are still signed in. */
  recent(): Promise<PresenceRow[]>;
}

export const sqlPresenceStore: PresenceStore = {
  async beat(sessionId, active, client) {
    // A check-in without a client (a board before 1.73.2) keeps whatever version the row already had: COALESCE.
    await sequelize.query(
      `UPDATE board_sessions SET last_seen_at = NOW(), last_active_at = CASE WHEN :active THEN NOW() ELSE last_active_at END,
         board_version = COALESCE(:version, board_version), board_edition = COALESCE(:edition, board_edition)
        WHERE id = :id AND revoked_at IS NULL`,
      { replacements: { id: sessionId, active, version: client?.version ?? null, edition: client?.edition ?? null } });
  },
  async recent() {
    const [rows] = await sequelize.query(
      `SELECT email, MAX(last_seen_at) AS seen, MAX(last_active_at) AS active FROM board_sessions
        WHERE revoked_at IS NULL AND expires_at > NOW() AND last_seen_at > NOW() - INTERVAL '14 days'
        GROUP BY email ORDER BY MAX(last_seen_at) DESC LIMIT 200`);
    return (rows as Array<{ email: string; seen: string | Date; active: string | Date | null }>)
      .map((r) => ({ email: String(r.email), seen: new Date(r.seen), active: r.active ? new Date(r.active) : null }));
  },
};

/** What someone does here, in plain words. Comes from their current access, never from anything they typed. */
export function roleOf(who: Pick<BoardIdentity, 'isApprover' | 'agentDomains' | 'govMember'>): string {
  if (who.isApprover) return 'Lead';
  if (who.agentDomains.length) return 'Agent builder';
  return who.govMember ? 'Gov builder' : 'Team';
}

/**
 * SW5.3 (Ali, 2026-12-07: a Work Connect that "only shows employees that are logged in or interns"): which group someone is
 * in, from their current access only. Interns are never staff (BoardIdentity.staff excludes them), so the order is safe.
 */
export function kindOf(who: Pick<BoardIdentity, 'isApprover' | 'agentDomains' | 'govMember' | 'staff'>): PersonKind {
  if (who.staff || who.isApprover) return 'employee';
  return who.govMember || who.agentDomains.length ? 'intern' : 'other';
}

export function statusOf(row: PresenceRow, now: number): Person['status'] {
  if (now - row.seen.getTime() > LIVE_MS) return 'offline';
  return row.active && now - row.active.getTime() <= ACTIVE_MS ? 'active' : 'live';
}

type Known = { name: string; role: string; kind: PersonKind } | null;
const names = new Map<string, { at: number; who: Known }>();
export function __resetPresenceForTests(): void { names.clear(); counted = null; }

async function nameFor(email: string, now: number, resolve: (e: string) => Promise<BoardIdentity>): Promise<Known> {
  const hit = names.get(email);
  if (hit && now - hit.at < NAME_TTL_MS) return hit.who;
  const id = await resolve(email);
  const who = id.known ? { name: id.name, role: roleOf(id), kind: kindOf(id) } : null;
  if (names.size > 500) names.clear();
  names.set(email, { at: now, who });
  return who;
}

/** Checks this board in, then returns who is live. Offline people are included only for an approver. */
export async function checkIn(me: { email: string; sessionId: string; isApprover: boolean }, active: boolean,
  store: PresenceStore = sqlPresenceStore, resolve: (e: string) => Promise<BoardIdentity> = resolveBoardIdentity, now = Date.now(),
  client: BoardClient | null = null): Promise<{ people: Person[]; live: number }> {
  await store.beat(me.sessionId, active, client);
  const rows = (await store.recent()).map((r) => ({ ...r, status: statusOf(r, now) }));
  const people: Person[] = [];
  for (const r of rows.filter((x) => me.isApprover || x.status !== 'offline')) {
    const who = await nameFor(r.email, now, resolve);
    if (who) people.push({ ...who, status: r.status, me: r.email === me.email, lastSeenAt: me.isApprover ? r.seen.toISOString() : null });
  }
  const rank = { active: 0, live: 1, offline: 2 };
  people.sort((a, b) => rank[a.status] - rank[b.status] || (a.status === 'offline' ? 0 : a.name.localeCompare(b.name)));
  return { people, live: people.filter((p) => p.status !== 'offline').length };
}

let counted: { at: number; live: number } | null = null;
/** How many people are live, for the public page: a number only, read at most once every 15 seconds. */
export async function liveCount(store: PresenceStore = sqlPresenceStore, now = Date.now()): Promise<number> {
  if (!counted || now - counted.at > COUNT_TTL_MS) {
    const rows = await store.recent();
    counted = { at: now, live: rows.filter((r) => statusOf(r, now) !== 'offline').length };
  }
  return counted.live;
}

const REPO_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;
/** A plain https GitHub repo address, or null. Anything else (a token in the address, another host) is never sent out. */
export function cleanRepo(url: unknown): { name: string; url: string } | null {
  const m = REPO_URL.exec(String(url ?? ''));
  return m && !/^\.+$/.test(m[2]) ? { name: `${m[1]}/${m[2]}`, url: `https://github.com/${m[1]}/${m[2]}.git` } : null;
}

/** Each project's own repo (github_connections.project_id: one repo per project), keyed by project id. Throws on a failed read. */
export async function reposForProjects(projectIds: readonly string[]): Promise<Map<string, { name: string; url: string }>> {
  const out = new Map<string, { name: string; url: string }>();
  if (!projectIds.length) return out;
  const { default: GitHubConnection } = await import('../../models/GitHubConnection');
  const rows = await GitHubConnection.findAll({ where: { project_id: [...projectIds], repo_url: { [Op.ne]: null as unknown as string } }, attributes: ['project_id', 'repo_url'] });
  for (const r of rows) { const c = cleanRepo(r.repo_url); if (c && r.project_id) out.set(String(r.project_id), c); }
  return out;
}

/** The repos linked to this person's own enrollments. Never anyone else's, and never a token: GitHub checks access itself. */
export async function reposFor(email: string): Promise<Array<{ name: string; url: string }>> {
  const { default: Enrollment } = await import('../../models/Enrollment');
  const { default: GitHubConnection } = await import('../../models/GitHubConnection');
  // Emails can contain _ or %, which are wildcards in ILIKE, so compare whole lower-case values instead.
  const mine = await Enrollment.findAll({ where: sequelize.where(sequelize.fn('lower', sequelize.col('email')), email.toLowerCase()), attributes: ['id'] });
  if (!mine.length) return [];
  const rows = await GitHubConnection.findAll({ where: { enrollment_id: mine.map((e) => String(e.id)), repo_url: { [Op.ne]: null as unknown as string } },
    attributes: ['repo_url'], order: [['created_at', 'DESC']], limit: 50 });
  const out = new Map<string, { name: string; url: string }>();
  for (const r of rows) { const c = cleanRepo(r.repo_url); if (c) out.set(c.name.toLowerCase(), c); }
  return [...out.values()];
}
