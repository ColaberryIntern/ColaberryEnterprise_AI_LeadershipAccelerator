/**
 * EP1.3 the client's Project screen: milestones come only through the wall for the given company, in
 * plan order, and only the client fields leave (no position, visibility flag or internal timestamps).
 */
const mockClientRead = jest.fn();
const mockDemo = jest.fn();
jest.mock('../../../models', () => ({ ClientMilestone: { name: 'ClientMilestone' } }));
jest.mock('../clientPortalReads', () => ({ clientRead: (...a: unknown[]) => mockClientRead(...a), companyName: async () => 'Northline Glass' }));
jest.mock('../clientHome', () => ({ demoCard: (...a: unknown[]) => mockDemo(...a) }));

/* eslint-disable import/first */
import { clientProject } from '../clientMilestones';
/* eslint-enable import/first */

const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const DEMO = { state: 'ready', message: 'Ready', commandCenterUrl: 'https://cc', demoUrl: 'https://d', linkExpiresAt: null };

describe('EP1.3 clientProject', () => {
  it('walled read for the given company, plan order, client fields only', async () => {
    mockClientRead.mockResolvedValue([row({ id: 'm1', title: 'Build', due_on: '2026-12-05', status: 'in_progress', what_you_see: 'Assistant', position: 2, client_visible: true, client_key: 'k' })]);
    mockDemo.mockResolvedValue(DEMO);
    const p = await clientProject('org-a');
    expect(mockClientRead.mock.calls[0][1]).toBe('org-a');
    expect(mockClientRead.mock.calls[0][3].order[0]).toEqual(['position', 'ASC']);
    expect(p).toEqual({ company: 'Northline Glass', milestones: [{ id: 'm1', title: 'Build', dueOn: '2026-12-05', status: 'in_progress', whatYouSee: 'Assistant' }], demo: DEMO });
  });

  it('no milestones yet: an empty plan, not an error', async () => {
    mockClientRead.mockResolvedValue([]);
    mockDemo.mockResolvedValue(DEMO);
    expect((await clientProject('org-a')).milestones).toEqual([]);
  });
});
