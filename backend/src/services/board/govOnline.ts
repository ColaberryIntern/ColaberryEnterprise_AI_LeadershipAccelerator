import { QueryTypes } from 'sequelize';
import { govDeciders } from '../../routes/board/boardRouteKit';
import { resolveBoardIdentity, type BoardIdentity } from './boardIdentity';
import { sqlPresenceStore, statusOf, type PresenceStore } from './boardPresence';
import type { govContractsFor, GovContractLine } from './boardGovService';
import { withTimeout } from './govAssignServer';
import { GOV_PROPOSALS_ROLE, govRoleOf, makeGovAudience, type GovRole, type OnlinePerson } from './govOnlineAudience';

/**
 * GV3.2: Online now + messages for the gov team (design section "Online now + messages"). Behind the board sign-in.
 *
 * People: the existing presence check-ins (board_sessions via boardPresence.sqlPresenceStore, POST /api/board/presence from
 * the extension's live.js), filtered by govOnlineAudience. Names and a relation, never an email. Offline people show when
 * they were last seen, in Central time.
 * Messages: the portal's own direct messages (communityRooms/dmService.openDm), so a thread is the same one on the website.
 * A person is addressed by their enrollment id (peerKey). A conversation opens only with someone in the viewer's gov list;
 * anyone else is a GovMessageRefused 403 (an intern can never open a thread with another intern here).
 * Contract card: a message may carry `[govc:<deliveryProjectId>]`; SYNAPSE draws it as a card with the contract's LIVE stage,
 * read through govCard, which shows only contracts the reader's own board already shows (404 otherwise).
 * A message never approves anything: there is no decision route here.
 *
 * Failure: every database read has a 10 s timeout. An identity that cannot be resolved is skipped (logged with error_class),
 * so one bad row never empties the panel; a presence or enrollment read that fails fails the request (the route answers 500
 * and the panel keeps its last list). No retry here: the panel's next poll (30 s) is the retry. Opening twice is idempotent
 * (openDm finds the same sorted-pair room).
 *
 * MERGE POINT: when workstream/agent-builder-r1 merges, enrollmentsFor and centralTime here duplicate boardOnline.enrollmentsFor
 * and onlineNow.centralTime; switch to those and register govAudience (see govOnlineAudience.ts).
 */
export interface GovOnlineEntry { peerKey: string | null; name: string; relation: string; status: 'active' | 'live' | 'offline'; lastSeen: string | null }
export interface GovCard { projectId: string; title: string; stage: string; stageLabel: string; daysLeft: number | null }
export type GovPerson = BoardIdentity & { mgmtRole?: string | null };

export class GovMessageRefused extends Error {
  constructor(message: string, readonly status: number, readonly errorClass: string) { super(message); this.name = 'GovMessageRefused'; }
}

const READ_MS = 10_000;
const TTL = 5 * 60_000;
const LEAD_TTL = 60_000;

function warn(event: string, err: unknown, context: Record<string, unknown> = {}): void {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure',
    error_class: (err as Error)?.name || 'UnknownError', context: { ...context, message: String((err as Error)?.message ?? '').slice(0, 200) } }));
}

async function select<T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> {
  const { sequelize } = await import('../../config/database');
  return withTimeout(sequelize.query(sql, { replacements, type: QueryTypes.SELECT }) as Promise<T[]>, READ_MS, 'database read');
}

/** Latest enrollment per email: the portal identity a DM uses. */
export async function enrollmentsFor(emails: string[]): Promise<Map<string, { id: string; cohortId: string | null }>> {
  const out = new Map<string, { id: string; cohortId: string | null }>();
  const list = [...new Set(emails.map((e) => e.toLowerCase()))];
  if (!list.length) return out;
  const rows = await select<{ email: string; id: string; cohortId: string | null }>(`SELECT DISTINCT ON (lower(email)) lower(email) AS "email",
    id::text AS "id", cohort_id::text AS "cohortId" FROM enrollments WHERE lower(email) IN (:emails) ORDER BY lower(email), created_at DESC`, { emails: list });
  for (const r of rows) out.set(r.email, { id: r.id, cohortId: r.cohortId });
  return out;
}

/** Who holds the gov_proposals management role (Sharath), lower-case emails. Staff rows only, like boardIdentity.staffGrant. */
export async function govLeadEmails(): Promise<Set<string>> {
  const rows = await select<{ email: string }>(`SELECT DISTINCT lower(e.email) AS "email" FROM community_members cm
    JOIN enrollments e ON e.id = cm.enrollment_id WHERE cm.role = 'staff' AND cm.mgmt_role = :role`, { role: GOV_PROPOSALS_ROLE });
  return new Set(rows.map((r) => r.email));
}

export interface GovOnlineDeps {
  presence: Pick<PresenceStore, 'recent'>;
  resolve: (email: string) => Promise<GovPerson>;
  leads: () => Promise<Set<string>>;
  enrollments: typeof enrollmentsFor;
  openDm: (me: string, other: string, cohortId: string | null) => Promise<{ roomId: string }>;
  deciders: () => string[];
}

let leadCache: { at: number; set: Set<string> } | null = null;
const idCache = new Map<string, { at: number; who: GovPerson }>();
export function __resetGovOnlineForTests(): void { leadCache = null; idCache.clear(); }

const liveDeps: GovOnlineDeps = {
  presence: sqlPresenceStore,
  resolve: resolveBoardIdentity,
  async leads() {
    if (!leadCache || Date.now() - leadCache.at > LEAD_TTL) leadCache = { at: Date.now(), set: await govLeadEmails() };
    return leadCache.set;
  },
  enrollments: enrollmentsFor,
  async openDm(me, other, cohortId) { return (await import('../communityRooms/dmService')).openDm(me, other, cohortId); },
  deciders: () => govDeciders(),
};

/** The person as the rule reads them: the identity, plus the gov_proposals role when the roster says they hold it. */
export function asOnlinePerson(who: GovPerson, leads: Set<string>): OnlinePerson & GovPerson {
  const mgmtRole = who.mgmtRole ?? (leads.has(who.email.toLowerCase()) ? GOV_PROPOSALS_ROLE : null);
  return { ...who, mgmtRole };
}

async function identity(email: string, now: number, deps: GovOnlineDeps): Promise<GovPerson | null> {
  const hit = idCache.get(email);
  if (hit && now - hit.at < TTL) return hit.who;
  try {
    const who = await deps.resolve(email);
    if (idCache.size > 500) idCache.clear();
    idCache.set(email, { at: now, who });
    return who;
  } catch (err) { warn('gov_online_identity_failed', err); return null; }
}

const RELATION: Record<Exclude<GovRole, null>, string> = { decider: 'Decides the gov bids', lead: 'Gov proposals lead', intern: 'Gov intern' };
const CENTRAL = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "Dec 8, 9:40 AM CT". */
export const centralTime = (d: Date): string => `${CENTRAL.format(d)} CT`;

/** The gov people this viewer may see, online first. emailByPeer stays server-side: it is the gate for opening a thread. */
export async function govOnlineFor(viewer: GovPerson, deps: GovOnlineDeps = liveDeps, now = Date.now()):
  Promise<{ people: GovOnlineEntry[]; emailByPeer: Map<string, string> }> {
  const emailByPeer = new Map<string, string>();
  const leads = await deps.leads();
  const deciders = deps.deciders();
  const me = asOnlinePerson(viewer, leads);
  if (!govRoleOf(me, deciders)) return { people: [], emailByPeer }; // not on the gov team (Kes, everyone else): nobody, by this rule
  const audience = makeGovAudience(deciders);
  const seen = new Set<string>();
  const people: Array<GovOnlineEntry & { email: string }> = [];
  for (const r of await deps.presence.recent()) {
    const email = r.email.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    const who = await identity(email, now, deps);
    if (!who) continue;
    const p = asOnlinePerson(who, leads);
    if (!audience(me, p)) continue;
    const status = statusOf(r, now);
    people.push({ email, peerKey: null, name: who.name, relation: RELATION[govRoleOf(p, deciders)!], status, lastSeen: status === 'offline' ? centralTime(r.seen) : null });
  }
  const enr = await deps.enrollments(people.map((p) => p.email));
  for (const p of people) { const e = enr.get(p.email); if (e) { p.peerKey = e.id; emailByPeer.set(e.id, p.email); } }
  const rank = { active: 0, live: 1, offline: 2 } as const;
  people.sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name));
  return { people: people.map(({ email: _e, ...p }) => p), emailByPeer };
}

/**
 * Opens (or finds) the DM with someone in the viewer's gov list. 403 when the peer is not in it. A cross-cohort thread to
 * Sharath or Ali is opened from THEIR side (staff reach every cohort in dmService); the room is the same sorted-pair room.
 */
export async function openGovConversation(viewer: GovPerson, peerKey: string, deps: GovOnlineDeps = liveDeps, now = Date.now()): Promise<{ roomId: string }> {
  const peerEmail = (await govOnlineFor(viewer, deps, now)).emailByPeer.get(peerKey);
  if (!peerEmail) throw new GovMessageRefused('You can message only the people in your gov Online now list.', 403, 'NotInYourGovList');
  const mine = viewer.email.toLowerCase();
  const enr = await deps.enrollments([mine, peerEmail]);
  const me = enr.get(mine);
  if (!me) throw new GovMessageRefused('Your email has no portal account to message from yet. Ask Ali to add you.', 409, 'NoPortalAccount');
  try {
    return await deps.openDm(me.id, peerKey, me.cohortId);
  } catch (err) {
    if ((err as Error)?.name !== 'DmError') throw err;
    const peer = await identity(peerEmail, now, deps);
    const role = peer ? govRoleOf(asOnlinePerson(peer, await deps.leads()), deps.deciders()) : null;
    if (role !== 'lead' && role !== 'decider') throw err;
    return deps.openDm(peerKey, me.id, enr.get(peerEmail)?.cohortId ?? null);
  }
}

/** The live stage of one contract, for a [govc:<id>] card. Null when the reader's board does not show that contract. */
export async function govCard(viewer: BoardIdentity, projectId: string, list?: typeof govContractsFor): Promise<GovCard | null> {
  // Lazy: boardGovService loads the gov models, which the people list never needs.
  const read = list ?? (await import('./boardGovService')).govContractsFor;
  const line: GovContractLine | undefined = (await read(viewer)).contracts.find((c) => c.deliveryProjectId === projectId);
  if (!line) return null;
  const { buildGovBrief } = await import('./boardGovBrief');
  const stageLabel = buildGovBrief({ line, allNeeds: [], visibleNeeds: [], isPricing: () => false, readiness: null, stories: null, ticketUrl: null }).stageLabel;
  return { projectId, title: line.title, stage: line.stage, stageLabel, daysLeft: line.daysLeft };
}
