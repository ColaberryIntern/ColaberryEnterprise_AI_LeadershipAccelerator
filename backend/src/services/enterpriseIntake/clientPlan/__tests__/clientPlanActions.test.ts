/** Approving a client's plan and rebuilding their pages: what is refused, what is published, and what survives a failure. */
const mockPublishBuild = jest.fn();
const mockGetPlan = jest.fn();
const mockMark = jest.fn();
const mockGetPublished = jest.fn();
const mockTasks = jest.fn();
const mockRebuild = jest.fn();
const mockLatestRun = jest.fn();
const mockIntake = { findByPk: jest.fn(), update: jest.fn() };
jest.mock('../../../../models/EnterpriseIntake', () => ({ __esModule: true, default: mockIntake }));
jest.mock('../../../../models/StudentTask', () => ({ __esModule: true, default: { findAll: () => mockTasks() } }));
jest.mock('../../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: { findByPk: async () => ({ build_handoff: { project_id: 'p1', enrollment_id: 'e1' } }) } }));
jest.mock('../../../sbp/sbpOrchestrator', () => ({ publishBuild: (...a: any[]) => mockPublishBuild(...a) }));
jest.mock('../../../sbp/clientBuildGate', () => ({ markClientBuild: (...a: any[]) => mockMark(...a) }));
jest.mock('../../../sbp/workspaceRepo', () => ({ repoForProject: async () => null }));
jest.mock('../../../sbp/planStore', () => ({ getPlan: (...a: any[]) => mockGetPlan(...a), getPublishedPlan: (...a: any[]) => mockGetPublished(...a) }));
jest.mock('../../../sbp/platformBuild/queue', () => ({ rebuildPlatformPages: (...a: any[]) => mockRebuild(...a) }));
jest.mock('../../../sbp/platformBuild/runStore', () => ({ latestRunForProject: () => mockLatestRun(), STALE_RUN_MINUTES: 120 }));
jest.mock('../../../sbp/platformBuild/artifactStore', () => ({ activePagePlanVersions: async () => [{ kind: 'demo', plan_version: null, built_at: 'x' }] }));

import { approveClientPlan, clientPlanReview, rebuildClientPages } from '../clientPlanActions';

const SHA = 'a'.repeat(64);
const plan = { releases: [{ key: 'r0', name: 'First', goal: 'g' }], requirements: [], stories: [{ id: 'STORY-001', release: 'r0', title: 'One' }, { id: 'STORY-002', release: 'r0', title: 'Two' }] };
const flags = [{ code: 'open_questions', message: 'q', details: [] }];
const row = (state: object | null): any => ({ id: 'i1', understanding_id: 'u1', client_plan: state, client_plan_notes: null, client_plan_attempts: 1, client_plan_claimed_at: null });
const ready = { status: 'ready', at: 'x', version: 2, sha: SHA, flags };
const NIGHT = new Date('2027-01-06T04:00:00Z'); // 10 PM Central on January 5
const approve = (over: object = {}) => approveClientPlan('i1', { expectedSha: SHA, acknowledgeFlags: ['open_questions'], by: 'ali@colaberry.com', ...over }, NIGHT);
const saved = () => mockIntake.update.mock.calls.map((c) => c[0]).filter((u) => 'client_plan' in u).pop();

beforeEach(() => {
  jest.resetAllMocks();
  for (const m of ['log', 'error'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
  mockIntake.findByPk.mockResolvedValue(row(ready));
  mockIntake.update.mockResolvedValue([1]);
  mockGetPlan.mockResolvedValue({ version: 2, plan, plan_sha256: SHA });
  mockGetPublished.mockResolvedValue({ version: 1, plan, plan_sha256: 'demo', correlation_id: null });
  mockTasks.mockResolvedValue([]);
  mockLatestRun.mockResolvedValue({ status: 'uploaded', plan_version: 1 });
});
afterEach(() => jest.restoreAllMocks());

describe('approve', () => {
  it('publishes the plan that was read, with dates from the next Central working day, and records who', async () => {
    await expect(approve()).resolves.toEqual({ status: 'approved', stories: 2 });
    const [project, opts] = mockPublishBuild.mock.calls[0];
    expect(mockMark).toHaveBeenCalledWith('p1');
    expect(mockMark.mock.invocationCallOrder[0]).toBeLessThan(mockPublishBuild.mock.invocationCallOrder[0]);
    expect([project, opts.enrollmentId, opts.expectedSha]).toEqual(['p1', 'e1', SHA]);
    expect(opts.clientApproval.schedule.tasks.map((t: any) => t.dueOn.toISOString().slice(0, 10))).toEqual(['2027-01-06', '2027-01-08']);
    expect(opts.clientApproval.schedule.prep).toEqual([]);
    expect(saved()).toMatchObject({ client_plan: { status: 'approved', approved_by: 'ali@colaberry.com' }, client_plan_claimed_at: null });
  });
  it.each([
    ['nothing to approve', null, {}, 'no_plan'],
    ['the plan changed', { ...ready, sha: 'b'.repeat(64) }, {}, 'plan_changed'],
    ['a flag was not read', ready, { acknowledgeFlags: [] }, 'flags'],
    ['the plan has a gap', { ...ready, flags: [{ code: 'not_publishable', message: '', details: [] }] }, { acknowledgeFlags: ['not_publishable'] }, 'not_publishable'],
  ])('is refused when %s, and the plan stays as it was', async (_n, state, over, code) => {
    mockIntake.findByPk.mockResolvedValue(row(state));
    await expect(approve(over)).rejects.toMatchObject({ status: 409, code });
    expect(mockPublishBuild).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ client_plan: state, client_plan_claim_token: null });
  });
  it('two clicks publish once', async () => {
    mockIntake.update.mockResolvedValueOnce([1]).mockResolvedValueOnce([0]).mockResolvedValue([1]);
    const out = await Promise.allSettled([approve(), approve()]);
    expect(out.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(mockPublishBuild).toHaveBeenCalledTimes(1);
  });
  it('answers already done only when the plan is live AND every story is on the board', async () => {
    mockGetPublished.mockResolvedValue({ version: 2, plan, plan_sha256: SHA });
    mockTasks.mockResolvedValue([{ story_id: 'STORY-001', due_on: '2027-01-04' }]);
    await expect(approve()).resolves.toMatchObject({ status: 'approved' });
    const [first] = mockPublishBuild.mock.calls[0][1].clientApproval.schedule.tasks;
    expect(first.dueOn.toISOString().slice(0, 10)).toBe('2027-01-04'); // the date already on the board stays
    mockTasks.mockResolvedValue([{ story_id: 'STORY-001', due_on: null }, { story_id: 'STORY-002', due_on: null }]);
    await expect(approve()).resolves.toMatchObject({ status: 'already_done' });
    expect(mockPublishBuild).toHaveBeenCalledTimes(1);
  });
  it('that fails part way lets go of the claim and leaves the plan ready to approve again', async () => {
    mockPublishBuild.mockRejectedValueOnce(new Error('db dropped'));
    await expect(approve()).rejects.toThrow('db dropped');
    expect(saved()).toMatchObject({ client_plan: ready, client_plan_claimed_at: null });
    await expect(approve()).resolves.toMatchObject({ status: 'approved' });
  });
});

it('approve: a read that fails after the claim never erases the plan, and approving again works', async () => {
  mockIntake.findByPk.mockResolvedValueOnce(row(ready)).mockRejectedValueOnce(new Error('pool timeout'));
  await expect(approve()).rejects.toThrow('pool timeout');
  const last = mockIntake.update.mock.calls.pop()![0];
  expect(last).toEqual({ client_plan_claimed_at: null, client_plan_claim_token: null });
  await expect(approve()).resolves.toMatchObject({ status: 'approved' });
});

it('the review never carries the raw error text', async () => {
  mockIntake.findByPk.mockResolvedValue(row({ status: 'failed', at: 'x', error: 'secret upstream body', error_class: 'TimeoutError' }));
  expect(JSON.stringify(await clientPlanReview('i1'))).not.toContain('secret upstream');
});

describe('rebuild the pages', () => {
  it.each([
    ['never built', null, 1, true], ['built from an older plan', { status: 'uploaded', plan_version: 1 }, 2, true],
    ['failed', { status: 'failed', plan_version: 2 }, 2, true], ['up to date', { status: 'uploaded', plan_version: 2 }, 2, false],
  ])('%s', async (_n, run, version, allowed) => {
    mockLatestRun.mockResolvedValue(run);
    mockGetPublished.mockResolvedValue({ version, plan, plan_sha256: SHA, correlation_id: null });
    mockRebuild.mockResolvedValue('dispatched');
    if (allowed) await expect(rebuildClientPages('i1')).resolves.toEqual({ planVersion: version });
    else await expect(rebuildClientPages('i1')).rejects.toMatchObject({ code: 'up_to_date' });
    expect(mockRebuild).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });
  it.each([[119, 'building', false], [121, 'failed', true]])('a build with no word for %s minutes is %s', async (minutes, state, canRebuild) => {
    mockLatestRun.mockResolvedValue({ status: 'dispatched', plan_version: 1, created_at: new Date(Date.now() - minutes * 60_000) });
    expect((await clientPlanReview('i1')).pages).toMatchObject({ state, canRebuild });
  });
  it('says why it was refused', async () => {
    mockLatestRun.mockResolvedValue({ status: 'building', plan_version: 1 });
    mockRebuild.mockResolvedValue('in_flight');
    await expect(rebuildClientPages('i1')).rejects.toMatchObject({ status: 409, code: 'in_flight' });
  });
});

it('the review shows the plan, the board and the pages, and an unknown page version as unknown', async () => {
  mockGetPublished.mockResolvedValue({ version: 2, plan, plan_sha256: SHA });
  const r = await clientPlanReview('i1');
  expect(r).toMatchObject({ project: true, running: false, storiesOnBoard: 0, published: { version: 2, stories: 2 }, outline: { releases: [{ stories: [{ id: 'STORY-001' }, { id: 'STORY-002' }] }] } });
  expect(r.pages).toMatchObject({ state: 'behind', canRebuild: true, pages: [{ kind: 'demo', planVersion: null }] });
  expect(mockIntake.update).not.toHaveBeenCalled();
});
