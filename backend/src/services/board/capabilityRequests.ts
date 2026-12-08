import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * Tool and change requests that belong to a capability (AB4.1, CC-20261205-sch1; Ali 2026-12-08: "How do you handle when you
 * have multiple change requests and tools for one capability"; decision 5A: L3 tool requests go manager first, then Ali).
 *
 *   link       agent_request_capabilities, one row per request: which capability it was filed against. The request itself
 *              stays in agent_domain_change_requests, decided exactly as before (decision C: no second request system).
 *   held       a TOOL request filed against a capability of a domain a role covers waits for the manager's "Do I need this
 *              tool?" before it reaches Ali's queue. Either answer releases it to Ali, carrying the manager's word and note:
 *              Ali still makes the final call, so nothing is lost if a manager says no by mistake (assumption, logged).
 *   grouped    the role tab and the brief show each capability's requests under it.
 *
 * Idempotency: the link is INSERT ... ON CONFLICT DO NOTHING (filing twice links once); the manager's answer is a guarded
 * UPDATE (WHERE manager_verdict IS NULL), so a double click records one answer. A link is registered the moment the 201
 * leaves (pending), so the request's Basecamp ticket, opened right after filing, waits for it and lands in the right group.
 * Failure: a link that fails to write is logged; the request stands, unlinked, and is shown under "Not tied to a capability".
 */
export interface RequestLink {
  requestId: string; domainKey: string; capabilityKey: string;
  managerVerdict: 'approve' | 'decline' | null; managerNote: string; managerBy: string | null; managerAt: string | null;
}
export interface RequestLike { id: string; kind: string; status: string; domain_key: string }

type Query = (sql: string, replacements: Record<string, unknown>) => Promise<unknown[]>;
const defaultQuery: Query = async (sql, replacements) => (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as unknown[];

const COLS = `request_id::text AS "requestId", domain_key AS "domainKey", capability_key AS "capabilityKey", manager_verdict AS "managerVerdict",
  manager_note AS "managerNote", manager_by AS "managerBy", manager_at AS "managerAt"`;

const pending = new Map<string, Promise<void>>();

/** Links a just-filed request to its capability. Registered synchronously, so linkFor() of the same id waits for it. */
export function linkRequest(requestId: string, domainKey: string, capabilityKey: string, query: Query = defaultQuery): Promise<void> {
  const p = query(`INSERT INTO agent_request_capabilities (request_id, domain_key, capability_key) VALUES (:requestId, :domainKey, :capabilityKey)
    ON CONFLICT (request_id) DO NOTHING RETURNING request_id`, { requestId, domainKey, capabilityKey }).then(() => undefined);
  pending.set(requestId, p);
  const clear = (): void => { if (pending.get(requestId) === p) pending.delete(requestId); };
  p.then(clear, (err) => {
    clear();
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'request_capability_link_failed', outcome: 'failure',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { requestId, capabilityKey } }));
  });
  return p;
}

export async function linkFor(requestId: string, query: Query = defaultQuery): Promise<RequestLink | null> {
  await pending.get(requestId)?.catch(() => undefined);
  return ((await query(`SELECT ${COLS} FROM agent_request_capabilities WHERE request_id = :requestId`, { requestId })) as RequestLink[])[0] ?? null;
}

export async function linksFor(ids: readonly string[], query: Query = defaultQuery): Promise<Map<string, RequestLink>> {
  if (!ids.length) return new Map();
  const rows = (await query(`SELECT ${COLS} FROM agent_request_capabilities WHERE request_id IN (:ids)`, { ids })) as RequestLink[];
  return new Map(rows.map((r) => [r.requestId, r]));
}

/** Pure: does this request wait for its manager before Ali sees it? */
export function heldForManager(r: RequestLike, link: RequestLink | undefined | null, domainsWithoutRole: readonly string[]): boolean {
  return r.kind === 'tool' && r.status === 'submitted' && !!link && link.managerVerdict == null && !domainsWithoutRole.includes(r.domain_key);
}

/** The manager's answer. Guarded: a second answer changes nothing. Returns the row and whether it changed. */
export async function managerDecide(requestId: string, verdict: 'approve' | 'decline', note: string, by: string, query: Query = defaultQuery): Promise<{ row: RequestLink | null; changed: boolean }> {
  const rows = (await query(`UPDATE agent_request_capabilities SET manager_verdict = :verdict, manager_note = :note, manager_by = :by, manager_at = NOW()
    WHERE request_id = :requestId AND manager_verdict IS NULL RETURNING ${COLS}`, { requestId, verdict, note, by })) as RequestLink[];
  if (rows[0]) return { row: rows[0], changed: true };
  return { row: await linkFor(requestId, query), changed: false };
}

/** Pure: the manager's word as Ali's queue shows it. */
export function managerWord(link: RequestLink | undefined | null): string | null {
  if (!link || !link.managerVerdict) return null;
  const said = link.managerVerdict === 'approve' ? 'Manager: yes, needed' : 'Manager: not needed';
  return link.managerNote.trim() ? `${said} ("${link.managerNote.trim().slice(0, 200)}")` : said;
}

/** Pure: requests grouped under their capability key; unlinked ones under ''. */
export function groupByCapability<T extends { id: string }>(requests: readonly T[], links: ReadonlyMap<string, RequestLink>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of requests) {
    const k = links.get(r.id)?.capabilityKey ?? '';
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

/** The ids Ali's queue must not show yet. A failed read holds nothing back (logged): Ali seeing a request early is safe. */
export async function heldIds(rows: readonly RequestLike[], domainsWithoutRole: readonly string[], query: Query = defaultQuery): Promise<{ held: Set<string>; links: Map<string, RequestLink> }> {
  try {
    const links = await linksFor(rows.map((r) => String(r.id)), query);
    return { held: new Set(rows.filter((r) => heldForManager(r, links.get(String(r.id)), domainsWithoutRole)).map((r) => String(r.id))), links };
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'request_capability_held_failed', outcome: 'failure', error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
    return { held: new Set(), links: new Map() };
  }
}
