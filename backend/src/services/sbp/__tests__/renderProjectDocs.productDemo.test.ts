/**
 * A sync writes the STORY-950 brief when, and only when, the board carries the STORY-950 row.
 * Seen on the Orem project, 2026-12-15: the row existed, and the sync reported "unchanged".
 */
const boardStories = new Set<string>();
jest.mock('../../../models/StudentTask', () => ({
  __esModule: true,
  default: { count: jest.fn(async (q: { where: { story_id: string } }) => (boardStories.has(q.where.story_id) ? 1 : 0)) },
}));
jest.mock('../../../models/Project', () => ({ __esModule: true, default: { findByPk: jest.fn(async () => ({ id: 'p', enrollment_id: '' })) } }));
jest.mock('../planStore', () => ({
  __esModule: true,
  getPublishedPlan: jest.fn(async () => ({
    plan: {
      project_name: 'P', descriptor: 'd', requirements: [], releases: [{ key: 'r0', name: 'F', goal: 'g', demo: 'd', week_start: 1, week_end: 2 }],
      stories: [{ id: 'STORY-001', title: 'T', release: 'r0', fulfills: [], narrative: 'n', acceptance: ['a'], blocked_by: [], failure_paths: [] }],
    },
    version: 2, plan_sha256: 'abc', published_at: '2026-12-01T00:00:00.000Z',
  })),
}));
jest.mock('../repoWriteAccess', () => ({ __esModule: true, repoWriteAccessForProject: jest.fn(async () => 'push') }));
jest.mock('../buildProgressSnapshot', () => ({ __esModule: true, loadBuildProgress: jest.fn(async () => ({ progress: undefined, baselineByStory: undefined })) }));
jest.mock('../scheduleForEnrollment', () => ({ __esModule: true, scheduleForEnrollment: jest.fn(async () => null), truthForRender: jest.fn(async () => null) }));
jest.mock('../setupStories', () => ({ __esModule: true, setupStoriesRetiredFor: jest.fn(async () => false) }));
jest.mock('../../agentDomain/agentDomainCommandCenterForSync', () => ({ __esModule: true, domainCommandCenterOverrideForProject: jest.fn(async () => null) }));

import { renderProjectDocs } from '../renderProjectDocs';

const BRIEF = 'docs/stories/STORY-950.md';
async function paths(): Promise<string[]> {
  const out = await renderProjectDocs('p', { repoUrl: null, govPlanEnsured: true });
  return (out?.files ?? []).map((f) => f.path);
}

beforeEach(() => boardStories.clear());

it('writes the product demo brief when the board carries the row', async () => {
  boardStories.add('STORY-950');
  expect(await paths()).toContain(BRIEF);
});

it('writes no product demo brief for a board without the row', async () => {
  const p = await paths();
  expect(p).toContain('docs/stories/STORY-000.md');
  expect(p).not.toContain(BRIEF);
});
