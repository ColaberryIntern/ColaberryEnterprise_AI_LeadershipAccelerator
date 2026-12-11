/**
 * BE1.4: applyEdit computes the history diff from the row it holds under lock, not from a value the
 * caller read earlier, and writes nothing when the edit changes nothing.
 */
const locked: Record<string, unknown> = {};
const update = jest.fn(async (patch: Record<string, unknown>) => { Object.assign(locked, patch); });
const findByPk = jest.fn();
const create = jest.fn(async () => ({}));

jest.mock('../../../config/database', () => ({
  sequelize: { transaction: async (fn: (t: unknown) => unknown) => fn({ LOCK: { UPDATE: 'UPDATE' } }) },
}));
jest.mock('../../../models/brandContentModels', () => ({
  BrandContentProgram: { findByPk: (...a: unknown[]) => findByPk(...a) },
  BrandContentProgramEdit: { create: (...a: unknown[]) => create(...(a as [])) },
}));

import { sequelizeProgramStore } from '../programStore';

function row() {
  return { get: () => ({ ...locked }), update };
}

beforeEach(() => {
  for (const k of Object.keys(locked)) delete locked[k];
  Object.assign(locked, {
    id: 'p1', tenant_id: 't1', brand_id: 'b1', updated_at: '2026-12-11T00:00:00.000Z',
    autonomy_level: 2, digest_time_local: '18:00', daily_ai_cap_usd: '5.00',
  });
  update.mockClear(); create.mockClear();
  findByPk.mockImplementation(async (_id: string, opts: { lock?: unknown }) => { expect(opts.lock).toBe('UPDATE'); return row(); });
});

describe('BE1.4 programStore.applyEdit', () => {
  it('records the before-value from the locked row (another edit got there first)', async () => {
    locked.autonomy_level = 1; // a concurrent edit already moved it from the 2 the caller saw
    const out = await sequelizeProgramStore.applyEdit('p1', { autonomy_level: 2, digest_time_local: '19:00' }, 'admin-1');
    expect(out.changed).toEqual(['autonomy_level', 'digest_time_local']);
    expect(create).toHaveBeenCalledWith(
      { program_id: 'p1', actor_admin_id: 'admin-1', diff: { autonomy_level: { before: 1, after: 2 }, digest_time_local: { before: '18:00', after: '19:00' } } },
      expect.anything(),
    );
    expect(out.program.fields.digest_time_local).toBe('19:00');
  });

  it('an edit that matches the locked row writes nothing (numeric cap compared as a number)', async () => {
    const out = await sequelizeProgramStore.applyEdit('p1', { autonomy_level: 2, daily_ai_cap_usd: 5 }, 'admin-1');
    expect(out.changed).toEqual([]);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('a program that vanished is a NotFoundError and nothing is written', async () => {
    findByPk.mockResolvedValueOnce(null);
    await expect(sequelizeProgramStore.applyEdit('p1', { autonomy_level: 1 }, null)).rejects.toMatchObject({ name: 'NotFoundError' });
    expect(create).not.toHaveBeenCalled();
  });
});
