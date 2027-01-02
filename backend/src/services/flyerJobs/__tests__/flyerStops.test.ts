import { OneClickBody, StopsBody } from '../../../schemas/flyerJobSchemas';
import { createFlyerJob, adminJobView, jobForToken, taskerView } from '../flyerJobService';
import { boardNames } from '../flyerOneClick';
import { cornerLabel } from '../flyerPrint';
import { directionsUrl, repeatedAddress } from '../flyerStops';
import { fakeSource, memoryFlyerStore } from './memoryFlyerStore';

/** FJ4: planned stops without a database. Places and addresses are made up. */
const RID = 'ab12cd34-0000-4000-8000-000000000001';
const PICKUP = { name: null, store: null, address: null, order_ref: null, notes: null };
const A = { name: 'Sample Coffee', address: '100 Sample St, Plano, TX 75075' };
const B = { name: 'Example Library', address: '200 Example Ave, Plano, TX 75074' };
const destination = (url: string) => new URL(url).searchParams.get('destination');

describe('directionsUrl', () => {
  it.each([
    ['a full address is used as it is', A, 'Allen', 'Sample Coffee, 100 Sample St, Plano, TX 75075'],
    ['no town: the start town and state are added', { name: 'Gym', address: '5 Main St' }, 'Allen', 'Gym, 5 Main St, Allen, TX'],
    ['another town is kept, never replaced by the start town', { name: 'Gym', address: '5 Main St, Frisco' }, 'Plano', 'Gym, 5 Main St, Frisco, TX'],
    ['a suite is not a town', { name: 'Gym', address: '5 Main St, Suite 4' }, 'Plano', 'Gym, 5 Main St, Suite 4, Plano, TX'],
    ['no start town', { name: 'Gym', address: '5 Main St' }, null, 'Gym, 5 Main St, TX'],
    ['only an address: it is not repeated', { name: '5 Main St', address: '5 Main St, Plano' }, 'Plano', '5 Main St, Plano, TX'],
  ])('%s', (_l, stop, town, want) => { expect(destination(directionsUrl(stop, town))).toBe(want); });
  it('cannot be steered off Google Maps or given extra parameters by a pasted name', () => {
    const url = new URL(directionsUrl({ name: 'x&origin=evil#', address: 'javascript:alert(1)' }, null));
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/dir/');
    expect([...url.searchParams.keys()]).toEqual(['api', 'travelmode', 'destination']);
    expect(url.hash).toBe('');
  });
});

describe('the contract', () => {
  const ok = { request_id: RID, town: 'Plano', budget_cents: null };
  it('one click takes stops or a mix, never both or neither', () => {
    expect(OneClickBody.safeParse({ ...ok, stops: [A] }).success).toBe(true);
    expect(OneClickBody.safeParse({ ...ok, mix: [{ place_type: 'gym', count: 1 }] }).success).toBe(true);
    expect(OneClickBody.safeParse({ ...ok, stops: [A], mix: [{ place_type: 'gym', count: 1 }] }).success).toBe(false);
    expect(OneClickBody.safeParse(ok).success).toBe(false);
  });
  it.each([
    ['an empty name', [{ ...A, name: '  ' }]], ['an empty address', [{ ...A, address: '' }]],
    ['an over-long name', [{ ...A, name: 'x'.repeat(121) }]], ['an over-long address', [{ ...A, address: 'x'.repeat(301) }]],
    ['101 stops', Array.from({ length: 101 }, (_v, i) => ({ name: 'n', address: `${i} St` }))],
    ['the same address twice, written differently', [A, { name: 'Other', address: '100 SAMPLE ST  Plano TX 75075' }]],
  ])('refuses %s', (_l, stops) => { expect(StopsBody.safeParse({ stops }).success).toBe(false); });
  it('accepts 100 stops, the longest text, and an empty list (which clears the plan)', () => {
    expect(StopsBody.safeParse({ stops: Array.from({ length: 100 }, (_v, i) => ({ name: 'x'.repeat(120), address: `${i} ${'y'.repeat(290)}` })) }).success).toBe(true);
    expect(StopsBody.safeParse({ stops: [] }).success).toBe(true);
    expect(repeatedAddress([A, B])).toBeNull();
  });
});

it('a board is named after its stop, within the source name limit, and keeps its corner label', () => {
  const long = { name: 'L'.repeat(120), address: '1 St' };
  const names = boardNames({ request_id: RID, town: 'North Richland Hills', mix: [], stops: [A, long] }).map((b) => b.name);
  expect(names[0]).toBe('Flyer JAB12CD-01 - Sample Coffee - North Richland Hills');
  expect(names[1].length).toBeLessThanOrEqual(200);
  expect(cornerLabel({ source_name: names[0], code: 'c' })).toBe('JAB12CD-01');
});

describe('a job with stops', () => {
  const sources = () => [fakeSource(1), fakeSource(2), fakeSource(3)];
  const make = async (stops?: Array<typeof A>) => {
    const { store } = memoryFlyerStore(sources());
    const deps = { store, mintToken: () => 'T'.repeat(43), baseUrl: 'https://example.test' };
    const out = await createFlyerJob({ name: 'R', source_ids: sources().map((s) => s.id), pickup: PICKUP, stops }, null, deps);
    return { deps, out };
  };
  it('shows each stop in card order to the tasker, the admin and the sheet; cards past the list have none', async () => {
    const { deps, out } = await make([A, B]);
    expect(out.card_list.map((c) => c.stop)).toEqual([A, B, null]);
    const job = (await jobForToken('T'.repeat(43), deps))!;
    const phone = await taskerView(job, deps);
    expect(phone.cards.map((c) => c.stop?.name ?? null)).toEqual(['Sample Coffee', 'Example Library', null]);
    expect(phone.cards[0].stop?.directions_url).toBe(directionsUrl(A, null));
    expect((await adminJobView(job, deps)).cards.map((c) => c.stop?.address ?? null)).toEqual([A.address, B.address, null]);
  });
  it('a job without stops has none', async () => { expect((await make()).out.card_list.every((c) => c.stop === null)).toBe(true); });
  it('more stops than cards makes no job', async () => {
    const { store } = memoryFlyerStore([fakeSource(1)]);
    await expect(createFlyerJob({ name: 'R', source_ids: [fakeSource(1).id], pickup: PICKUP, stops: [A, B] }, null, { store })).rejects.toMatchObject({ errorClass: 'TooManyStops' });
    expect(await store.listJobs(5)).toEqual([]);
  });
});
