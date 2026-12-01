// AO10.3 (M4 D2) Zendesk read-only adapter: configured only from its three variables, GET only, the token never in a
// URL, exact-email matching, a person's tickets as history with their agent link, open tickets with requester names,
// and every failure classified instead of an empty list. A fake Zendesk routes by URL.
import { zendeskConfig } from '../zendeskClient';
import { makeZendeskAdapter } from '../zendeskAdapter';
import AdmissionsOpsIdentityLink from '../../../../models/AdmissionsOpsIdentityLink';
import { linkedRequesters, readZendeskOpen } from '../../support/zendeskTickets';
import { zendeskBlock } from '../../support/supportOverview';

const CFG = { subdomain: 'acme', email: 'agent@example.test', token: 'placeholder' };
const json = (body: unknown, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response;
type Route = (url: string) => Response | undefined;
const calls: Array<{ url: string; method: string; auth: string }> = [];
const fake = (...routes: Route[]) => jest.fn(async (url: string, init: RequestInit) => {
  calls.push({ url, method: init.method ?? 'GET', auth: String((init.headers as Record<string, string>)?.Authorization ?? '') });
  for (const r of routes) { const hit = r(url); if (hit) return hit; }
  throw new Error(`unrouted ${url}`);
}) as unknown as typeof fetch;
const T = (id: number, over: Record<string, unknown> = {}) => ({ id, subject: `Subject ${id}`, status: 'open', updated_at: '2026-11-29T15:00:00Z', requester_id: 77, ...over });

beforeEach(() => { calls.length = 0; });

describe('AO10.3 configuration', () => {
  it('needs all three variables, well formed; a full host name is accepted; otherwise not connected (null)', () => {
    const env = { ZENDESK_SUBDOMAIN: ' Acme.zendesk.com ', ZENDESK_EMAIL: 'agent@example.test', ZENDESK_API_TOKEN: ' t ' };
    expect(zendeskConfig(env)).toEqual({ subdomain: 'acme', email: 'agent@example.test', token: 't' });
    expect(zendeskConfig({ ...env, ZENDESK_API_TOKEN: '' })).toBeNull();
    expect(zendeskConfig({ ...env, ZENDESK_EMAIL: 'nope' })).toBeNull();
    expect(zendeskConfig({ ...env, ZENDESK_SUBDOMAIN: 'evil.com/x?' })).toBeNull();
    expect(zendeskConfig({})).toBeNull();
  });
});

describe('AO10.3 the adapter reads, never writes', () => {
  it('health: an agent answers ok; an anonymous /me (no id) is an AuthError; 401 is an AuthError', async () => {
    expect(await makeZendeskAdapter(CFG, fake(() => json({ user: { id: 9, name: 'Agent' } }))).health()).toEqual({ status: 'ok', error_class: null });
    await expect(makeZendeskAdapter(CFG, fake(() => json({ user: { id: null } }))).health()).rejects.toMatchObject({ error_class: 'AuthError' });
    await expect(makeZendeskAdapter(CFG, fake(() => json({}, 401))).health()).rejects.toMatchObject({ error_class: 'AuthError' });
    expect(calls.every((c) => c.method === 'GET' && c.url.startsWith('https://acme.zendesk.com/api/v2/') && !c.url.includes(CFG.token))).toBe(true);
    expect(calls[0].auth).toBe(`Basic ${Buffer.from(`${CFG.email}/token:${CFG.token}`).toString('base64')}`);
  });

  it('findPerson: exact email only (the search is broad), by id, and never by phone', async () => {
    const z = makeZendeskAdapter(CFG, fake(
      (u) => (u.includes('/users/search.json') ? json({ users: [{ id: 77, name: 'Marcus Bell', email: 'Marcus.Bell@example.test' }, { id: 78, name: 'Marcus Bellamy', email: 'marcus.bellamy@example.test' }] }) : undefined),
      (u) => (u.endsWith('/users/77.json') ? json({ user: { id: 77, name: 'Marcus Bell', email: 'marcus.bell@example.test' } }) : undefined),
      (u) => (u.endsWith('/users/99.json') ? json({ error: 'RecordNotFound' }, 404) : undefined),
    ));
    expect(await z.findPerson({ email: 'marcus.bell@example.test' })).toEqual([{ system: 'zendesk', system_id: '77', email: 'Marcus.Bell@example.test', phone: null, display_name: 'Marcus Bell' }]);
    expect(await z.findPerson({ systemId: '77' })).toHaveLength(1);
    expect(await z.findPerson({ systemId: '99' })).toEqual([]);
    const before = calls.length;
    expect(await z.findPerson({ phone: '+15550100102' })).toEqual([]);
    expect(await z.findPerson({ systemId: '../admin' })).toEqual([]);
    expect(await z.findPerson({ email: 'not-an-email' })).toEqual([]);
    expect(calls.length).toBe(before);
    expect(await z.statusFacts('77')).toEqual([]);
  });

  it('history: the tickets the person requested, newest first as Zendesk sorts them, each with its agent link', async () => {
    const z = makeZendeskAdapter(CFG, fake((u) => (u.includes('/users/77/tickets/requested.json') ? json({ tickets: [T(5001), T(4990, { status: 'solved', updated_at: '2026-10-01T10:00:00Z', subject: '' })] }) : undefined)));
    expect(await z.history('77')).toEqual([
      { system: 'zendesk', at: '2026-11-29T15:00:00.000Z', kind: 'ticket', summary: 'Ticket #5001 (open): Subject 5001', ref: 'https://acme.zendesk.com/agent/tickets/5001' },
      { system: 'zendesk', at: '2026-10-01T10:00:00.000Z', kind: 'ticket', summary: 'Ticket #4990 (solved): (no subject)', ref: 'https://acme.zendesk.com/agent/tickets/4990' },
    ]);
    expect(calls[0].url).toContain('sort_by=updated_at&sort_order=desc&per_page=25');
  });

  it('history failures are classified, never an empty list: 5xx, 404 on a gone user is nothing, a bad shape or a ticket with no time', async () => {
    await expect(makeZendeskAdapter(CFG, fake(() => json({}, 503))).history('77')).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    await expect(makeZendeskAdapter(CFG, fake(() => json({}, 429))).history('77')).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    expect(await makeZendeskAdapter(CFG, fake(() => json({}, 404))).history('77')).toEqual([]);
    await expect(makeZendeskAdapter(CFG, fake(() => json({ nope: 1 }))).history('77')).rejects.toMatchObject({ error_class: 'ContractViolation' });
    await expect(makeZendeskAdapter(CFG, fake(() => json({ tickets: [T(1, { updated_at: 'x', created_at: undefined })] }))).history('77')).rejects.toMatchObject({ error_class: 'ContractViolation' });
    const hang = jest.fn(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }) as unknown as typeof fetch;
    await expect(makeZendeskAdapter(CFG, hang).history('77')).rejects.toMatchObject({ error_class: 'TimeoutError' });
  });

  it('openTickets: unsolved tickets with the total and each requester named; the same read twice is the same', async () => {
    const route = fake(
      (u) => (u.includes('/search.json') ? json({ results: [{ ...T(5001), result_type: 'ticket' }, { ...T(5002, { requester_id: 78 }), result_type: 'ticket' }, { ...T(5003, { requester_id: 79 }), result_type: 'ticket' }], count: 31 }) : undefined),
      (u) => (u.includes('/users/show_many.json') ? json({ users: [{ id: 77, name: 'Marcus Bell' }, { id: 78, name: '', email: 'x@example.test' }] }) : undefined),
    );
    const z = makeZendeskAdapter(CFG, route);
    const r = await z.openTickets();
    expect(r.total).toBe(31);
    expect(r.tickets.map((t) => [t.id, t.requester, t.url])).toEqual([[5001, 'Marcus Bell', 'https://acme.zendesk.com/agent/tickets/5001'], [5002, 'x@example.test', 'https://acme.zendesk.com/agent/tickets/5002'], [5003, 'A requester Zendesk did not name', 'https://acme.zendesk.com/agent/tickets/5003']]);
    expect(decodeURIComponent(calls[0].url)).toContain('query=type:ticket status<solved');
    expect(r.tickets.map((t) => t.requester_email)).toEqual([null, 'x@example.test', null]);
    expect(calls[1].url).toContain('ids=77,78,79');
    expect(await z.openTickets()).toEqual(r);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('a 404 on a list or search endpoint is an outage, never "nobody"', async () => {
    await expect(makeZendeskAdapter(CFG, fake(() => json({}, 404))).openTickets()).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    await expect(makeZendeskAdapter(CFG, fake(() => json({}, 404))).findPerson({ email: 'a@example.test' })).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
  });

  it('openTickets: no count is a ContractViolation; no tickets means no user lookup', async () => {
    await expect(makeZendeskAdapter(CFG, fake(() => json({ results: [] }))).openTickets()).rejects.toMatchObject({ error_class: 'ContractViolation' });
    expect(await makeZendeskAdapter(CFG, fake((u) => (u.includes('/search.json') ? json({ results: [], count: 0 }) : undefined))).openTickets()).toEqual({ total: 0, tickets: [] });
  });
});

describe('AO10.3 the Support read never throws', () => {
  const NOW = new Date('2026-11-29T18:00:00.000Z');
  it('not configured is not connected without calling anything', async () => {
    expect(await readZendeskOpen(NOW, null)).toEqual({ state: 'not_connected' });
  });
  it('connected: each requester is a student only through a confirmed link', async () => {
    const z = makeZendeskAdapter(CFG, fake(
      (u) => (u.includes('/search.json') ? json({ results: [T(5001), T(5002, { requester_id: 78 })], count: 2 }) : undefined),
      (u) => (u.includes('/users/show_many.json') ? json({ users: [{ id: 77, name: 'Marcus Bell', email: 'marcus@example.test' }, { id: 78, name: 'Other', email: 'Other@Example.test' }] }) : undefined),
    ));
    const links = jest.fn(async (ids: string[]) => new Map(ids.filter((i) => i === '77').map((i) => [i, 'e-1'] as [string, string])));
    const match = jest.fn(async () => undefined);
    const r = await readZendeskOpen(NOW, z, links, match);
    expect(links).toHaveBeenCalledWith(['77', '78']);
    expect(r).toMatchObject({ state: 'connected', pulled_at: NOW.toISOString(), total: 2 });
    expect(r.state === 'connected' && r.tickets.map((t) => t.enterprise_ref)).toEqual(['e-1', null]);
    // AO10.3c: only the UNLINKED requester goes to the matcher, with its email; the screen never receives an email.
    expect(match).toHaveBeenCalledWith([{ requester_id: '78', email: 'other@example.test' }]);
    expect(JSON.stringify(zendeskBlock(r, 'needs'))).not.toContain('@example.test');
  });
  it('AO10.3c: every requester already linked means no matcher run; a matcher that rejects never breaks the read', async () => {
    const z = makeZendeskAdapter(CFG, fake(
      (u) => (u.includes('/search.json') ? json({ results: [T(5001)], count: 1 }) : undefined),
      (u) => (u.includes('/users/show_many.json') ? json({ users: [{ id: 77, name: 'Marcus Bell', email: 'm@example.test' }] }) : undefined),
    ));
    const match = jest.fn(async () => undefined);
    await readZendeskOpen(NOW, z, async () => new Map([['77', 'e-1']]), match);
    expect(match).not.toHaveBeenCalled();
    const r = await readZendeskOpen(NOW, z, async () => new Map(), jest.fn(async () => { throw new Error('boom'); }));
    expect(r).toMatchObject({ state: 'connected', total: 1 });
  });
  it('linkedRequesters reads only CONFIRMED Zendesk links; no ids means no query', async () => {
    const spy = jest.spyOn(AdmissionsOpsIdentityLink, 'findAll').mockResolvedValue([{ system_id: '77', enterprise_ref: 'e-1' }] as never);
    expect(await linkedRequesters(['77', '78'])).toEqual(new Map([['77', 'e-1']]));
    expect((spy.mock.calls[0][0] as { where: unknown }).where).toEqual({ system: 'zendesk', status: 'linked', system_id: ['77', '78'] });
    spy.mockClear();
    expect(await linkedRequesters([])).toEqual(new Map());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('down: the failure is named by its class and logged, never a count', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await readZendeskOpen(NOW, makeZendeskAdapter(CFG, fake(() => json({}, 401))))).toEqual({ state: 'down', reason: 'Zendesk did not answer (AuthError)' });
    expect(await readZendeskOpen(NOW, makeZendeskAdapter(CFG, fake(() => json({ weird: true }))))).toEqual({ state: 'down', reason: 'Zendesk answered with something that could not be used (ContractViolation)' });
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'admissions_ops_zendesk_unread', error_class: 'AuthError' });
    expect(warn.mock.calls.map((c) => String(c[0])).join('')).not.toContain(CFG.token);
    warn.mockRestore();
  });
});
