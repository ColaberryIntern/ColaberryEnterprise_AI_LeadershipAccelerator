import { FLYER_PHOTO_RETENTION_DAYS, photosDueForPurge, purgeFlyerPhotos } from '../flyerPhotoRetention';
import { createFlyerJob, jobForToken, recordFlyerDrop } from '../flyerJobService';
import { fakeSource, memoryFlyerStore } from './memoryFlyerStore';

/** FJ1 photo retention: due 90 days after the job is marked paid, never before, never for an unpaid job. */
const NOW = new Date('2027-06-01T12:00:00.000Z');
const daysAgo = (d: number, extraMs = 0) => new Date(NOW.getTime() - d * 86_400_000 - extraMs).toISOString();
const row = (id: string, paid_at: string | null, photo_ref: string | null = `flyer/${'a'.repeat(32)}.jpg`) => ({ drop_id: id, photo_ref: photo_ref as string, paid_at });

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined)); });
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('photosDueForPurge', () => {
  it('keeps 90 days after paid: day 89 is kept, exactly day 90 and later are due', () => {
    expect(FLYER_PHOTO_RETENTION_DAYS).toBe(90);
    const rows = [row('d89', daysAgo(89)), row('d90', daysAgo(90)), row('d90+', daysAgo(90, 1)), row('d365', daysAgo(365)), row('d90-', daysAgo(90, -1))];
    expect(photosDueForPurge(rows, NOW).map((r) => r.drop_id)).toEqual(['d90', 'd90+', 'd365']);
  });

  it('never selects an unpaid job, a purged photo, or an unreadable date', () => {
    expect(photosDueForPurge([row('unpaid', null), row('purged', daysAgo(400), null), row('bad', 'not a date')], NOW)).toEqual([]);
    expect(photosDueForPurge([], NOW)).toEqual([]);
  });

  it('is pure: the same rows and clock give the same answer, and the input is not changed', () => {
    const rows = [row('a', daysAgo(100)), row('b', daysAgo(10))];
    const copy = JSON.parse(JSON.stringify(rows));
    expect(photosDueForPurge(rows, NOW)).toEqual(photosDueForPurge(rows, NOW));
    expect(rows).toEqual(copy);
  });
});

describe('purgeFlyerPhotos', () => {
  async function world() {
    const mem = memoryFlyerStore([fakeSource(1), fakeSource(2)]);
    const token = 'T'.repeat(43);
    const { job } = await createFlyerJob({ name: 'Job', source_ids: [fakeSource(1).id, fakeSource(2).id], pickup: { name: 'Sample Person', store: null, address: null, order_ref: null, notes: null } },
      null, { store: mem.store, mintToken: () => token, baseUrl: 'https://example.test' });
    const j = (await jobForToken(token, { store: mem.store }))!;
    const cards = await mem.store.cards(job.id);
    for (const [i, c] of cards.entries()) {
      await recordFlyerDrop(j, c.card_id, { kind: 'placed', lat: 32.9 + i * 0.01, lng: -96.8, accuracy_m: 8, place_type: 'library', photo_ref: `flyer/${String(i).repeat(32)}.jpg` }, 'cid', { store: mem.store });
    }
    return { mem, job };
  }

  it('deletes each due photo file, then clears its reference; a second run deletes nothing', async () => {
    const { mem, job } = await world();
    mem.setPaidAt(job.id, daysAgo(91));
    const removed: string[] = [];
    const deps = { store: mem.store, now: () => NOW, remove: async (ref: string) => { removed.push(ref); } };
    expect(await purgeFlyerPhotos(deps)).toEqual({ due: 2, purged: 2, failed: 0 });
    expect(removed.sort()).toEqual([`flyer/${'0'.repeat(32)}.jpg`, `flyer/${'1'.repeat(32)}.jpg`]);
    expect(mem.drops.every((d) => d.photo_ref === null && d.lat === null && d.lng === null && d.accuracy_m === null)).toBe(true);
    expect(await purgeFlyerPhotos(deps)).toEqual({ due: 0, purged: 0, failed: 0 });
    expect(removed).toHaveLength(2);
  });

  it('touches nothing for a job paid 30 days ago or never paid', async () => {
    const { mem, job } = await world();
    const remove = jest.fn();
    expect(await purgeFlyerPhotos({ store: mem.store, now: () => NOW, remove })).toEqual({ due: 0, purged: 0, failed: 0 });
    mem.setPaidAt(job.id, daysAgo(30));
    expect(await purgeFlyerPhotos({ store: mem.store, now: () => NOW, remove })).toEqual({ due: 0, purged: 0, failed: 0 });
    expect(remove).not.toHaveBeenCalled();
  });

  it('a file that cannot be deleted keeps its row (so the next run retries) and is logged with an error class', async () => {
    const { mem, job } = await world();
    mem.setPaidAt(job.id, daysAgo(120));
    let first = true;
    const remove = async () => { if (first) { first = false; throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } };
    expect(await purgeFlyerPhotos({ store: mem.store, now: () => NOW, remove })).toEqual({ due: 2, purged: 1, failed: 1 });
    expect(mem.drops.filter((d) => d.photo_ref !== null)).toHaveLength(1);
    expect(spies[2].mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/"error_class":"PhotoDeleteFailed"/);
    expect(await purgeFlyerPhotos({ store: mem.store, now: () => NOW, remove })).toEqual({ due: 1, purged: 1, failed: 0 });
  });
});
