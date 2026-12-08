/**
 * GHL, read live (AO3.2, M0 Q4 default; account and stage in AO10.1). READ ONLY BY CONSTRUCTION: the client
 * (ghlClient.ts) can only send GET, and reads the School of Data Analytics sub-account, where admissions lives.
 *
 * Why not ghlService.findContactByEmail: it swallows every error and returns null, so an outage would look exactly
 * like "no such person" and health could never say down. It keeps ghlService's exact-match rule: GHL's query is
 * fuzzy, so a contact is accepted only if its email (or the last ten digits of its phone) matches what was asked.
 *
 * The lead fact (AO10.1, M4 D6): the contact's latest opportunity as "<Pipeline>: <Stage>", with "(won)", "(lost)" or
 * "(abandoned)" when it is closed, as of its last status change. A contact with no opportunity says so. If the stage
 * read fails the contact is still stated ("In GHL") and the detail names the failure: never a guessed stage.
 */
import { ghlGet, ghlGetOne } from './ghlClient';
import { toE164 } from '../../ghl/ghlContactsApi';
import { readOpportunityStage, type GhlOpportunity } from './ghlPipelines';
import { SourceError, type PersonQuery, type SourceAdapter, type SourcePersonRef, type StatusFact } from './sourceTypes';

interface Contact { id: string; email?: string; phone?: string; firstName?: string; lastName?: string; tags?: string[] }

function contacts(body: unknown): Contact[] {
  const list = (body as { contacts?: unknown })?.contacts;
  if (!Array.isArray(list)) throw new SourceError('ContractViolation', 'GHL contacts response has no contacts array', 'ghl');
  return list as Contact[];
}
const toRef = (c: Contact): SourcePersonRef => ({ system: 'ghl', system_id: c.id, email: c.email ?? null, phone: c.phone ?? null,
  display_name: [c.firstName, c.lastName].filter(Boolean).join(' ') });

/** The lead fact from the contact and its opportunities (pure; tested without GHL). */
export function leadFact(c: Contact, opps: GhlOpportunity[] | { unread: string }, readAt: string): StatusFact {
  const tags = c.tags?.length ? `Tags: ${c.tags.slice(0, 8).join(', ')}` : null;
  const join = (...p: Array<string | null>) => p.filter(Boolean).join('. ') || null;
  if (!Array.isArray(opps)) return { system: 'ghl', kind: 'lead', value: 'In GHL', detail: join(`Stage not read: ${opps.unread}`, tags), as_of: readAt };
  if (!opps.length) return { system: 'ghl', kind: 'lead', value: 'In GHL, no opportunity', detail: tags, as_of: readAt };
  const [o, ...rest] = opps;
  const closed = o.status !== 'open' ? ` (${o.status})` : '';
  const others = rest.length ? `Also in ${rest.length} other ${rest.length === 1 ? 'opportunity' : 'opportunities'}: ${rest.slice(0, 3).map((r) => `${r.pipeline}: ${r.stage}`).join('; ')}` : null;
  return { system: 'ghl', kind: 'lead', value: `${o.pipeline}: ${o.stage}${closed}`, detail: join(others, tags), as_of: o.changed_at ?? readAt };
}

export function makeGhlAdapter(fetchImpl: typeof fetch = fetch): SourceAdapter {
  async function find(q: PersonQuery): Promise<Contact[]> {
    if ('systemId' in q) {
      if (!/^[A-Za-z0-9]{6,64}$/.test(q.systemId)) return [];
      const body = await ghlGetOne<{ contact?: Contact }>(`/contacts/${encodeURIComponent(q.systemId)}`, fetchImpl);
      return body?.contact ? [body.contact] : [];
    }
    const want = 'email' in q ? q.email.trim().toLowerCase() : q.phone.replace(/\D/g, '').slice(-10);
    if ('email' in q ? !want.includes('@') : want.length < 10) return [];
    /**
     * v2's lookup takes exactly ONE of email or phone and rejects both-or-neither with a 400,
     * so the two cases build different query strings rather than sharing a free-text `query`.
     * It is documented as an exact match, and the local re-verification below is kept anyway:
     * it costs one string compare and it is the control that catches the endpoint not behaving
     * as documented.
     */
    const param = 'email' in q
      ? `email=${encodeURIComponent(q.email.trim())}`
      : `phone=${encodeURIComponent(toE164(q.phone) ?? q.phone)}`;
    const list = contacts(await ghlGet<unknown>(
      (loc) => `/contacts/lookup?locationId=${encodeURIComponent(loc)}&${param}&limit=20`,
      fetchImpl,
    ));
    return list.filter((c) => ('email' in q
      ? (c.email ?? '').toLowerCase() === want
      : (c.phone ?? '').replace(/\D/g, '').slice(-10) === want));
  }
  return {
    id: 'ghl', name: 'GHL', recordFor: 'Lead and opportunity status', connection: 'live',
    /**
     * Health probes the surface this adapter actually uses.
     *
     * v2 has no "list contacts" call that needs no criteria, and its lookup rejects a request
     * with neither email nor phone. So the probe looks up an address that can never exist:
     * `.invalid` is reserved by RFC 2606. A healthy account answers 200 with an empty
     * `contacts` array, which proves the token, the location AND the response envelope in one
     * request without reading anybody's record.
     */
    async health() {
      contacts(await ghlGet<unknown>(
        (loc) => `/contacts/lookup?locationId=${encodeURIComponent(loc)}`
          + '&email=health-probe%40colaberry-control.invalid&limit=20',
        fetchImpl,
      ));
      return { status: 'ok', error_class: null };
    },
    async lastSyncedAt() { return new Date(); },
    async findPerson(q) { return (await find(q)).map(toRef); },
    async statusFacts(id): Promise<StatusFact[]> {
      const [c] = await find({ systemId: id });
      if (!c) return [];
      const readAt = new Date().toISOString();
      let opps: GhlOpportunity[] | { unread: string };
      // v2 filters opportunities by contact id, so the email is no longer needed to find them
      // and a contact with no email in GHL can now have its stage read like anyone else.
      try { opps = await readOpportunityStage(c.id, fetchImpl); }
      catch (err) {
        if (!(err instanceof SourceError)) throw err;
        console.warn(JSON.stringify({ timestamp: readAt, level: 'warn', service: 'backend', event: 'admissions_ops_ghl_stage_unread', outcome: 'failure', error_class: err.error_class }));
        opps = { unread: err.error_class === 'ContractViolation' ? `GHL answered with something that could not be used (${err.error_class})` : `GHL did not answer (${err.error_class})` };
      }
      return [leadFact(c, opps, readAt)];
    },
    async history() { return []; }, // conversation history arrives with Communications (Release 3)
  };
}

export const ghlAdapter = makeGhlAdapter();
