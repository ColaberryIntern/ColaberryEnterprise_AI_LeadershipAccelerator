/**
 * RND-34: the publish path must carry every surface answer to BOTH writers.
 *
 * `connectedDemo` was already resolved once and threaded down. `productDemo` and
 * `threeSurfaces` were resolved nowhere at all, so `SBP_PRODUCT_DEMO` and
 * `SBP_THREE_SURFACES` could hold any value and a new build was unaffected.
 * STORY-950 has never reached a board in production, and this was why.
 *
 * `setupStories` is mocked here deliberately: WHAT the answer should be is proved
 * in `setupStories.test.ts` against the real resolvers. What is proved here is that
 * whatever it answers reaches the document renderer and the row writer, and reaches
 * them identically. A doc with no task, or a task with no doc, is the failure the
 * resolve-once placement exists to prevent, and only an end-to-end assertion over
 * both call sites can catch it being half-threaded.
 */
const mockGetPlan = jest.fn();
const mockPublishPlan = jest.fn();
const mockMaterialize = jest.fn();
const mockRenderDocs = jest.fn();
const mockWriteDocs = jest.fn();
const mockSetupForPublish = jest.fn();

jest.mock('../planStore', () => ({
  getPlan: (...a: unknown[]) => mockGetPlan(...a),
  publishPlan: (...a: unknown[]) => mockPublishPlan(...a),
  getIntake: jest.fn().mockResolvedValue({ setup_mode: 'student' }),
  saveIntake: jest.fn(),
  savePlanDraft: jest.fn(),
  setStatus: jest.fn(),
  firstPublishedAt: jest.fn().mockResolvedValue(null),
}));
jest.mock('../setupStories', () => ({
  setupForPublish: (...a: unknown[]) => mockSetupForPublish(...a),
  setupModeFor: jest.fn().mockResolvedValue('student'),
}));
jest.mock('../renderDocs', () => ({ renderDocs: (...a: unknown[]) => mockRenderDocs(...a) }));
jest.mock('../repoWriter', () => ({
  writeDocsToRepo: (...a: unknown[]) => mockWriteDocs(...a),
  readRepoManifest: async () => null,
}));
jest.mock('../materializeTasks', () => ({ materializePlanAsTasks: (...a: unknown[]) => mockMaterialize(...a) }));
jest.mock('../buildProgressSnapshot', () => ({
  loadBuildProgress: async () => ({ progress: [], baselineByStory: {} }),
}));
jest.mock('../buildSchedule', () => ({ buildSchedule: jest.fn() }));
jest.mock('../scheduleForEnrollment', () => ({
  // The orchestrator aliases this import as `scheduleFor`; the module's own
  // name is what a mock has to answer to.
  scheduleForEnrollment: async () => null,
  truthForRender: async () => null,
}));
jest.mock('../repoWriteAccess', () => ({ repoWriteAccessForProject: async () => 'push' }));
jest.mock('../intakeTruthStore', () => ({ saveIntakeTruth: jest.fn(), loadIntakeTruthAtRevision: async () => null }));
jest.mock('../projectNaming', () => ({ nameProject: jest.fn(), setProjectNameIfEmpty: jest.fn() }));
jest.mock('../platformBuild/queue', () => ({ queuePlatformBuild: jest.fn(), platformBuildOn: () => false }));
jest.mock('../../lifecycle/lifecycleReadinessHook', () => ({ measureReadinessOnBuildEvent: jest.fn() }));
jest.mock('../../../config/database', () => ({
  sequelize: { query: jest.fn().mockResolvedValue([[{ id: 'enr-1' }], []]) },
}));

import { publishBuild } from '../sbpOrchestrator';
import type { BuildPlan } from '../planContract';
import { hashPlan } from '../planHash';
import { env } from '../../../config/env';

const PROJECT = '11111111-1111-1111-1111-111111111111';
const ENROLLMENT = '22222222-2222-2222-2222-222222222222';
const repo = { owner: 'ColaberryIntern', repo: 'r', url: 'https://github.com/ColaberryIntern/r' };

const plan: BuildPlan = {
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
} as unknown as BuildPlan;

const stored = {
  id: 'p1', project_id: PROJECT, version: 1, status: 'draft', plan, plan_sha256: hashPlan(plan),
  gate_ok: true, gate_violations: [], model: 'gpt-4o', attempts: 1,
  correlation_id: 'corr-1', published_at: null, created_at: 'now', truth_revision: null,
};

/** The answer setupForPublish gives for this publish. */
const answers = (over: Record<string, boolean> = {}) => ({
  setupRetired: false, connectedDemo: false, productDemo: false, threeSurfaces: false, ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockGetPlan.mockResolvedValue(stored);
  mockPublishPlan.mockResolvedValue({ ...stored, status: 'published', published_at: 'now' });
  mockRenderDocs.mockReturnValue([{ path: 'docs/REQUIREMENTS.md', content: '# r' }]);
  mockWriteDocs.mockResolvedValue({ committed: true, commitSha: 'abc1234', changedPaths: [], skippedUnchanged: 0 });
  mockMaterialize.mockResolvedValue({ lists: 1, tasks: 1, preservedComplete: 0 });
  mockSetupForPublish.mockResolvedValue(answers());
});

/** The context renderDocs was handed, and the options materialize was handed. */
const rendered = () => mockRenderDocs.mock.calls[0][1] as Record<string, unknown>;
const materialized = () => mockMaterialize.mock.calls[0][3] as Record<string, unknown>;

describe('publishBuild carries every surface answer to both writers', () => {
  it('ASKS for the product demo and the three-surface shape at all', async () => {
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    expect(mockSetupForPublish).toHaveBeenCalledTimes(1);
    const settings = mockSetupForPublish.mock.calls[0][2] as Record<string, unknown>;
    expect(settings).toHaveProperty('productDemo');
    expect(settings).toHaveProperty('threeSurfaces');
  });

  it('passes the SETTINGS THEMSELVES, not a placeholder that can never turn on', async () => {
    // Having the keys is not the same as carrying their values. A mutation that passed
    // null for both kept every other test in this file green, because the resolver is
    // mocked here - so the values are pinned to the settings module explicitly.
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    const settings = mockSetupForPublish.mock.calls[0][2] as Record<string, unknown>;
    expect(settings.productDemo).toBe(env.sbpProductDemo);
    expect(settings.threeSurfaces).toBe(env.sbpThreeSurfaces);
    expect(settings.connectedDemo).toBe(env.sbpConnectedDemo);
  });

  it('asks ONCE, so the renderer and the row writer cannot disagree', async () => {
    mockSetupForPublish.mockResolvedValue(answers({ productDemo: true, threeSurfaces: true }));
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    expect(mockSetupForPublish).toHaveBeenCalledTimes(1);
    expect(rendered().productDemo).toBe(materialized().productDemo);
    expect(rendered().threeSurfaces).toBe(materialized().threeSurfaces);
    expect(rendered().connectedDemo).toBe(materialized().connectedDemo);
  });

  it('threads an ON product demo to the renderer and the row writer', async () => {
    mockSetupForPublish.mockResolvedValue(answers({ productDemo: true }));
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    expect(rendered().productDemo).toBe(true);
    expect(materialized().productDemo).toBe(true);
  });

  it('threads an ON three-surface shape to the renderer and the row writer', async () => {
    mockSetupForPublish.mockResolvedValue(answers({ threeSurfaces: true }));
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    expect(rendered().threeSurfaces).toBe(true);
    expect(materialized().threeSurfaces).toBe(true);
  });

  it('threads OFF as off, so today\'s shape is unchanged by this wiring', async () => {
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    expect(rendered().productDemo).toBe(false);
    expect(rendered().threeSurfaces).toBe(false);
    expect(materialized().productDemo).toBe(false);
    expect(materialized().threeSurfaces).toBe(false);
  });

  it('carries both answers down the no-repo path too, where there is no renderer', async () => {
    mockSetupForPublish.mockResolvedValue(answers({ productDemo: true, threeSurfaces: true }));
    const r = await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo: null });
    expect(r.status).toBe('awaiting_repo');
    expect(materialized().productDemo).toBe(true);
    expect(materialized().threeSurfaces).toBe(true);
  });

  it('passes the enrollment, so rollout can be per person rather than per deployment', async () => {
    await publishBuild(PROJECT, { enrollmentId: ENROLLMENT, expectedSha: hashPlan(plan), repo });
    expect(mockSetupForPublish.mock.calls[0][1]).toBe(ENROLLMENT);
  });
});
