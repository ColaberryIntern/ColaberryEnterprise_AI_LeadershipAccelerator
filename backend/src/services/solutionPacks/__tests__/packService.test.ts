import { createPack, getPack, packForVisitor, PackError, planUpsert, updatePack, upsertPack } from '../packService';
import { PackValidationError } from '../packSchema';
import { draftPack, livePack, memoryPackStore } from './memoryPackWorld';

/** SP1.1: pack writes and the visitor gate. */
describe('packService', () => {
  it('upsert is idempotent by slug: created, then unchanged with no write', async () => {
    const store = memoryPackStore();
    expect((await upsertPack(draftPack(), { store })).outcome).toBe('created');
    const writes = store.writes;
    expect(await upsertPack(draftPack(), { store })).toEqual({ outcome: 'unchanged', changed: [] });
    expect(store.writes).toBe(writes);
    expect(store.rows).toHaveLength(1);
  });

  it('upsert names the changed fields and replaces them', async () => {
    const store = memoryPackStore([draftPack()]);
    const plan = await planUpsert(livePack(), { store });
    expect(plan).toMatchObject({ outcome: 'updated', changed: ['status'] });
    expect(store.rows[0].status).toBe('draft');
    await upsertPack(livePack(), { store });
    expect(store.rows[0].status).toBe('live');
  });

  it('create refuses a taken slug; update refuses a slug change and an unknown slug', async () => {
    const store = memoryPackStore([draftPack()]);
    await expect(createPack(draftPack(), { store })).rejects.toMatchObject({ errorClass: 'SlugTaken' });
    await expect(updatePack('insurance', draftPack({ slug: 'other' }), { store })).rejects.toMatchObject({ errorClass: 'SlugMismatch' });
    await expect(updatePack('nope', draftPack({ slug: 'nope' }), { store })).rejects.toBeInstanceOf(PackError);
    await expect(getPack('nope', { store })).rejects.toMatchObject({ errorClass: 'NotFound' });
    await expect(createPack({ slug: 'x' }, { store })).rejects.toBeInstanceOf(PackValidationError);
  });

  it('a draft is visible only to an admin preview; live to everyone; unknown to nobody', async () => {
    const store = memoryPackStore([draftPack(), livePack({ slug: 'dental' })]);
    expect(await packForVisitor('insurance', false, { store })).toBeNull();
    expect((await packForVisitor('insurance', true, { store }))?.slug).toBe('insurance');
    expect((await packForVisitor('dental', false, { store }))?.slug).toBe('dental');
    expect(await packForVisitor('missing', true, { store })).toBeNull();
  });
});
