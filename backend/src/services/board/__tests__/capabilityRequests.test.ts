/** AB4.1 (CC-20261205-sch1): requests filed against a capability and the manager's tool step. The Basecamp group: capabilityBasecamp.test.ts. */
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
import { groupByCapability, heldForManager, heldIds, linkFor, linkRequest, managerDecide, managerWord, type RequestLink } from '../capabilityRequests';

/** A fake agent_request_capabilities table behind the same SQL the module sends. */
function fakeTable() {
  const rows = new Map<string, RequestLink>();
  const calls: string[] = [];
  const query = jest.fn(async (sql: string, r: Record<string, any>) => {
    calls.push(sql.trim().split(/\s+/)[0]);
    if (sql.startsWith('INSERT')) { if (!rows.has(r.requestId)) rows.set(r.requestId, { requestId: r.requestId, domainKey: r.domainKey, capabilityKey: r.capabilityKey, managerVerdict: null, managerNote: '', managerBy: null, managerAt: null }); return []; }
    if (sql.startsWith('UPDATE')) { const x = rows.get(r.requestId); if (!x || x.managerVerdict) return []; Object.assign(x, { managerVerdict: r.verdict, managerNote: r.note, managerBy: r.by, managerAt: 'now' }); return [x]; }
    if (sql.includes('IN (:ids)')) return (r.ids as string[]).map((id) => rows.get(id)).filter(Boolean);
    return rows.has(r.requestId) ? [rows.get(r.requestId)] : [];
  });
  return { rows, query, calls };
}
const R = (o: Partial<{ id: string; kind: string; status: string; domain_key: string }> = {}) => ({ id: 'r1', kind: 'tool', status: 'submitted', domain_key: 'marketing', ...o });

describe('linking a request to its capability', () => {
  it('filing twice links once', async () => {
    const t = fakeTable();
    await linkRequest('r1', 'marketing', 'marketing.funnel', t.query);
    await linkRequest('r1', 'marketing', 'marketing.other', t.query);
    expect(t.rows.get('r1')!.capabilityKey).toBe('marketing.funnel');
  });
  it('a read right after filing waits for the link (so the ticket lands in the capability group)', async () => {
    let release!: () => void;
    const t = fakeTable();
    const slow = jest.fn(async (sql: string, r: Record<string, any>) => { if (sql.startsWith('INSERT')) await new Promise<void>((ok) => { release = ok; }); return t.query(sql, r); });
    void linkRequest('r9', 'marketing', 'marketing.funnel', slow);
    const read = linkFor('r9', slow);
    release();
    expect((await read)!.capabilityKey).toBe('marketing.funnel');
  });
  it('a failed link is logged and the reader carries on with none', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = jest.fn(async (sql: string) => { if (sql.startsWith('INSERT')) throw new Error('db down'); return []; });
    await expect(linkRequest('r2', 'marketing', 'marketing.funnel', bad)).rejects.toThrow('db down');
    expect(await linkFor('r2', bad)).toBeNull();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('request_capability_link_failed'))).toBe(true);
    warn.mockRestore();
  });
});

describe("the manager's tool step (decision 5A)", () => {
  const link = (o: Partial<RequestLink> = {}): RequestLink => ({ requestId: 'r1', domainKey: 'marketing', capabilityKey: 'marketing.funnel', managerVerdict: null, managerNote: '', managerBy: null, managerAt: null, ...o });
  it('a tool request on a capability waits for the manager; a change request, an unlinked one, a decided one and a no-role domain do not', () => {
    expect(heldForManager(R(), link(), ['website'])).toBe(true);
    expect(heldForManager(R({ kind: 'change' }), link(), ['website'])).toBe(false);
    expect(heldForManager(R(), null, ['website'])).toBe(false);
    expect(heldForManager(R(), link({ managerVerdict: 'approve' }), ['website'])).toBe(false);
    expect(heldForManager(R({ domain_key: 'website' }), link({ domainKey: 'website' }), ['website'])).toBe(false);
    expect(heldForManager(R({ status: 'approved' }), link(), ['website'])).toBe(false);
  });
  it("an L3 tool request is in the manager's list before Ali's: held until the manager answers, then released", async () => {
    const t = fakeTable();
    await linkRequest('r1', 'marketing', 'marketing.funnel', t.query);
    expect([...(await heldIds([R()], ['website'], t.query)).held]).toEqual(['r1']);
    const first = await managerDecide('r1', 'approve', 'Yes, we need the CRM read.', 'sohail@colaberry.com', t.query);
    expect(first.changed).toBe(true);
    expect([...(await heldIds([R()], ['website'], t.query)).held]).toEqual([]);
  });
  it('a second answer changes nothing', async () => {
    const t = fakeTable();
    await linkRequest('r1', 'marketing', 'marketing.funnel', t.query);
    await managerDecide('r1', 'approve', '', 'a@x.com', t.query);
    const again = await managerDecide('r1', 'decline', 'no', 'b@x.com', t.query);
    expect(again).toMatchObject({ changed: false, row: { managerVerdict: 'approve', managerBy: 'a@x.com' } });
  });
  it("the manager's word travels to Ali's queue", () => {
    expect(managerWord(link({ managerVerdict: 'approve' }))).toBe('Manager: yes, needed');
    expect(managerWord(link({ managerVerdict: 'decline', managerNote: 'We already have one' }))).toBe('Manager: not needed ("We already have one")');
    expect(managerWord(link())).toBeNull();
  });
  it('a failed read holds nothing back from Ali', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = await heldIds([R()], [], jest.fn(async () => { throw new Error('down'); }));
    expect(out.held.size).toBe(0);
    warn.mockRestore();
  });
  it('three requests on one capability show under it', () => {
    const links = new Map([['a', link({ requestId: 'a' })], ['b', link({ requestId: 'b' })], ['c', link({ requestId: 'c' })], ['d', link({ requestId: 'd', capabilityKey: 'marketing.digest' })]]);
    const g = groupByCapability([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }], links);
    expect(g.get('marketing.funnel')!.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(g.get('marketing.digest')!.map((x) => x.id)).toEqual(['d']);
    expect(g.get('')!.map((x) => x.id)).toEqual(['e']);
  });
});
