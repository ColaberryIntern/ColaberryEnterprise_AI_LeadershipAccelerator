import { UniqueConstraintError } from 'sequelize';

/** SC1.2: the Sequelize store's two non-trivial parts: conflict classification and the one-transaction activate. */
const calls: string[] = [];
const tx = { id: 'tx' };
jest.mock('../../../config/database', () => ({
  sequelize: { transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => { calls.push('begin'); const r = await fn(tx); calls.push('commit'); return r; }) },
}));
const update = jest.fn(async (values: Record<string, unknown>, opts: { where: Record<string, unknown>; transaction?: unknown }) => {
  calls.push(`update is_active=${values.is_active} tx=${opts.transaction === tx}`);
  return [1];
});
const create = jest.fn();
jest.mock('../../../models/synapseConnectModels', () => ({ FieldLeadSource: { update: (...a: unknown[]) => update(...(a as [never, never])), create: (...a: unknown[]) => create(...a) } }));

// eslint-disable-next-line import/first
import { conflictField, sequelizeLeadSourceStore } from '../leadSourceStore';

const uniqueErr = (constraint: string, fields: Record<string, unknown> = {}): UniqueConstraintError => {
  const parent = Object.assign(new Error('duplicate key'), { constraint, sql: '' });
  return new UniqueConstraintError({ parent: parent as never, fields, message: 'Validation error' } as never);
};

describe('leadSourceStore', () => {
  beforeEach(() => { calls.length = 0; update.mockClear(); create.mockReset(); });

  it('activate deactivates the admin\'s others, then activates the target, inside one transaction', async () => {
    await sequelizeLeadSourceStore.activate('admin-1', 'src-b');
    expect(calls).toEqual(['begin', 'update is_active=false tx=true', 'update is_active=true tx=true', 'commit']);
    expect(update.mock.calls[0][1].where).toMatchObject({ created_by: 'admin-1', is_active: true });
    expect(update.mock.calls[1][1].where).toEqual({ id: 'src-b', created_by: 'admin-1' });
  });

  it.each([
    ['uq_field_lead_sources_slug', {}, 'slug'],
    ['uq_field_lead_sources_code', {}, 'code'],
    ['uq_field_lead_sources_one_default', {}, 'other'],
    ['', { code: 'abc234' }, 'code'],
  ])('a unique violation on %s is classified as %s', (constraint, fields, expected) => {
    expect(conflictField(uniqueErr(constraint, fields))).toBe(expected);
  });

  it('insert turns a unique violation into { conflict } and rethrows anything else', async () => {
    create.mockRejectedValueOnce(uniqueErr('uq_field_lead_sources_code'));
    await expect(sequelizeLeadSourceStore.insert({} as never)).resolves.toEqual({ conflict: 'code' });
    create.mockRejectedValueOnce(new Error('connection terminated'));
    await expect(sequelizeLeadSourceStore.insert({} as never)).rejects.toThrow('connection terminated');
  });

  it('insert always writes is_default false and is_active false', async () => {
    create.mockResolvedValueOnce({ get: () => ({ id: 'x' }) });
    await sequelizeLeadSourceStore.insert({ slug: 's', is_default: true } as never);
    expect(create.mock.calls[0][0]).toMatchObject({ is_default: false, is_active: false });
  });
});
