/**
 * Zendesk's open tickets for the Support screen (AO10.3, M4 D2). Never throws: Not connected, or a failure named by
 * its class, is what the screen shows; a ticket count is never invented. Goes through the Zendesk guard (timeout,
 * capped retry, breaker). Each requester is matched to a student ONLY through a confirmed identity link (AO3.3), so a
 * ticket is tied to a student by the same rule as every other system, never by a name.
 */
import AdmissionsOpsIdentityLink from '../../../models/AdmissionsOpsIdentityLink';
import { source } from '../sources/sourceRegistry';
import { zendeskLive, type ZendeskAdapter, type ZendeskOpenTicket } from '../sources/zendeskAdapter';

export type ZendeskTicketRow = ZendeskOpenTicket & { enterprise_ref: string | null };
export type ZendeskRead =
  | { state: 'not_connected' }
  | { state: 'down'; reason: string }
  | { state: 'connected'; pulled_at: string; total: number; tickets: ZendeskTicketRow[] };

/** requester id -> enterprise ref, from confirmed links only. */
export async function linkedRequesters(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await AdmissionsOpsIdentityLink.findAll({ where: { system: 'zendesk', status: 'linked', system_id: ids }, attributes: ['system_id', 'enterprise_ref'] });
  return new Map(rows.map((r) => [r.system_id, r.enterprise_ref]));
}

export async function readZendeskOpen(now: Date, adapter: ZendeskAdapter | null = zendeskLive, links = linkedRequesters): Promise<ZendeskRead> {
  if (!adapter) return { state: 'not_connected' };
  try {
    const r = await source('zendesk').guard.call('openTickets', () => adapter.openTickets());
    const refs = await links([...new Set(r.tickets.map((t) => t.requester_id).filter(Boolean))]);
    return { state: 'connected', pulled_at: now.toISOString(), total: r.total, tickets: r.tickets.map((t) => ({ ...t, enterprise_ref: refs.get(t.requester_id) ?? null })) };
  } catch (err) {
    const error_class = (err as { error_class?: string })?.error_class ?? 'UnexpectedError';
    console.warn(JSON.stringify({ timestamp: now.toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_zendesk_unread', outcome: 'failure', error_class }));
    return { state: 'down', reason: error_class === 'ContractViolation' ? `Zendesk answered with something that could not be used (${error_class})` : `Zendesk did not answer (${error_class})` };
  }
}
