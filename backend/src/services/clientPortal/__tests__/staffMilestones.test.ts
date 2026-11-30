/**
 * EP1.3 staff milestones: input rules, one company only, idempotent create, 404 for anything that is not
 * this company's milestone.
 */
const mockQuery = jest.fn();
const mockFindOne = jest.fn();
const mockDestroy = jest.fn();
const mockStaffRead = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({ ClientMilestone: { findOne: (...a: unknown[]) => mockFindOne(...a), destroy: (...a: unknown[]) => mockDestroy(...a) } }));
jest.mock('../clientPortalReads', () => ({ staffRead: (...a: unknown[]) => mockStaffRead(...a) }));

/* eslint-disable import/first */
import {
  createMilestoneSchema, updateMilestoneSchema, createMilestone, updateMilestone, deleteMilestone, listMilestones, MilestoneNotFound,
} from '../staffMilestones';
/* eslint-enable import/first */

const ORG = 'org-a';
const ROW = { id: 'm1', title: 'Build', due_on: '2026-12-05', status: 'in_progress', what_you_see: 'Assistant', position: 2, client_visible: true, updated_at: '2026-12-01T10:00:00Z' };
const model = (v: Record<string, unknown>) => ({ get: (k: string) => v[k], update: jest.fn(async (c: Record<string, unknown>) => Object.assign(v, c)) });

beforeEach(() => jest.clearAllMocks());

describe('EP1.3 milestone input rules', () => {
  it('accepts a full milestone and rejects bad ones', () => {
    expect(createMilestoneSchema.safeParse({ title: 'Build', dueOn: '2026-12-05', status: 'at_risk', clientVisible: true, clientKey: 'k1' }).success).toBe(true);
    for (const bad of [
      {}, { title: '' }, { title: 'x'.repeat(201) }, { title: 'x', dueOn: '12/05/2026' }, { title: 'x', dueOn: '2026-02-30' }, { title: 'x', status: 'late' },
      { title: 'x', position: -1 }, { title: 'x', orgId: 'org-evil' }, { title: 'x', clientKey: 'k'.repeat(65) },
    ]) expect(createMilestoneSchema.safeParse(bad).success).toBe(false);
  });

  it('an update must change something and cannot name a company', () => {
    expect(updateMilestoneSchema.safeParse({}).success).toBe(false);
    expect(updateMilestoneSchema.safeParse({ org_id: 'org-evil' }).success).toBe(false);
    expect(updateMilestoneSchema.safeParse({ clientVisible: false }).success).toBe(true);
    expect(updateMilestoneSchema.safeParse({ dueOn: null }).success).toBe(true);
  });
});

describe('EP1.3 staff milestone actions', () => {
  it('list is scoped to the company and shows internal ones too (staffRead)', async () => {
    mockStaffRead.mockResolvedValue([model({ ...ROW, client_visible: false })]);
    const list = await listMilestones(ORG);
    expect(mockStaffRead.mock.calls[0][1]).toBe(ORG);
    expect(list[0]).toEqual({ ...{ id: 'm1', title: 'Build', dueOn: '2026-12-05', status: 'in_progress', whatYouSee: 'Assistant', position: 2 }, clientVisible: false, updatedAt: '2026-12-01T10:00:00.000Z' });
  });

  it('create: a new row is internal by default and keyed for double clicks', async () => {
    mockQuery.mockResolvedValue([{ id: 'm1' }]);
    mockFindOne.mockResolvedValue(model(ROW));
    const r = await createMilestone(ORG, { title: 'Build', clientKey: 'k1' });
    expect(r.created).toBe(true);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(opts.replacements).toMatchObject({ orgId: ORG, clientVisible: false, status: 'planned', clientKey: 'k1' });
    expect(mockFindOne.mock.calls[0][0].where).toEqual({ id: 'm1', org_id: ORG });
  });

  it('create twice with the same key: the second returns the first row, created false', async () => {
    mockQuery.mockResolvedValue([]);
    mockFindOne.mockResolvedValue(model(ROW));
    const r = await createMilestone(ORG, { title: 'Build', clientKey: 'k1' });
    expect(r).toMatchObject({ created: false, milestone: { id: 'm1' } });
    expect(mockFindOne.mock.calls[0][0].where).toEqual({ client_key: 'k1', org_id: ORG });
  });

  it('update and delete only ever touch this company\'s row; anything else is 404', async () => {
    const m = model({ ...ROW });
    mockFindOne.mockResolvedValueOnce(m);
    const u = await updateMilestone(ORG, 'm1', { status: 'done', clientVisible: false });
    expect(mockFindOne.mock.calls[0][0].where).toEqual({ id: 'm1', org_id: ORG });
    expect(m.update.mock.calls[0][0]).toMatchObject({ status: 'done', client_visible: false });
    expect(m.update.mock.calls[0][0].updated_at).toBeInstanceOf(Date);
    expect(u.status).toBe('done');

    mockFindOne.mockResolvedValueOnce(null);
    await expect(updateMilestone(ORG, 'm-of-another-company', { title: 'x' })).rejects.toBeInstanceOf(MilestoneNotFound);

    mockDestroy.mockResolvedValueOnce(1);
    await deleteMilestone(ORG, 'm1');
    expect(mockDestroy.mock.calls[0][0].where).toEqual({ id: 'm1', org_id: ORG });
    mockDestroy.mockResolvedValueOnce(0);
    await expect(deleteMilestone(ORG, 'gone')).rejects.toBeInstanceOf(MilestoneNotFound);
  });
});
