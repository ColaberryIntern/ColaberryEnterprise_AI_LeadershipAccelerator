import { CARD_PACKS_TIMEOUT_MS, MAX_CARD_PACKS, cardPackOptionsFrom, readCardPackOptions } from '../packCardOptions';
import type { SolutionPackRow } from '../packSchema';
import type { PackStore } from '../packStore';
import { draftPack, livePack, memoryPackStore } from './memoryPackWorld';

/** SP2.1: the live Solution Packs the card offers as gold-star options. Synthetic packs from the example fixture. */
const live = (slug: string, industry = `industry ${slug}`) => livePack({ slug, industry });

describe('cardPackOptionsFrom', () => {
  it('maps a live pack to slug, industry, the flyer headline and the promise', async () => {
    const store = memoryPackStore([live('insurance-agencies', 'insurance agency')]);
    const [row] = await store.list();
    expect(cardPackOptionsFrom([row])).toEqual([
      { slug: 'insurance-agencies', industry: 'insurance agency', headline: row.flyer.headline, tagline: row.names.promise },
    ]);
  });

  it('drafts never show, and only drafts means no options', async () => {
    const store = memoryPackStore([draftPack({ slug: 'med-spas' }), live('insurance-agencies'), draftPack({ slug: 'used-cars' })]);
    expect(cardPackOptionsFrom(await store.list()).map((o) => o.slug)).toEqual(['insurance-agencies']);
    expect(cardPackOptionsFrom((await store.list()).filter((r) => r.status === 'draft'))).toEqual([]);
  });

  it('boundary: no packs at all is an empty list', () => {
    expect(cardPackOptionsFrom([])).toEqual([]);
  });

  it('keeps pack order (oldest first, slug breaks a tie) whatever order the store returns', async () => {
    const rows = await memoryPackStore([live('insurance-agencies'), live('med-spas'), live('property-management')]).list();
    const tied = { ...rows[2], created_at: rows[1].created_at, slug: 'a-tied-pack' } as SolutionPackRow;
    expect(cardPackOptionsFrom([rows[2], rows[1], rows[0]]).map((o) => o.slug)).toEqual(['insurance-agencies', 'med-spas', 'property-management']);
    expect(cardPackOptionsFrom([rows[1], tied]).map((o) => o.slug)).toEqual(['a-tied-pack', 'med-spas']);
  });

  it(`caps the list at ${MAX_CARD_PACKS} and drops a duplicated slug`, async () => {
    const rows = await memoryPackStore(Array.from({ length: MAX_CARD_PACKS + 2 }, (_v, i) => live(`pack-${i + 1}`))).list();
    const out = cardPackOptionsFrom([...rows, rows[0]]);
    expect(out).toHaveLength(MAX_CARD_PACKS);
    expect(new Set(out.map((o) => o.slug)).size).toBe(MAX_CARD_PACKS);
    expect(out[0].slug).toBe('pack-1');
  });

  it('idempotent: the same rows give the same options every time', async () => {
    const rows = await memoryPackStore([live('insurance-agencies'), live('med-spas')]).list();
    expect(cardPackOptionsFrom(rows)).toEqual(cardPackOptionsFrom(rows));
  });
});

describe('readCardPackOptions', () => {
  it('happy path: reads the store and answers ok', async () => {
    const r = await readCardPackOptions(memoryPackStore([live('insurance-agencies')]));
    expect(r.ok).toBe(true);
    expect(r.options.map((o) => o.slug)).toEqual(['insurance-agencies']);
  });

  it('a store error is no options plus its error class, never a throw', async () => {
    const broken: Pick<PackStore, 'list'> = { list: async () => { throw Object.assign(new Error('stored pack bad'), { errorClass: 'ContractViolation' }); } };
    await expect(readCardPackOptions(broken)).resolves.toEqual({ ok: false, options: [], errorClass: 'ContractViolation' });
    const plain: Pick<PackStore, 'list'> = { list: async () => { throw new TypeError('x'); } };
    await expect(readCardPackOptions(plain)).resolves.toEqual({ ok: false, options: [], errorClass: 'TypeError' });
  });

  it('a store that hangs times out as TimeoutError', async () => {
    jest.useFakeTimers();
    try {
      const hanging: Pick<PackStore, 'list'> = { list: () => new Promise<SolutionPackRow[]>(() => undefined) };
      const pending = readCardPackOptions(hanging);
      jest.advanceTimersByTime(CARD_PACKS_TIMEOUT_MS + 1);
      await expect(pending).resolves.toEqual({ ok: false, options: [], errorClass: 'TimeoutError' });
    } finally {
      jest.useRealTimers();
    }
  });
});
