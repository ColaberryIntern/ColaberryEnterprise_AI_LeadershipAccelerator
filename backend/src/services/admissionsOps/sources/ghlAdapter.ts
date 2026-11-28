/**
 * GHL, read live (AO3.2, M0 Q4 default). READ ONLY BY CONSTRUCTION: this file's client can only send GET.
 *
 * Why not ghlService.findContactByEmail: it swallows every error and returns null, so an outage would look exactly
 * like "no such person" and health could never say down. This client uses the same key setting (ghl_api_key) and
 * base URL, with a 10 s timeout, and classifies failures (401/403 AuthError, 429/5xx UpstreamUnavailable, a 2xx that is
 * not the expected JSON ContractViolation). It keeps ghlService's exact-match rule: GHL's query is fuzzy, so a contact
 * is accepted only if its email (or the last ten digits of its phone) matches what was asked.
 *
 * What GHL answers today: the contact and its tags. Opportunity stage needs the pipelines endpoint, which nothing in
 * this repo reads yet; until then the lead fact says "In GHL" with the tags, never a guessed stage.
 */
import { getSetting } from '../../settingsService';
import { SourceError, type PersonQuery, type SourceAdapter, type SourcePersonRef, type StatusFact } from './sourceTypes';

const GHL_BASE = 'https://rest.gohighlevel.com/v1';
interface Contact { id: string; email?: string; phone?: string; firstName?: string; lastName?: string; tags?: string[] }

/**
 * Two contracts, so nothing opts into "not found" by accident:
 *   ghlGet     any 404 is an OUTAGE (UpstreamUnavailable): a list or search endpoint that answers 404 has moved or
 *              gone (GHL v1 is deprecated), and treating it as "nobody" would hide it and keep health "ok";
 *   ghlGetOne  for a single-contact read only: 404 means that contact is gone or merged, so it returns null.
 */
export function ghlGet<T>(path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  return request<T>(path, fetchImpl, false) as Promise<T>;
}
export function ghlGetOne<T>(path: string, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  return request<T>(path, fetchImpl, true);
}

async function request<T>(path: string, fetchImpl: typeof fetch, notFoundIsNull: boolean): Promise<T | null> {
  const key = await getSetting('ghl_api_key');
  if (!key) throw new SourceError('NotConnected', 'GHL api key is not set', 'ghl');
  let res: Response;
  try {
    res = await fetchImpl(`${GHL_BASE}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
    throw new SourceError(timedOut ? 'TimeoutError' : 'UpstreamUnavailable', `GHL GET ${path.split('?')[0]} failed`, 'ghl');
  }
  if (res.status === 401 || res.status === 403) throw new SourceError('AuthError', `GHL refused the key (${res.status})`, 'ghl');
  if (res.status === 429 || res.status >= 500) throw new SourceError('UpstreamUnavailable', `GHL answered ${res.status}`, 'ghl');
  if (res.status === 404) {
    if (notFoundIsNull) return null;
    throw new SourceError('UpstreamUnavailable', `GHL ${path.split('?')[0]} answered 404 (endpoint missing)`, 'ghl');
  }
  if (!res.ok) throw new SourceError('ContractViolation', `GHL answered ${res.status}`, 'ghl');
  try { return (await res.json()) as T; } catch { throw new SourceError('ContractViolation', 'GHL returned a body that is not JSON', 'ghl'); }
}

function contacts(body: unknown): Contact[] {
  const list = (body as { contacts?: unknown })?.contacts;
  if (!Array.isArray(list)) throw new SourceError('ContractViolation', 'GHL contacts response has no contacts array', 'ghl');
  return list as Contact[];
}
const toRef = (c: Contact): SourcePersonRef => ({ system: 'ghl', system_id: c.id, email: c.email ?? null, phone: c.phone ?? null,
  display_name: [c.firstName, c.lastName].filter(Boolean).join(' ') });

export function makeGhlAdapter(fetchImpl: typeof fetch = fetch): SourceAdapter {
  const get = <T>(p: string) => ghlGet<T>(p, fetchImpl);
  async function find(q: PersonQuery): Promise<Contact[]> {
    if ('systemId' in q) {
      if (!/^[A-Za-z0-9]{6,64}$/.test(q.systemId)) return [];
      const body = await ghlGetOne<{ contact?: Contact }>(`/contacts/${encodeURIComponent(q.systemId)}`, fetchImpl);
      return body?.contact ? [body.contact] : [];
    }
    const want = 'email' in q ? q.email.trim().toLowerCase() : q.phone.replace(/\D/g, '').slice(-10);
    if ('email' in q ? !want.includes('@') : want.length < 10) return [];
    const list = contacts(await get(`/contacts/?query=${encodeURIComponent('email' in q ? q.email.trim() : q.phone)}&limit=5`));
    return list.filter((c) => ('email' in q
      ? (c.email ?? '').toLowerCase() === want
      : (c.phone ?? '').replace(/\D/g, '').slice(-10) === want));
  }
  return {
    id: 'ghl', name: 'GHL', recordFor: 'Lead and opportunity status', connection: 'live',
    async health() { contacts(await get('/contacts/?limit=1')); return { status: 'ok', error_class: null }; },
    async lastSyncedAt() { return new Date(); },
    async findPerson(q) { return (await find(q)).map(toRef); },
    async statusFacts(id): Promise<StatusFact[]> {
      const [c] = await find({ systemId: id });
      if (!c) return [];
      return [{ system: 'ghl', kind: 'lead', value: 'In GHL', detail: c.tags?.length ? `Tags: ${c.tags.slice(0, 8).join(', ')}` : null, as_of: new Date().toISOString() }];
    },
    async history() { return []; }, // conversation history arrives with Communications (Release 3)
  };
}

export const ghlAdapter = makeGhlAdapter();
