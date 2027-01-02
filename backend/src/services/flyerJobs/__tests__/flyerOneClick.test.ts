import { OneClickBody } from '../../../schemas/flyerJobSchemas';
import { TOWNS, PRINT_STORES } from '../dallasPlaces';
import { PLACE_TYPES, insideBox } from '../flyerDropRules';
import { boardNames, createOneClickJob, jobTag } from '../flyerOneClick';
import { FLYERS_PER_PAGE, cornerLabel, flyerPrintHtml, withSpares } from '../flyerPrint';
import { RETRY_MS, alertMessage, alertWhenResolved } from '../flyerReadyAlert';
import { nearbyStores } from '../printStores';
import { memoryFlyerStore, type MemorySource } from './memoryFlyerStore';

/** FJ2 rules without a database: the one-click job, the print file, nearby shops and the finished alert. */
const RID = 'ab12cd34-0000-4000-8000-000000000001';
const INPUT = OneClickBody.parse({ request_id: RID, town: 'Plano', mix: [{ place_type: 'auto_parts', count: 2 }, { place_type: 'library', count: 1 }], budget_cents: 7500, pickup_name: '' });

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined)); });
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

function world(failAt = 0) {
  const sources: MemorySource[] = [];
  const minted: unknown[] = [];
  let calls = 0;
  const mintSource = async (raw: unknown, admin: string | null) => {
    calls += 1;
    if (calls === failAt) throw new Error('database went away');
    const { name, area } = raw as { name: string; area: string };
    const old = sources.find((s) => s.name === name);
    if (old) return { source: old };
    minted.push({ raw, admin });
    const n = sources.length + 1;
    const source = { id: `0f1e0000-0000-4000-8000-${String(n).padStart(12, '0')}`, slug: name.toLowerCase(), name, code: `c${n}`, area };
    sources.push(source);
    return { source };
  };
  const { store } = memoryFlyerStore(sources);
  return { store, sources, minted, deps: { store, mintSource, baseUrl: 'https://example.test' } };
}

describe('createOneClickJob', () => {
  it('names each board by job tag, number, place and town', () => {
    expect(boardNames(INPUT).map((b) => b.name)).toEqual(['Flyer JAB12CD-01 - Auto parts store - Plano', 'Flyer JAB12CD-02 - Auto parts store - Plano', 'Flyer JAB12CD-03 - Library - Plano']);
  });
  it('mints ownerless walk sources with no end date and answers with the link', async () => {
    const w = world();
    const out = await createOneClickJob(INPUT, 'admin-1', w.deps);
    expect(out).toMatchObject({ cards: 3, link: expect.stringMatching(/^https:\/\/example\.test\/flyer\//), job: { name: 'Plano, 3 boards (JAB12CD)', area: 'Plano', budget_cents: 7500 } });
    expect(w.minted).toHaveLength(3);
    expect(w.minted[0]).toMatchObject({ admin: null, raw: { kind: 'walk', city: 'Plano', area: 'Auto parts store' } });
    expect(JSON.stringify(w.minted)).not.toContain('ends_on');
  });
  it('a repeat returns the first job; two at once still make one', async () => {
    const w = world();
    const [a, b] = await Promise.all([createOneClickJob(INPUT, null, w.deps), createOneClickJob(INPUT, null, w.deps)]);
    expect(a.job.id).toBe(b.job.id);
    const mint = jest.fn(w.deps.mintSource);
    expect(await createOneClickJob(INPUT, null, { ...w.deps, mintSource: mint })).toEqual({ job: expect.objectContaining({ id: a.job.id }), existing: true });
    expect(mint).not.toHaveBeenCalled(); // a repeat, even days later, makes no cards
    expect(await w.store.listJobs(10)).toHaveLength(1);
    expect(w.sources).toHaveLength(3);
  });
  it('a failure half way leaves no job, and the retry reuses the sources already made', async () => {
    const w = world(3);
    await expect(createOneClickJob(INPUT, null, w.deps)).rejects.toThrow('database went away');
    expect(await w.store.listJobs(10)).toEqual([]);
    expect(await createOneClickJob(INPUT, null, w.deps)).toMatchObject({ cards: 3 });
    expect(w.sources).toHaveLength(3);
  });
});

describe('OneClickBody', () => {
  const ok = { request_id: RID, town: 'Plano', mix: [{ place_type: 'library', count: 100 }], budget_cents: null };
  it('accepts the largest job', () => { expect(OneClickBody.safeParse(ok).success).toBe(true); });
  it.each([
    ['over 100 boards', { mix: [{ place_type: 'library', count: 60 }, { place_type: 'gym', count: 41 }] }],
    ['no boards', { mix: [] }], ['a zero count', { mix: [{ place_type: 'library', count: 0 }] }],
    ['the same place twice', { mix: [{ place_type: 'library', count: 1 }, { place_type: 'library', count: 1 }] }],
    ['an unknown town', { town: 'Austin' }], ['an unknown place', { mix: [{ place_type: 'bank', count: 1 }] }],
    ['a negative budget', { budget_cents: -1 }], ['a bad request id', { request_id: 'x' }],
  ])('refuses %s', (_l, patch) => { expect(OneClickBody.safeParse({ ...ok, ...patch }).success).toBe(false); });
});

describe('the print file', () => {
  const cards = (n: number) => Array.from({ length: n }, (_v, i) => ({ card_id: `${i}`, source_id: `${i}`, source_name: `Flyer JAB12CD-${i + 1} - Gym - Plano`, code: `code${i}`, position: i, stop: null }));
  it.each([[0, 0], [1, 4], [3, 4], [4, 8], [30, 40], [100, 136]])('%i cards print as %i flyers', (n, total) => {
    const all = withSpares(cards(n));
    expect(all).toHaveLength(total);
    expect(total % FLYERS_PER_PAGE).toBe(0);
    expect(new Set(all.map((c) => c.code)).size).toBe(n);
  });
  it('labels each flyer, escapes names, and puts four on a page', async () => {
    const list = cards(5);
    list[0].source_name = 'Flyer <b>x</b> - Gym';
    const html = await flyerPrintHtml(list, 'https://example.test');
    expect(html.match(/class="page"/g)).toHaveLength(2);
    expect(html).toContain('&#60;b&#62;x&#60;/b&#62;');
    expect(html).not.toContain('<b>x</b>');
    expect(cornerLabel({ source_name: 'Other', code: 'abc' })).toBe('abc');
  });
});

describe('nearby shops', () => {
  it('the three nearest of each chain, closest first; none without a known town', () => {
    const s = nearbyStores('Plano');
    expect(s.map((x) => x.chain)).toEqual(['fedex_office', 'fedex_office', 'fedex_office', 'ups_store', 'ups_store', 'ups_store']);
    expect(s[0].miles).toBeLessThanOrEqual(s[1].miles);
    expect(s[0].miles).toBeLessThan(10);
    expect(nearbyStores(null)).toEqual([]);
    expect(nearbyStores('Austin')).toEqual([]);
  });
  it('every town and store is inside the job area, and town names are unique', () => {
    expect(TOWNS.every(([, lat, lng]) => insideBox({ lat, lng }))).toBe(true);
    expect(PRINT_STORES.every(([, , lat, lng]) => insideBox({ lat, lng }))).toBe(true);
    expect(new Set(TOWNS.map((t) => t[0])).size).toBe(TOWNS.length);
    expect(PLACE_TYPES.map((p) => p[0])).toEqual(expect.arrayContaining(['auto_parts', 'shipping', 'coworking']));
  });
});

describe('the finished alert', () => {
  const job = { id: 'job-1', name: 'Plano <3>' } as never;
  const done = { verified: 3, skipped: 0, total: 3 };
  it('links to the job, escapes the name, and says nothing is paid automatically', () => {
    const m = alertMessage(job, done, 'https://example.test/');
    expect(m.subject).toBe('Ready for payment: Plano <3>');
    expect(m.html).toContain('href="https://example.test/admin/flyer-jobs?job=job-1"');
    expect(m.text).toContain('Nothing is paid automatically');
  });
  it('sends nothing while a card is open or the job has no cards', async () => {
    const send = jest.fn();
    await alertWhenResolved(job, { verified: 2, skipped: 0, total: 3 }, 'c', { send });
    await alertWhenResolved(job, { verified: 0, skipped: 0, total: 0 }, 'c', { send });
    expect(send).not.toHaveBeenCalled();
  });
  it('tries a failed send once more, then logs it and never throws', async () => {
    const flaky = jest.fn().mockResolvedValueOnce('failed').mockResolvedValueOnce('sent');
    await alertWhenResolved(job, done, 'c', { send: flaky, retryMs: 0 });
    expect(flaky).toHaveBeenCalledTimes(2);
    const dead = jest.fn().mockRejectedValue(new TypeError('no route'));
    await alertWhenResolved(job, done, 'c', { send: dead, retryMs: 0 });
    expect(dead).toHaveBeenCalledTimes(2);
    expect(spies[2].mock.calls.join('')).toContain('"error_class":"TypeError"');
    expect(RETRY_MS).toBeLessThanOrEqual(5000);
  });
  it('a send already made (skipped by the ledger) is not repeated', async () => {
    const send = jest.fn().mockResolvedValue('skipped');
    await alertWhenResolved(job, done, 'c', { send, retryMs: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('the tag is stable for a request', () => { expect(jobTag(RID)).toBe('JAB12CD'); });
});
