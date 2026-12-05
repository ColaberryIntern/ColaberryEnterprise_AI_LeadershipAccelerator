/**
 * EP1.2 clientHome: every content read goes through the wall (clientRead / clientFindOne with the
 * session's company), the needed-from-you list is open work soonest first and capped, an empty company
 * gives empty cards, and a demo failure degrades to 'unavailable' instead of failing Home.
 */
const mockClientRead = jest.fn();
const mockClientFindOne = jest.fn();
const mockCompanyName = jest.fn();
const mockNames = jest.fn();
const mockStage = jest.fn();
const mockDemo = jest.fn();
const mockLog = jest.fn();
jest.mock('../../../models', () => ({
  ClientRequest: { name: 'ClientRequest' }, ClientMeeting: { name: 'ClientMeeting' }, ClientTeamMember: { name: 'ClientTeamMember' },
  ClientMilestone: { name: 'ClientMilestone' }, ClientFile: { name: 'ClientFile' },
}));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a),
  clientFindOne: (...a: unknown[]) => mockClientFindOne(...a),
  companyName: (...a: unknown[]) => mockCompanyName(...a),
  staffDisplayNames: (...a: unknown[]) => mockNames(...a),
}));
let mockEngagement: () => string | null = () => null;
jest.mock('../../enterpriseIntake/enterpriseEngagement', () => {
  const actual = jest.requireActual('../../enterpriseIntake/enterpriseEngagement');
  return { ...actual, engagementForOrg: jest.fn(async () => mockEngagement()), screensForOrg: jest.fn(async () => actual.SCREENS_BY_ENGAGEMENT[mockEngagement() || 'build']) };
});
jest.mock('../clientPortalAccess', () => ({ portalStage: (...a: unknown[]) => mockStage(...a) }));
jest.mock('../../enterpriseIntake/enterpriseClientPortalDemo', () => ({
  clientDemoForOrg: (...a: unknown[]) => mockDemo(...a),
  logPortalFailure: (...a: unknown[]) => mockLog(...a),
}));

/* eslint-disable import/first */
import { Op } from 'sequelize';
import { clientHome, NEEDED_LIMIT } from '../clientHome';
/* eslint-enable import/first */

const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const NOW = new Date('2026-12-02T15:00:00Z');
const READY = { state: 'ready', message: 'Ready', commandCenterUrl: 'https://cc', demoUrl: 'https://demo', linkExpiresAt: '2026-12-03T03:00:00Z' };
const byModel = (name: string) => mockClientRead.mock.calls.filter((c) => (c[0] as { name: string }).name === name);

beforeEach(() => {
  jest.clearAllMocks();
  mockClientRead.mockResolvedValue([]);
  mockClientFindOne.mockResolvedValue(null);
  mockCompanyName.mockResolvedValue('Northline Glass');
  mockNames.mockResolvedValue(new Map());
  mockStage.mockResolvedValue('build');
  mockDemo.mockResolvedValue(READY);
});

describe('EP1.2 clientHome', () => {
  it('a company with nothing posted gets empty cards, not an error', async () => {
    const h = await clientHome('org-a', NOW);
    expect(h).toEqual({ company: 'Northline Glass', stage: 'build', engagement: 'build', promise: expect.any(String), needed: [], nextMeeting: null, demo: READY, team: [], activity: [] });
  });

  it('every content read is walled to the given company', async () => {
    await clientHome('org-a', NOW);
    for (const c of mockClientRead.mock.calls) expect(c[1]).toBe('org-a');
    for (const c of mockClientFindOne.mock.calls) expect(c[1]).toBe('org-a');
    expect(mockClientRead.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it('needed from you: open or submitted, soonest due first, capped', async () => {
    mockClientRead.mockImplementation(async (m: { name: string }) => (m.name === 'ClientRequest'
      ? [row({ id: 'r1', title: 'Pay applications', detail: null, owner_name: 'Sam', due_on: '2026-12-04', status: 'open', updated_at: '2026-12-01T10:00:00Z' })] : []));
    const h = await clientHome('org-a', NOW);
    expect(h.needed).toEqual([{ id: 'r1', title: 'Pay applications', detail: null, ownerName: 'Sam', dueOn: '2026-12-04', status: 'open' }]);
    const [, , where, opts] = byModel('ClientRequest')[0];
    expect(where).toEqual({ status: { [Op.in]: ['open', 'submitted'] } });
    expect(opts.limit).toBe(NEEDED_LIMIT);
    expect(opts.order[0]).toEqual(['due_on', 'ASC NULLS LAST']);
  });

  it('next meeting: the earliest booked one from now', async () => {
    mockClientFindOne.mockResolvedValue(row({ id: 'm1', starts_at: new Date('2026-12-03T16:00:00Z'), ends_at: new Date('2026-12-03T16:30:00Z'), link: 'https://meet' }));
    const h = await clientHome('org-a', NOW);
    expect(h.nextMeeting).toEqual({ id: 'm1', startsAt: '2026-12-03T16:00:00.000Z', endsAt: '2026-12-03T16:30:00.000Z', link: 'https://meet' });
    expect(mockClientFindOne.mock.calls[0][2]).toEqual({ status: 'booked', starts_at: { [Op.gte]: NOW } });
  });

  it('our team: display names only, for visible team rows', async () => {
    mockClientRead.mockImplementation(async (m: { name: string }) => (m.name === 'ClientTeamMember' ? [row({ admin_user_id: 'a1', role: 'account_lead' }), row({ admin_user_id: 'a2', role: 'delivery_lead' })] : []));
    mockNames.mockResolvedValue(new Map([['a1', 'William']]));
    const h = await clientHome('org-a', NOW);
    expect(mockNames).toHaveBeenCalledWith(['a1', 'a2']);
    expect(h.team).toEqual([{ name: 'William', role: 'account_lead' }, { name: 'Colaberry team', role: 'delivery_lead' }]);
  });

  it('recent activity: newest first across milestones, requests and files', async () => {
    mockClientRead.mockImplementation(async (m: { name: string }) => {
      if (m.name === 'ClientMilestone') return [row({ title: 'Build', updated_at: '2026-12-01T09:00:00Z' })];
      if (m.name === 'ClientFile') return [row({ original_name: 'jobs.xlsx', updated_at: '2026-12-02T09:00:00Z' })];
      return [];
    });
    const h = await clientHome('org-a', NOW);
    expect(h.activity.map((a) => a.title)).toEqual(['jobs.xlsx', 'Build']);
  });

  it('a demo failure is logged and shown as unavailable; Home still loads', async () => {
    mockDemo.mockRejectedValue(new Error('signer down'));
    const h = await clientHome('org-a', NOW);
    expect(h.demo?.state).toBe('unavailable');
    expect(h.demo?.commandCenterUrl).toBeNull();
    expect(mockLog).toHaveBeenCalledWith('client_portal_home_demo_failed', 'org-a', expect.any(Error));
  });

  it.each(['guide', 'train'])('EV1.2 a %s client gets its own promise line and no demo card (the demo is never looked up)', async (e) => {
    mockEngagement = () => e;
    const h = await clientHome('org-a', NOW);
    expect(h.engagement).toBe(e);
    expect(h.demo).toBeNull();
    expect(mockDemo).not.toHaveBeenCalled();
    mockEngagement = () => null;
  });
});
