/**
 * Zendesk, read live (AO10.3, M4 D2). READ ONLY BY CONSTRUCTION: the client (zendeskClient.ts) can only send GET.
 * Zendesk is the system of record for SUPPORT TICKETS only, so it states no status fact (no academic, contract, money,
 * placement or lead status lives there); what it adds is history (a person's tickets) and the open-ticket list.
 *
 *   findPerson   email exactly (Zendesk's user search is broad, so only an exact email match is accepted) or the
 *                Zendesk user id. Phone is not used: Zendesk rarely holds one, and a guess would link the wrong person.
 *   history      the tickets that person requested, newest update first (25), each with its agent link
 *   openTickets  every ticket not yet solved, newest update first, with each requester's name (Support screen)
 *
 * A record without an id or a valid time is a ContractViolation, never a silently dropped ticket.
 */
import { ticketUrl, zendeskConfig, zendeskGet, zendeskGetOne, type ZendeskConfig } from './zendeskClient';
import { SourceError, type PersonQuery, type SourceAdapter, type SourceEvent, type SourcePersonRef } from './sourceTypes';

interface ZUser { id?: unknown; name?: unknown; email?: unknown; phone?: unknown }
interface ZTicket { id?: unknown; subject?: unknown; status?: unknown; updated_at?: unknown; created_at?: unknown; requester_id?: unknown; result_type?: unknown }

/** requester_email is for matching the requester to a student server side (support/requesterMatch.ts); the Support
 *  screen never receives it (supportOverview.zendeskBlock lists the fields it sends). */
export interface ZendeskOpenTicket { id: number; subject: string; status: string; updated_at: string; requester_id: string; requester: string; requester_email: string | null; url: string }
export interface ZendeskOpenTickets { total: number; tickets: ZendeskOpenTicket[] }
export interface ZendeskAdapter extends SourceAdapter { openTickets(limit?: number): Promise<ZendeskOpenTickets> }

const HISTORY_PAGE = 25;
const OPEN_PAGE = 25;
const bad = (what: string) => new SourceError('ContractViolation', `Zendesk ${what}`, 'zendesk');
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function toRef(u: ZUser): SourcePersonRef {
  if (!isId(u.id)) throw bad('user without an id');
  return { system: 'zendesk', system_id: String(u.id), email: str(u.email) || null, phone: str(u.phone) || null, display_name: str(u.name) };
}
function list<T>(body: unknown, key: string): T[] {
  const v = (body as Record<string, unknown> | null)?.[key];
  if (!Array.isArray(v)) throw bad(`response has no ${key} array`);
  return v as T[];
}
function ticket(t: ZTicket): Omit<ZendeskOpenTicket, 'requester' | 'requester_email' | 'url'> {
  if (!isId(t.id)) throw bad('ticket without an id');
  const at = isTime(t.updated_at) ? t.updated_at : isTime(t.created_at) ? t.created_at : null;
  if (!at) throw bad(`ticket ${t.id} without a valid time`);
  return { id: t.id, subject: str(t.subject).trim() || '(no subject)', status: str(t.status) || 'unknown', updated_at: new Date(at).toISOString(), requester_id: isId(t.requester_id) ? String(t.requester_id) : '' };
}

export function makeZendeskAdapter(cfg: ZendeskConfig, fetchImpl: typeof fetch = fetch): ZendeskAdapter {
  const get = <T>(p: string) => zendeskGet<T>(cfg, p, fetchImpl);
  async function find(q: PersonQuery): Promise<ZUser[]> {
    if ('phone' in q) return [];
    if ('systemId' in q) {
      if (!/^\d{1,20}$/.test(q.systemId)) return [];
      const body = await zendeskGetOne<{ user?: ZUser }>(cfg, `/api/v2/users/${q.systemId}.json`, fetchImpl);
      return body?.user ? [body.user] : [];
    }
    const want = q.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(want)) return [];
    const users = list<ZUser>(await get(`/api/v2/users/search.json?query=${encodeURIComponent(want)}`), 'users');
    return users.filter((u) => str(u.email).toLowerCase() === want);
  }
  return {
    id: 'zendesk', name: 'Zendesk', recordFor: 'Support tickets', connection: 'live',
    async health() {
      const me = (await get<{ user?: ZUser }>('/api/v2/users/me.json'))?.user;
      // Zendesk answers an unauthenticated /me with an anonymous user (no id) instead of a 401.
      if (!me || !isId(me.id)) throw new SourceError('AuthError', 'Zendesk did not accept the token (anonymous user)', 'zendesk');
      return { status: 'ok', error_class: null };
    },
    async lastSyncedAt() { return new Date(); },
    async findPerson(q) { return (await find(q)).map(toRef); },
    async statusFacts() { return []; },
    async history(id): Promise<SourceEvent[]> {
      if (!/^\d{1,20}$/.test(id)) return [];
      const body = await zendeskGetOne(cfg, `/api/v2/users/${id}/tickets/requested.json?sort_by=updated_at&sort_order=desc&per_page=${HISTORY_PAGE}`, fetchImpl);
      if (body === null) return [];
      return list<ZTicket>(body, 'tickets').map(ticket).map((t) => ({ system: 'zendesk', at: t.updated_at, kind: 'ticket', summary: `Ticket #${t.id} (${t.status}): ${t.subject}`, ref: ticketUrl(cfg, t.id) }));
    },
    async openTickets(limit = OPEN_PAGE) {
      const q = encodeURIComponent('type:ticket status<solved');
      const body = await get<{ results?: unknown; count?: unknown }>(`/api/v2/search.json?query=${q}&sort_by=updated_at&sort_order=desc&per_page=${Math.min(Math.max(limit, 1), 100)}`);
      const rows = list<ZTicket>(body, 'results').filter((r) => r.result_type === undefined || r.result_type === 'ticket').map(ticket);
      if (typeof body.count !== 'number') throw bad('search response has no count');
      const ids = [...new Set(rows.map((r) => r.requester_id).filter(Boolean))];
      const people = new Map<string, { name: string; email: string | null }>();
      if (ids.length) {
        for (const u of list<ZUser>(await get(`/api/v2/users/show_many.json?ids=${ids.join(',')}`), 'users')) {
          if (isId(u.id)) people.set(String(u.id), { name: str(u.name) || str(u.email), email: str(u.email).trim().toLowerCase() || null });
        }
      }
      return { total: body.count, tickets: rows.map((r) => {
        const p = people.get(r.requester_id);
        return { ...r, requester: p?.name || 'A requester Zendesk did not name', requester_email: p?.email ?? null, url: ticketUrl(cfg, r.id) };
      }) };
    },
  };
}

/** The live adapter when the three variables are set; null means Zendesk stays a fixture (Not connected). */
const cfg = zendeskConfig();
export const zendeskLive: ZendeskAdapter | null = cfg ? makeZendeskAdapter(cfg) : null;
