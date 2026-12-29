/** Writing a client's plan: who is due, what one run may write, and what it must never do. Models and stores are fakes. */
const mockDecompose = jest.fn();
const mockSaveDraft = jest.fn();
const mockPublish = jest.fn();
const mockFacts = jest.fn();
const mockAlert = jest.fn();
const mockExtract = jest.fn();
const mockIntake = { findByPk: jest.fn(), findAll: jest.fn(), update: jest.fn() };
const mockRecord = { findByPk: jest.fn() };
jest.mock('../../../../models/EnterpriseIntake', () => ({ __esModule: true, default: mockIntake }));
jest.mock('../../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: mockRecord }));
jest.mock('../../../sbp/decomposeService', () => ({ decomposeBuild: (...a: any[]) => mockDecompose(...a) }));
jest.mock('../../../sbp/planRepair', () => ({ gateAndRepair: async (plan: any) => ({ plan, gate: { ok: true, violations: [] } }) }));
jest.mock('../../../sbp/scopeAgents', () => ({ agentScopingEnabledFor: () => false, scopeAgents: jest.fn() }));
jest.mock('../../../sbp/planStore', () => ({ savePlanDraft: (...a: any[]) => mockSaveDraft(...a), publishPlan: (...a: any[]) => mockPublish(...a) }));
jest.mock('../../../sbp/clientBuildGate', () => ({ clientBuildFacts: (...a: any[]) => mockFacts(...a) }));
jest.mock('../../../alertService', () => ({ emitAlert: (...a: any[]) => mockAlert(...a) }));
jest.mock('../../clientFileExtract', () => ({ ...jest.requireActual('../../clientFileExtract'), extractClientFileText: (...a: any[]) => mockExtract(...a) }));

import { beginClientPlan, clientFileTexts, clientPlanDue, draftClientPlan, generateClientPlan, syncClientPlans } from '../clientPlanGenerate';
import { buildClientPlanSources } from '../clientPlanSources';

const NOW = new Date('2027-01-05T12:00:00Z');
const plan = { project_name: 'P', requirements: [], stories: [], releases: [] };
const row = (over: object = {}): any => ({
  id: 'i1', company: 'Reyes Builders', understanding_id: 'u1', interviewed_at: new Date('2027-01-04'), researched_at: new Date('2027-01-04'), research_attempts: 1,
  lost_at: null, service: 'build', client_plan: null, client_plan_notes: null, client_plan_claimed_at: null, client_plan_attempts: 0,
  client_files: [], client_research: '', transcript: 'CUSTOMER: slow quotes', research: null, ...over,
});
const updates = () => mockIntake.update.mock.calls.map((c) => c[0]);
const finalState = () => updates().map((u) => u.client_plan).filter(Boolean).pop();
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

beforeEach(() => {
  jest.resetAllMocks();
  for (const m of ['log', 'error'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
  mockIntake.findByPk.mockResolvedValue(row());
  mockIntake.findAll.mockResolvedValue([row()]);
  mockIntake.update.mockResolvedValue([1]);
  mockRecord.findByPk.mockResolvedValue({ title: 'Quote desk', items: [{ dimension: 'unknowns', value: 'Who signs?', classification: 'QUESTION' }], rejected: [{ raw: { value: 'they use a fax' } }], build_handoff: { project_id: 'p1', enrollment_id: 'e1' } });
  mockFacts.mockResolvedValue({ isClient: true, hasStoryTasks: false, publishedSha: 'demo' });
  mockDecompose.mockResolvedValue({ plan, attempts: 1, model: 'm', client: {} });
  mockSaveDraft.mockResolvedValue({ version: 2, plan_sha256: 'sha2' });
});
afterEach(() => jest.restoreAllMocks());

describe('draftClientPlan', () => {
  it('writes nothing, and gives the generator no project to look up', async () => {
    const sources = buildClientPlanSources({ understanding: { title: 'T', proposed_surfaces: [], items: [] }, form: [], transcript: 'hello', files: [], notes: { kickoff: '', decisions: [] }, research: '' });
    const d = await draftClientPlan(sources, { heldBack: [], openQuestions: [] });
    expect(d.flags.map((f) => f.code)).toEqual(['thin']);
    expect(mockDecompose.mock.calls[0][0]).not.toHaveProperty('projectId');
    for (const w of [mockSaveDraft, mockPublish, mockIntake.update, mockAlert]) expect(w).not.toHaveBeenCalled();
  });
});

describe('one run', () => {
  it('saves a draft, records it, tells Ali once, and publishes nothing', async () => {
    await expect(generateClientPlan('i1')).resolves.toBe('ready');
    expect(mockSaveDraft).toHaveBeenCalledWith('p1', plan, expect.anything());
    expect(mockPublish).not.toHaveBeenCalled();
    expect(finalState()).toMatchObject({ status: 'ready', version: 2, sha: 'sha2' });
    expect(finalState().flags.map((f: any) => f.code)).toEqual(['thin', 'held_back', 'open_questions']);
    expect(mockAlert).toHaveBeenCalledTimes(1);
  });
  it('is refused with no project, with tasks loaded, or while another run holds the claim', async () => {
    mockFacts.mockResolvedValue({ hasStoryTasks: true });
    await expect(beginClientPlan('i1', { auto: false })).resolves.toMatchObject({ ok: false, status: 409, reason: 'tasks_loaded' });
    mockFacts.mockResolvedValue({ hasStoryTasks: false });
    mockIntake.update.mockResolvedValue([0]);
    await expect(beginClientPlan('i1', { auto: false })).resolves.toMatchObject({ ok: false, reason: 'running' });
    mockRecord.findByPk.mockResolvedValue({ build_handoff: null });
    await expect(beginClientPlan('i1', { auto: false })).resolves.toMatchObject({ ok: false, reason: 'no_project' });
    mockIntake.findByPk.mockResolvedValue(null);
    await expect(beginClientPlan('i1', { auto: false })).resolves.toMatchObject({ ok: false, status: 404 });
    expect(mockDecompose).not.toHaveBeenCalled();
  });
  it('that lost its claim while writing saves no draft', async () => {
    mockIntake.update.mockResolvedValueOnce([1]).mockResolvedValue([0]);
    await expect(generateClientPlan('i1')).resolves.toBe('discarded');
    expect(mockSaveDraft).not.toHaveBeenCalled();
    expect(mockAlert).not.toHaveBeenCalled();
  });
  it('that fails records why, and tells Ali only after the last automatic try', async () => {
    mockDecompose.mockRejectedValue(Object.assign(new Error('slow'), { error_class: 'TimeoutError' }));
    await expect(generateClientPlan('i1')).resolves.toBe('failed');
    expect(finalState()).toMatchObject({ status: 'failed', error_class: 'TimeoutError' });
    expect(mockAlert).not.toHaveBeenCalled();
    mockIntake.findByPk.mockResolvedValue(row({ client_plan_attempts: 2 }));
    await generateClientPlan('i1');
    expect(mockAlert).toHaveBeenCalledTimes(1);
  });
  it('that fails after an earlier plan keeps that plan', async () => {
    mockIntake.findByPk.mockResolvedValue(row({ client_plan: { status: 'ready', at: 'x', version: 2, sha: 'old' } }));
    mockDecompose.mockRejectedValue(new Error('slow'));
    await generateClientPlan('i1', { auto: false });
    expect(finalState()).toMatchObject({ status: 'failed', version: 2, sha: 'old' });
  });
});

describe('who is due', () => {
  it.each([
    ['a build client, interviewed and researched', {}, true],
    ['research given up', { researched_at: null, research_attempts: 3 }, true],
    ['research still to come', { researched_at: null }, false],
    ['a training client', { service: 'train' }, false],
    ['lost', { lost_at: NOW }, false],
    ['interviewed long ago', { interviewed_at: new Date('2026-10-01') }, false],
    ['a plan already waiting', { client_plan: { status: 'ready', at: '2027-01-05T09:00:00Z', sha: 's' } }, false],
    ['failed ten minutes ago', { client_plan: { status: 'failed', at: '2027-01-05T11:50:00Z' }, client_plan_attempts: 1 }, false],
    ['failed two hours ago', { client_plan: { status: 'failed', at: '2027-01-05T10:00:00Z' }, client_plan_attempts: 1 }, true],
    ['three tries used', { client_plan: { status: 'failed', at: '2027-01-05T10:00:00Z' }, client_plan_attempts: 3 }, false],
    ['running now', { client_plan_claimed_at: new Date('2027-01-05T11:30:00Z') }, false],
    ['a run that died an hour ago', { client_plan_claimed_at: new Date('2027-01-05T11:00:00Z') }, true],
  ])('%s', (_n, over, want) => expect(clientPlanDue(row(over), NOW)).toBe(want));
});

describe('the sweep step', () => {
  it('starts one and returns before it is written', async () => {
    let finish!: (v: unknown) => void;
    mockDecompose.mockReturnValue(new Promise((r) => { finish = r; }));
    mockIntake.findAll.mockResolvedValue([row(), row({ id: 'i2' })]);
    await expect(syncClientPlans(NOW)).resolves.toEqual({ started: 1, skipped_with_tasks: 0 });
    await flush();
    expect(mockSaveDraft).not.toHaveBeenCalled();
    expect(mockDecompose).toHaveBeenCalledTimes(1);
    finish({ plan, attempts: 1, model: 'm', client: {} });
    await flush();
    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
  });
  it('never picks a client whose tasks are loaded, or whose demo plan is not up', async () => {
    mockFacts.mockResolvedValueOnce({ hasStoryTasks: true, publishedSha: 'x' }).mockResolvedValueOnce({ hasStoryTasks: false, publishedSha: null });
    mockIntake.findAll.mockResolvedValue([row(), row({ id: 'i2' })]);
    await expect(syncClientPlans(NOW)).resolves.toEqual({ started: 0, skipped_with_tasks: 1 });
    expect(mockIntake.update).not.toHaveBeenCalled();
  });
  it('waits while any client has a run going', async () => {
    mockIntake.findAll.mockResolvedValue([row(), row({ id: 'i2', client_plan_claimed_at: new Date('2027-01-05T11:50:00Z') })]);
    await expect(syncClientPlans(NOW)).resolves.toMatchObject({ started: 0 });
  });
});

describe('a server that stopped during the last try', () => {
  it('is recorded and told once', async () => {
    mockIntake.findAll.mockResolvedValue([row({ client_plan_attempts: 3, client_plan_claim_token: 't', client_plan_claimed_at: new Date('2027-01-05T09:00:00Z') })]);
    await syncClientPlans(NOW);
    expect(finalState()).toMatchObject({ status: 'failed', error_class: 'RunDied' });
    expect(mockAlert).toHaveBeenCalledTimes(1);
    mockIntake.findAll.mockResolvedValue([row({ client_plan_attempts: 3 })]);
    await syncClientPlans(NOW);
    expect(mockAlert).toHaveBeenCalledTimes(1);
  });
});

describe('clientFileTexts', () => {
  const file = (name: string, chars: number) => ({ id: name, name, ext: '.pdf', chars }) as any;
  const stored = '--- a.pdf ---\nthe price list\n\n--- c.pdf ---\n' + 'T h e q u o t e m u s t w o r k '.repeat(20);
  it('splits the stored text by file and reads again what is missing or garbled', async () => {
    mockExtract.mockResolvedValue('the quote must work');
    const out = await clientFileTexts('i1', [file('a.pdf', 14), file('b.pdf', 0), file('c.pdf', 600)], stored);
    expect(out).toEqual([
      { name: 'a.pdf', text: 'the price list', readable: true },
      { name: 'b.pdf', text: 'the quote must work', readable: true },
      { name: 'c.pdf', text: 'the quote must work', readable: true },
    ]);
    expect(mockExtract).toHaveBeenCalledTimes(2);
  });
  it('says so when a file still cannot be read', async () => {
    mockExtract.mockRejectedValue(new Error('gone'));
    const out = await clientFileTexts('i1', [file('b.pdf', 0), file('c.pdf', 600)], stored);
    expect(out.map((f) => f.readable)).toEqual([false, false]);
  });
});
