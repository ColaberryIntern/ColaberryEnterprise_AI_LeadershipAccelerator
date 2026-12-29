/** A client build's documents take their dates from its board, or have none. Never the class calendar (2026-12-29). */
const mockFacts = jest.fn();
const mockBoard = jest.fn();
const mockCohort = jest.fn(async () => ({ tasks: [{ storyId: 'STORY-001', releaseKey: 'r0', dueOn: new Date('2027-09-01') }], prep: [{ key: 'PREP-1', title: 'Demo prep', dueOn: new Date('2027-09-02') }], buildStart: new Date('2027-08-01'), buildEnd: new Date('2027-09-01'), demoDay: new Date('2027-09-02') }));
jest.mock('../clientBuildGate', () => ({ datesComeFromBoard: () => mockFacts() }));
jest.mock('../scheduleFromBoard', () => ({ scheduleFromBoard: () => mockBoard() }));
jest.mock('../../../models/StudentTask', () => ({ __esModule: true, default: { count: jest.fn(async () => 0) } }));
jest.mock('../../../models/Project', () => ({ __esModule: true, default: { findByPk: jest.fn(async () => ({ id: 'p', enrollment_id: 'e' })) } }));
jest.mock('../planStore', () => ({
  getPublishedPlan: jest.fn(async () => ({
    plan: {
      project_name: 'P', descriptor: 'd', requirements: [], releases: [{ key: 'r0', name: 'F', goal: 'g', demo: 'd', week_start: 1, week_end: 2 }],
      stories: [{ id: 'STORY-001', title: 'T', release: 'r0', fulfills: [], narrative: 'n', acceptance: ['a'], blocked_by: [], failure_paths: [] }],
    },
    version: 1, plan_sha256: 'abc', published_at: '2026-12-01T00:00:00.000Z',
  })),
}));
jest.mock('../repoWriteAccess', () => ({ repoWriteAccessForProject: jest.fn(async () => 'push') }));
jest.mock('../buildProgressSnapshot', () => ({ loadBuildProgress: jest.fn(async () => ({})) }));
jest.mock('../scheduleForEnrollment', () => ({ scheduleForEnrollment: () => mockCohort(), truthForRender: jest.fn(async () => null) }));
jest.mock('../setupStories', () => ({ setupStoriesRetiredFor: jest.fn(async () => false) }));
jest.mock('../../agentDomain/agentDomainCommandCenterForSync', () => ({ domainCommandCenterOverrideForProject: jest.fn(async () => null) }));

import { renderProjectDocs } from '../renderProjectDocs';

const render = async () => {
  const out = (await renderProjectDocs('p', { repoUrl: null, govPlanEnsured: true }))!;
  return { schedule: out.schedule, planJson: out.files.find((f) => f.path.endsWith('plan.json'))!.content };
};
const board = (d: string) => ({ tasks: [{ storyId: 'STORY-001', releaseKey: 'r0', dueOn: new Date(d) }], prep: [], buildStart: new Date(d), buildEnd: new Date(d), demoDay: new Date(d) });

beforeEach(() => jest.clearAllMocks());

it('a client build with no tasks has no dates at all', async () => {
  mockFacts.mockResolvedValue(true);
  mockBoard.mockResolvedValue(null);
  const { schedule, planJson } = await render();
  expect(schedule).toBeNull();
  expect(planJson).not.toMatch(/2027-0[89]/);
  expect(mockCohort).not.toHaveBeenCalled();
});
it('a client build with tasks shows its board dates', async () => {
  mockFacts.mockResolvedValue(true);
  mockBoard.mockResolvedValue(board('2027-01-04'));
  expect((await render()).planJson).toContain('2027-01-04');
  expect(mockCohort).not.toHaveBeenCalled();
});
it('a student build keeps its class dates', async () => {
  mockFacts.mockResolvedValue(false);
  expect((await render()).planJson).toContain('2027-09-01');
  expect(mockBoard).not.toHaveBeenCalled();
});

describe('scheduleForProject', () => {
  const { scheduleForProject } = jest.requireActual('../scheduleForEnrollment');
  it('gives a client its board dates, or none', async () => {
    mockFacts.mockResolvedValue(true);
    const b = board('2027-01-04');
    mockBoard.mockResolvedValueOnce(b).mockResolvedValueOnce(null);
    await expect(scheduleForProject('p', { releases: [], stories: [] }, null)).resolves.toBe(b);
    await expect(scheduleForProject('p', { releases: [], stories: [] }, null)).resolves.toBeNull();
  });
});
