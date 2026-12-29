/**
 * What a publish does for a CLIENT build, row by row, and that nobody else's publish changed (2026-12-29).
 * The real gate runs here; only the database's answers are fakes.
 */
const mockDecompose = jest.fn();
const mockSaveIntake = jest.fn();
const mockGetIntake = jest.fn();
const mockSaveDraft = jest.fn();
const mockGetPlan = jest.fn();
const mockGetPublished = jest.fn();
const mockPublishPlan = jest.fn();
const mockFirstPublishedAt = jest.fn().mockResolvedValue(null);
const mockWriteDocs = jest.fn();
const mockRepairCreate = jest.fn();
const mockMaterialize = jest.fn();
const mockRepoFor = jest.fn();
const mockSequelizeQuery = jest.fn();
const mockListByStatus = jest.fn();

jest.mock('../decomposeService', () => ({ decomposeBuild: (...a: any[]) => mockDecompose(...a) }));
jest.mock('../planStore', () => ({
  saveIntake: (...a: any[]) => mockSaveIntake(...a),
  getIntake: (...a: any[]) => mockGetIntake(...a),
  savePlanDraft: (...a: any[]) => mockSaveDraft(...a),
  getPlan: (...a: any[]) => mockGetPlan(...a),
  getPublishedPlan: (...a: any[]) => mockGetPublished(...a),
  publishPlan: (...a: any[]) => mockPublishPlan(...a),
  // The build window is floored on the FIRST publish, so publishBuild asks
  // for it. Null here means "use this publish", which is what these fixtures
  // want: a first publish.
  firstPublishedAt: (...a: any[]) => mockFirstPublishedAt(...a),
  listIntakesByStatus: (...a: any[]) => mockListByStatus(...a),
}));
jest.mock('../repoWriter', () => ({
  writeDocsToRepo: (...a: any[]) => mockWriteDocs(...a),
  readRepoManifest: async () => null,
}));
jest.mock('../buildProgressSnapshot', () => ({
  loadBuildProgress: async () => ({ progress: [], baselineByStory: {} }),
}));
jest.mock('../materializeTasks', () => ({ materializePlanAsTasks: (...a: any[]) => mockMaterialize(...a) }));
jest.mock('../workspaceRepo', () => ({ repoForProject: (...a: any[]) => mockRepoFor(...a) }));
// Publishing now asks GitHub's reported write access before rendering, so
// STORY-000's doc can only claim a seeded progress file on a repo we can write
// to. Same reasoning as the `workspaceRepo` mock directly above: a real lookup
// here would reach Sequelize and this suite is about publish sequencing.
jest.mock('../repoWriteAccess', () => ({ repoWriteAccessForProject: async () => 'push' }));
// The active-project pointer write and the cohort schedule lookup both reach
// for the real database through a dynamic import. Mocked for the same reason as
// in sbpOrchestrator.test.ts: loading Sequelize inside this suite is slow and
// intermittently flaky under parallel runs, and both writes have their own tests.
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: any[]) => mockSequelizeQuery(...a) },
}));

const mockQueue = jest.fn();
jest.mock('../platformBuild/queue', () => ({
  queuePlatformBuild: (...a: any[]) => mockQueue(...a), platformBuildOn: () => true,
}));
const mockBoard = jest.fn();
jest.mock('../scheduleFromBoard', () => ({
  ...jest.requireActual('../scheduleFromBoard'), scheduleFromBoard: (...a: any[]) => mockBoard(...a),
}));

import { startBuild, recoverStrandedBuilds, publishBuild, retryBuild } from '../sbpOrchestrator';
import { BuildPlan } from '../planContract';
import { hashPlan } from '../planHash';

const PROJECT = '11111111-1111-1111-1111-111111111111';
const ENROLLMENT = '22222222-2222-2222-2222-222222222222';
const REPO = { owner: 'ColaberryIntern', repo: 'roster-1111', url: 'https://github.com/ColaberryIntern/roster-1111' };

const goodPlan: BuildPlan = {
  project_name: 'Sponsor Dashboard',
  descriptor: 'Corporate seat management',
  requirements: [{ id: 'REQ-001', statement: 'A manager can build a roster.', kind: 'FUNC', priority: 'must', cluster: 'Roster' }],
  releases: [{ key: 'r0', name: 'Skeleton', goal: 'g', demo: 'd', week_start: 1, week_end: 2 }],
  stories: [{
    id: 'STORY-001', release: 'r0', title: 'Manager builds a roster',
    narrative: 'As a manager, I want to add employees, so that I can buy seats.',
    fulfills: ['REQ-001'], owner_agent: 'Roster',
    acceptance: ['Given a, when b, then c.', 'Given d, when e, then f.', 'Trust - the audit log records it.'],
    task_guidance: 'Build the roster endpoint.', failure_paths: ['duplicate email'], blocked_by: [],
  }],
};


const heldPlan: BuildPlan = { ...goodPlan, descriptor: 'The full plan, held for approval' };
const LIVE = hashPlan(goodPlan);
const HELD = hashPlan(heldPlan);
const stored = (plan: BuildPlan, status: string) => ({
  id: 'p1', project_id: PROJECT, version: plan === heldPlan ? 2 : 1, status, plan, plan_sha256: hashPlan(plan),
  gate_ok: true, gate_violations: [], model: 'm', attempts: 1, correlation_id: 'c', published_at: null, created_at: 'now',
});
let facts: object;
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const publish = (expectedSha: string, clientApproval?: { schedule: any }) =>
  publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha, repo: null, clientApproval });
const DATES = { tasks: [{ storyId: 'STORY-001', releaseKey: 'r0', dueOn: new Date('2027-01-04') }], prep: [] };
const tasksLoaded = () => mockMaterialize.mock.calls.length;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  facts = { is_client: true, has_story_tasks: false, published_sha: LIVE };
  mockSequelizeQuery.mockImplementation(async (sql: string) => (String(sql).includes('AS is_client') ? [facts] : [[], []]));
  mockGetIntake.mockResolvedValue({ project_id: PROJECT, idea: 'i', status: 'published', setup_mode: 'platform' });
  mockSaveIntake.mockImplementation(async (i: any) => i);
  mockListByStatus.mockResolvedValue([]);
  mockFirstPublishedAt.mockResolvedValue(null);
  // A held draft is waiting behind the live plan.
  mockGetPlan.mockResolvedValue(stored(heldPlan, 'draft'));
  mockGetPublished.mockResolvedValue(stored(goodPlan, 'published'));
  mockPublishPlan.mockImplementation(async (_p: string, version: number) => stored(version === 2 ? heldPlan : goodPlan, 'published'));
  mockMaterialize.mockResolvedValue({ lists: 1, tasks: 1, preservedComplete: 0 });
  mockRepoFor.mockResolvedValue(null);
  mockBoard.mockResolvedValue(null);
});
afterEach(() => jest.restoreAllMocks());

describe('a client build', () => {
  it('row 1: the first publish goes live and queues the pages, and loads no tasks', async () => {
    facts = { is_client: true, has_story_tasks: false, published_sha: null };
    mockGetPlan.mockResolvedValue(stored(goodPlan, 'draft'));
    await publish(LIVE);
    expect(mockPublishPlan).toHaveBeenCalledTimes(1);
    expect(mockQueue).toHaveBeenCalledTimes(1);
    expect(tasksLoaded()).toBe(0);
  });
  it('row 2: publishing the live plan again acts on the LIVE plan while a draft is held', async () => {
    await publish(LIVE);
    expect(mockPublishPlan.mock.calls[0][1]).toBe(1);
    expect(mockQueue).toHaveBeenCalledTimes(1);
    expect(tasksLoaded()).toBe(0);
  });
  it('row 2: it reloads the tasks when stories are already on the board, with the board dates', async () => {
    facts = { is_client: true, has_story_tasks: true, published_sha: LIVE };
    mockBoard.mockResolvedValue(DATES);
    await publish(LIVE);
    expect(tasksLoaded()).toBe(1);
    expect(mockMaterialize.mock.calls[0][3].schedule).toBe(DATES);
  });
  it('row 2b: approving the live plan again finishes a task load that failed', async () => {
    facts = { is_client: true, has_story_tasks: false, published_sha: LIVE };
    mockMaterialize.mockRejectedValueOnce(new Error('db dropped'));
    await expect(publish(HELD, { schedule: DATES })).rejects.toThrow('db dropped');
    facts = { is_client: true, has_story_tasks: false, published_sha: HELD };
    mockGetPublished.mockResolvedValue(stored(heldPlan, 'published'));
    await publish(HELD, { schedule: DATES });
    expect(tasksLoaded()).toBe(2);
    expect(mockMaterialize.mock.calls[1][2]).toEqual(heldPlan);
  });
  it('row 3: a new version nobody approved is refused, and nothing is written', async () => {
    await expect(publish(HELD)).rejects.toMatchObject({ status: 409, error_class: 'ClientPlanNotApproved' });
    expect(mockPublishPlan).not.toHaveBeenCalled();
    expect(mockQueue).not.toHaveBeenCalled();
    expect(tasksLoaded()).toBe(0);
  });
  it('row 4: an approved version loads its stories with the approved dates', async () => {
    await publish(HELD, { schedule: DATES });
    expect(mockPublishPlan.mock.calls[0][1]).toBe(2);
    expect(mockMaterialize.mock.calls[0][2]).toEqual(heldPlan);
    expect(mockMaterialize.mock.calls[0][3].schedule).toBe(DATES);
  });
  it('is refused with 503 when the lookup fails, and nothing is written', async () => {
    mockSequelizeQuery.mockRejectedValue(new Error('down'));
    await expect(publish(HELD, { schedule: DATES })).rejects.toMatchObject({ status: 503, error_class: 'ClientBuildUnknown' });
    expect(mockPublishPlan).not.toHaveBeenCalled();
  });
});

describe('everyone else', () => {
  beforeEach(() => { facts = { is_client: false, has_story_tasks: false, published_sha: LIVE }; });
  it.each([['rows 7 and 8: a gov or live build', 'platform'], ['row 9: a student', 'student']])(
    '%s publishes its newest plan and loads its tasks, as before', async (_n, setup_mode) => {
      mockGetIntake.mockResolvedValue({ project_id: PROJECT, idea: 'i', status: 'drafted', setup_mode });
      await publish(HELD);
      expect(mockPublishPlan.mock.calls[0][1]).toBe(2);
      expect(tasksLoaded()).toBe(1);
      expect(mockBoard).not.toHaveBeenCalled();
    });
  it('a student publish survives the lookup failing', async () => {
    mockGetIntake.mockResolvedValue({ project_id: PROJECT, idea: 'i', status: 'drafted', setup_mode: 'student' });
    mockSequelizeQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes('AS is_client')) throw new Error('down');
      return [[], []];
    });
    await publish(HELD);
    expect(tasksLoaded()).toBe(1);
  });
});

describe('client_build survives', () => {
  it('a retry', async () => {
    mockDecompose.mockRejectedValue(new Error('model down'));
    mockGetIntake.mockResolvedValue({ project_id: PROJECT, idea: 'a tool', status: 'failed', setup_mode: 'platform', client_build: true });
    await retryBuild(PROJECT, ENROLLMENT);
    await flush();
    expect(mockSaveIntake.mock.calls.length).toBeGreaterThan(1);
    expect(mockSaveIntake.mock.calls.every((c) => c[0].client_build === true)).toBe(true);
  });
  it('starting, and a restart half way', async () => {
    mockDecompose.mockResolvedValue({ plan: goodPlan, attempts: 1, model: 'm', client: { create: mockRepairCreate } });
    mockSaveDraft.mockImplementation(async (_p: string, plan: BuildPlan) => stored(plan, 'draft'));
    await startBuild({ projectId: PROJECT, enrollmentId: ENROLLMENT, idea: 'a tool', document: '', setupMode: 'platform', clientBuild: true, holdForReview: true } as any);
    await flush();
    expect(mockSaveIntake.mock.calls[0][0]).toMatchObject({ client_build: true, setup_mode: 'platform' });
    mockSaveIntake.mockClear();
    const row = { project_id: PROJECT, enrollment_id: ENROLLMENT, idea: 'a tool', status: 'generating', setup_mode: 'platform', client_build: true, hold_for_review: true };
    mockGetIntake.mockResolvedValue(row);
    mockListByStatus.mockResolvedValue([row]);
    await recoverStrandedBuilds();
    await flush();
    expect(mockSaveIntake.mock.calls.length).toBeGreaterThan(0);
    expect(mockSaveIntake.mock.calls.every((c) => c[0].client_build === true)).toBe(true);
  });
});
