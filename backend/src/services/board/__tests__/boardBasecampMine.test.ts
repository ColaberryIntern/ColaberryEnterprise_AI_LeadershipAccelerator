/** CC-20261201-4x3a R2: the mirror query filters to the person, open, not dismissed; parameterized; rows typed. */
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: any[]) => mockQuery(...a) } }));

const mockGetAll = jest.fn();
jest.mock('../../ops/basecampClient', () => ({ bcGetAll: (...a: any[]) => mockGetAll(...a) }));

import { sqlMineDeps, PEOPLE_MAX_PAGES } from '../boardBasecampMine';

describe('sqlMineDeps.people', () => {
  it('reads the whole people list, not the client default of 20 pages (1,856 people: staff past page 20 were missed)', async () => {
    mockGetAll.mockResolvedValue([{ id: 1, email_address: 'a@colaberry.com' }]);
    await sqlMineDeps.people();
    expect(mockGetAll).toHaveBeenCalledWith('/people.json', { maxPages: PEOPLE_MAX_PAGES });
    expect(PEOPLE_MAX_PAGES).toBeGreaterThanOrEqual(100);
  });
});

describe('sqlMineDeps.todosFor', () => {
  it('reads only active, non-dismissed to-dos assigned to the person, with the id as a bound parameter', async () => {
    mockQuery.mockResolvedValue([{ bc_id: 5, project_id: 49670056, project: 'Enterprise Intake', todolist_name: 'Acme', title: 'Call', due_on: '2026-12-05', bc_app_url: 'u' },
      { bc_id: '6', project_id: '1', project: null, todolist_name: null, title: 'No due', due_on: null, bc_app_url: null }]);
    const rows = await sqlMineDeps.todosFor("101' OR 1=1 --", 500);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/t\.status = 'active'/);
    expect(sql).toMatch(/t\.is_dismissed = false/);
    expect(sql).toMatch(/assignee_ids @> CAST\(:ids AS jsonb\)/);
    expect(sql).not.toContain('OR 1=1');
    expect(opts.replacements).toEqual({ ids: JSON.stringify(["101' OR 1=1 --"]), limit: 500 });
    expect(rows).toEqual([
      { id: '5', bucket: '49670056', project: 'Enterprise Intake', list: 'Acme', title: 'Call', due: '2026-12-05', url: 'u' },
      { id: '6', bucket: '1', project: null, list: null, title: 'No due', due: null, url: null },
    ]);
  });
});
