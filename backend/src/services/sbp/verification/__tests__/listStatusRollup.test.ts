/**
 * RI-7, SITE 4 of 5 -- the repo-read sync rolls its board move up onto the list.
 *
 * The other four sites are covered in `services/projects/__tests__/listStatusWiring.test.ts`.
 * This one lives here because it can only be reached through `verifyBuildFromRepo`, whose harness
 * (GitHub stand-in, published plan, model mocks) is this directory's pattern -- copied from
 * `verificationSurvival.test.ts` rather than reinvented.
 *
 * WHAT IS BEING PINNED. `buildVerificationService` moves a task onto the board with
 * `boardStatusFor(record.state)`, and until this change that move was invisible to the list above
 * it: a student could have every story in flight while the release badge still read "Not started".
 * The roll-up is deliberately conditional -- only when the status ACTUALLY moves -- so the
 * negative test below is as load-bearing as the positive one. `recomputeListStatusForTask` never
 * throws, so without a positive assertion a missing hook would look exactly like a working one.
 */
const mockProjectFindByPk = jest.fn();
const mockTaskFindOne = jest.fn();
const mockTaskUpdate = jest.fn();
const mockConnectionFindOne = jest.fn();
const mockGetPublishedPlan = jest.fn();
const mockMarkVerified = jest.fn();
const mockRecordEvidence = jest.fn();
const mockGetBudgetPerUnitXp = jest.fn();
const mockRecomputeForTask = jest.fn();

jest.mock('../../../projects/listStatus', () => ({
  recomputeListStatusForTask: (...a: any[]) => mockRecomputeForTask(...a),
  recomputeListStatus: jest.fn(),
}));
jest.mock('../../../../models/Project', () => ({
  __esModule: true, default: { findByPk: (...a: any[]) => mockProjectFindByPk(...a) },
}));
jest.mock('../../../../models/StudentTask', () => ({
  __esModule: true,
  default: {
    findOne: (...a: any[]) => mockTaskFindOne(...a),
    update: (...a: any[]) => mockTaskUpdate(...a),
    findAll: async () => [],
  },
}));
jest.mock('../../../../models/GitHubConnection', () => ({
  __esModule: true, default: { findOne: (...a: any[]) => mockConnectionFindOne(...a) },
}));
jest.mock('../../planStore', () => ({ getPublishedPlan: (...a: any[]) => mockGetPublishedPlan(...a) }));
jest.mock('../../../projects/projectWriteService', () => ({
  markTaskVerifiedComplete: (...a: any[]) => mockMarkVerified(...a),
}));
jest.mock('../../../progression/evidenceEngine', () => ({
  recordEvidence: (...a: any[]) => mockRecordEvidence(...a),
}));
jest.mock('../../../progression/pointsConfigService', () => ({
  getBudgetPerUnitXp: (...a: any[]) => mockGetBudgetPerUnitXp(...a),
}));
jest.mock('../../../pointsService', () => ({
  award: jest.fn().mockResolvedValue({ awarded: true, points: 0 }),
}));

import { verifyBuildFromRepo } from '../buildVerificationService';
import { PROGRESS_SCHEMA_VERSION } from '../progressContract';

const PROJECT_ID = '11111111-1111-1111-1111-111111111111';
const ENROLLMENT_ID = '22222222-2222-2222-2222-222222222222';
const SHA = 'b'.repeat(40);

/** One story, two criteria. Enough to move a board status; small enough to read. */
const STORIES = [{ id: 'STORY-001', acceptance: ['criterion A', 'criterion B'] }];
const PLAN = { version: 3, plan: { stories: STORIES } };

/** A progress file where neither criterion passes -> `in_progress`, not `verified`. */
const partiallyPassing = () => JSON.stringify({
  schema_version: PROGRESS_SCHEMA_VERSION,
  stories: [{ id: 'STORY-001', criteria: [{ text: 'criterion A', passed: true }, { text: 'criterion B', passed: false }] }],
});

function githubFetch(progress: string | null) {
  return jest.fn(async (url: string) => {
    const path = String(url);
    const json = (body: unknown, s = 200): any => ({
      ok: s >= 200 && s < 300, status: s,
      json: async () => body, text: async () => JSON.stringify(body),
      headers: { get: () => null },
    });
    if (path.includes('/contents/')) {
      return progress === null
        ? json({ message: 'Not Found' }, 404)
        : json({ content: Buffer.from(progress, 'utf8').toString('base64') });
    }
    if (/\/commits\/[0-9a-f]{40}/.test(path)) {
      return json({
        sha: SHA,
        commit: { message: 'STORY-001: work\n\nStory: STORY-001', author: { name: 'Student', date: '2026-08-10T12:00:00Z' } },
        files: [{ filename: 'src/thing.ts' }],
      });
    }
    if (path.includes('/commits?')) {
      return json([{ sha: SHA, commit: { message: 'STORY-001: work\n\nStory: STORY-001', author: { date: '2026-08-10T12:00:00Z' } } }]);
    }
    return json({ message: 'Not Found' }, 404);
  }) as unknown as typeof fetch;
}

const taskRow = (storyId: string, over: Record<string, unknown> = {}) => ({
  id: `task-${storyId}`, story_id: storyId,
  status: 'not_started',
  verified_at: null, verified_by: null, verified_ref: null, verification_json: null,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.GITHUB_TOKEN = 'test-token';
  mockProjectFindByPk.mockResolvedValue({ id: PROJECT_ID, enrollment_id: ENROLLMENT_ID });
  mockConnectionFindOne.mockResolvedValue({ repo_owner: 'a-student', repo_name: 'nightshift' });
  mockGetPublishedPlan.mockResolvedValue(PLAN);
  mockTaskUpdate.mockResolvedValue([1]);
  mockMarkVerified.mockResolvedValue({ id: 'x', story_id: 'STORY-001', status: 'complete', verified_at: new Date() });
  mockRecordEvidence.mockResolvedValue({ builder_xp: 25, created: true });
  mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 25, budget: 800, reason: null });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('SITE 4 - buildVerificationService rolls the board move up onto the list', () => {
  it('recomputes the list when the sync MOVES a task off not_started', async () => {
    mockTaskFindOne.mockImplementation(async ({ where }: any) => taskRow(where.story_id));

    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch(partiallyPassing()) });
    expect(summary.ok).toBe(true);

    // The story went to in_progress, so the list above it can no longer read not_started.
    expect(mockRecomputeForTask).toHaveBeenCalled();
    expect(mockRecomputeForTask.mock.calls.map((c) => c[0])).toContain('task-STORY-001');
  });

  it('recomputes NOTHING when no task status actually moved', async () => {
    /*
     * The negative case that makes the assertion above mean something. A sync that writes only the
     * verification blob has not changed what the list can say about itself, and re-deriving it
     * would cost one read-and-write per story per sync for no new information.
     *
     * Every task is already at the status the read implies, so `nextStatus === task.status` and
     * the roll-up is skipped.
     */
    // Each story is stored at EXACTLY the status the read implies. STORY-000 (the Command Center
    // story, judged alongside the plan's own and absent from the progress file) implies
    // not_started; STORY-001 has one criterion passing, so it implies in_progress. Setting both to
    // match is what makes this a genuine no-movement run -- the first draft of this test set every
    // task to in_progress and STORY-000 moved, which was the code being right and the test's
    // premise being wrong.
    mockTaskFindOne.mockImplementation(async ({ where }: any) => taskRow(where.story_id, {
      status: where.story_id === 'STORY-001' ? 'in_progress' : 'not_started',
    }));

    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch(partiallyPassing()) });
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });

  it('recomputes nothing for an ALREADY-VERIFIED task, because the latch declines to set a status', async () => {
    // `boardStatusFor('verified')` returns null and the `verified_at` guard short-circuits before
    // it: `complete` belongs to markTaskVerifiedComplete, which rolls up at its own site (3).
    // Nothing here should double-write.
    mockTaskFindOne.mockImplementation(async ({ where }: any) => taskRow(where.story_id, {
      status: 'complete',
      verified_at: new Date('2026-08-01T12:00:00Z'),
      verified_by: 'build_pipeline:repo_verification',
      verified_ref: SHA,
      verification_json: { state: 'verified', commit_sha: SHA, commit_at: '2026-08-01T11:00:00Z' },
    }));

    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch(null) });
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });

  it('recomputes nothing when the story has no task at all', async () => {
    // The plan has a story the materializer never turned into a task. Logged by the service, but
    // there is no task and therefore no list to roll up.
    mockTaskFindOne.mockResolvedValue(null);
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch(partiallyPassing()) });
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });
});
